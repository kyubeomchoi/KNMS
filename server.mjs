import { createServer } from 'node:http';
import { readFile } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createEmulator } from './emulator.mjs';
import { createConnectionAdmin } from './admin-api.mjs';
import { createLabCollection, labError } from './lab-collection.mjs';
import { REDFISH_CREDENTIAL_REF, REDFISH_DEFAULT_PORT, REDFISH_SYSTEMS_PATH, startRedfishLab } from './redfish-lab.mjs';
import { startSnmpLab } from './snmp-lab.mjs';
import { startHostAgentLab } from './host-agent-lab.mjs';

const dataDirectory = process.env.NMS_DATA_DIR || new URL('./data/', import.meta.url).pathname;
mkdirSync(dataDirectory, { recursive: true, mode: 0o700 });
const database = new DatabaseSync(dataDirectory + '/lab.sqlite');
database.exec(`
  PRAGMA journal_mode = WAL;
  PRAGMA busy_timeout = 5000;
  CREATE TABLE IF NOT EXISTS snapshot (id INTEGER PRIMARY KEY CHECK (id = 1), body TEXT NOT NULL);
  CREATE TABLE IF NOT EXISTS alarms (
    id INTEGER PRIMARY KEY, asset TEXT NOT NULL, severity TEXT NOT NULL,
    opened TEXT NOT NULL, cleared TEXT
  );
  CREATE UNIQUE INDEX IF NOT EXISTS active_alarm ON alarms(asset) WHERE cleared IS NULL;
`);
const emulator = createEmulator();
await new Promise(resolve => emulator.listen(Number(process.env.EMULATOR_PORT || 3001), '127.0.0.1', resolve));
const getAssets = emulator.getAssets;
const [redfish, snmp, hostAgent] = await Promise.all([
  startRedfishLab({ port: Number(process.env.REDFISH_PORT ?? REDFISH_DEFAULT_PORT), getAssets }),
  startSnmpLab({ port: Number(process.env.SNMP_PORT ?? 3161), getAssets }),
  startHostAgentLab({ port: Number(process.env.HOST_AGENT_PORT ?? 3445), getAssets }),
]);
const labProtocols = {
  'emulator-http': { port: emulator.address().port, path: '/snapshot', credentialRef: '' },
  redfish: { port: redfish.port, path: REDFISH_SYSTEMS_PATH, credentialRef: REDFISH_CREDENTIAL_REF },
  'snmp-v3': { port: snmp.port, path: '', credentialRef: snmp.credentialRef },
  'agent-https': { port: hostAgent.port, path: '/v1/telemetry', credentialRef: 'lab-host-agent-token' },
};

async function readHttpSnapshot(signal) {
  const started = performance.now();
  const response = await fetch(`http://127.0.0.1:${labProtocols['emulator-http'].port}/snapshot`, { signal, redirect: 'error' });
  if (!response.ok) throw labError('upstream-status');
  const snapshot = await response.json();
  if (snapshot.source !== 'emulator' || !Array.isArray(snapshot.assets) || !Number.isFinite(Date.parse(snapshot.observedAt))) {
    throw labError('invalid-response');
  }
  return { snapshot, elapsedMs: performance.now() - started };
}

const runCollection = createLabCollection({
  'emulator-http': {
    async collect(profile, serverId, signal, sharedHttp) {
      const { snapshot, elapsedMs } = await (sharedHttp ?? readHttpSnapshot(signal));
      if (elapsedMs > profile.timeoutMs) throw labError('timeout');
      const asset = snapshot.assets.find(item => item.id === serverId);
      if (!asset) throw labError('unknown-server');
      return { ...asset, collectedAt: snapshot.observedAt };
    },
  },
  redfish,
  'snmp-v3': snmp,
  'agent-https': hostAgent,
});
const connectionAdmin = createConnectionAdmin(database, labProtocols, runCollection);
const lastServerSamples = new Map();

function persistedSnapshot() {
  const row = database.prepare('SELECT body FROM snapshot WHERE id = 1').get();
  return row ? JSON.parse(row.body) : null;
}

function noServerSample(asset, source) {
  return {
    ...asset, state: 'unknown', cpu: null, memory: null, disk: null, hardware: null,
    rxMbps: null, txMbps: null, collectedAt: null, managementSource: source,
  };
}

async function collectProfile(profile, sharedHttp) {
  const startedAt = Date.now();
  const previous = lastServerSamples.get(profile.serverId);
  if (profile.status !== 'lab-active' ||
      (previous?.profile.revision === profile.revision && startedAt - previous.startedAt < profile.intervalSeconds * 1000)) {
    return null;
  }
  return { profile, startedAt, ...await runCollection(profile, sharedHttp) };
}

let collectionError = false;
async function collect() {
  try {
    const sharedHttp = readHttpSnapshot(AbortSignal.timeout(3000));
    const [http, updates] = await Promise.all([
      sharedHttp.catch(error => {
        console.error('HTTP snapshot:', error.message);
        return null;
      }),
      Promise.all(connectionAdmin.profilesFor(getAssets()).map(profile => collectProfile(profile, sharedHttp))),
    ]);
    collectionError = !http;
    const snapshot = http?.snapshot ?? persistedSnapshot();
    if (!snapshot) return;
    const profiles = new Map(connectionAdmin.profilesFor(getAssets()).map(profile => [profile.serverId, profile]));
    const accepted = new Map(updates.filter(update => update && profiles.get(update.profile.serverId)?.revision === update.profile.revision)
      .map(update => [update.profile.serverId, update]));
    snapshot.assets = snapshot.assets.map(asset => {
      const profile = profiles.get(asset.id);
      if (!profile) return asset;
      if (profile.status !== 'lab-active') {
        lastServerSamples.delete(asset.id);
        return noServerSample(asset, profile.status);
      }
      const latest = accepted.get(asset.id) ?? lastServerSamples.get(asset.id);
      if (latest?.profile.revision === profile.revision) {
        return latest.sample ? { ...asset, ...latest.sample } : noServerSample(asset, latest.result.code);
      }
      return noServerSample(asset, 'pending');
    });
    const active = new Map(database.prepare('SELECT * FROM alarms WHERE cleared IS NULL').all().map(alarm => [alarm.asset, alarm]));
    database.exec('BEGIN');
    try {
      for (const update of accepted.values()) connectionAdmin.recordResult(update.profile, 'collection', update.result);
      for (const asset of snapshot.assets) {
        const previous = active.get(asset.id);
        const observation = asset.collectedAt || snapshot.observedAt;
        if (asset.state === 'unknown' || previous?.severity === asset.state) continue;
        if (previous) database.prepare('UPDATE alarms SET cleared = ? WHERE id = ?').run(observation, previous.id);
        if (asset.state === 'critical' || asset.state === 'warning') {
          database.prepare('INSERT INTO alarms (asset,severity,opened) VALUES (?,?,?)').run(asset.id, asset.state, observation);
        }
      }
      database.prepare('INSERT INTO snapshot VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET body = excluded.body').run(JSON.stringify(snapshot));
      database.exec('COMMIT');
      for (const [serverId, update] of accepted) lastServerSamples.set(serverId, update);
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
  } catch (error) {
    collectionError = true;
    console.error('Collector:', error.message);
  } finally {
    setTimeout(collect, 5000);
  }
}
await collect();

const files = {
  '/': ['index.html', 'text/html'],
  '/app.js': ['app.js', 'text/javascript'],
  '/style.css': ['style.css', 'text/css'],
  '/admin.js': ['admin.js', 'text/javascript'],
  '/admin.css': ['admin.css', 'text/css'],
  '/metrics.js': ['metrics.js', 'text/javascript'],
  '/metrics.css': ['metrics.css', 'text/css'],
  '/structure.js': ['structure.js', 'text/javascript'],
  '/structure.css': ['structure.css', 'text/css'],
};
const staticFiles = new Map(Object.entries(files).map(([route, [name, contentType]]) =>
  [route, { contentType, url: new URL('./public/' + name, import.meta.url) }]
));
createServer(async (req, res) => {
  const path = req.url.split('?')[0];
  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  if (path.startsWith('/api/admin/') && await connectionAdmin.handle(req, res, path, getAssets)) return;
  if (req.method === 'GET' && path === '/downloads/smartship-screenshots.zip') {
    try {
      const archive = await readFile(dataDirectory + '/smartship-screenshots.zip');
      res.writeHead(200, {
        ...headers,
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="smartship-screenshots.zip"',
      }).end(archive);
    } catch (error) {
      res.writeHead(error.code === 'ENOENT' ? 404 : 500, headers).end();
    }
    return;
  }
  if (req.method === 'GET' && path === '/api/dashboard') {
    const snapshot = persistedSnapshot();
    const alarms = database.prepare('SELECT * FROM alarms ORDER BY opened DESC, id DESC LIMIT 100').all();
    res.writeHead(snapshot ? 200 : 503, { ...headers, 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ snapshot, alarms, collectionError }));
    return;
  }
  const file = staticFiles.get(path);
  if (req.method === 'GET' && file) {
    try {
      const body = await readFile(file.url);
      res.writeHead(200, { ...headers, 'Content-Type': file.contentType + '; charset=utf-8' }).end(body);
    } catch (error) {
      if (error.code === 'ENOENT') res.writeHead(404, headers).end();
      else res.writeHead(500, headers).end();
    }
    return;
  }
  res.writeHead(404, headers).end();
}).listen(Number(process.env.PORT || 3000), process.env.NMS_BIND_HOST || '0.0.0.0');
