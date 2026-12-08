import { createServer } from 'node:http';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { mkdirSync } from 'node:fs';
import { DatabaseSync } from 'node:sqlite';
import { createEmulator } from './emulator.mjs';
import { createConnectionAdmin } from './admin-api.mjs';
import { createLabCollection, labError } from './lab-collection.mjs';
import { REDFISH_CREDENTIAL_REF, REDFISH_DEFAULT_PORT, REDFISH_SYSTEMS_PATH, startRedfishLab } from './redfish-lab.mjs';
import { startSnmpLab } from './snmp-lab.mjs';
import { startHostAgentLab } from './host-agent-lab.mjs';
import { createProvisioningResources } from './provisioning-resources.mjs';
import { startProvisioningCore } from './provisioning-core.mjs';
import { createProvisioningJobs } from './provisioning-jobs.mjs';
import { isSameOrigin, readJson, RequestError, sendJson } from './provisioning-http.mjs';
import { startProxmoxMonitoring } from './proxmox.mjs';
import { createAccessControl } from './access-control.mjs';
import { createModeRoutes, requestMode } from './mode-http.mjs';
import { createAlarmAcknowledgments } from './alarm-acknowledgments.mjs';
import { startSimHttpsAdapters } from './sim-https-adapters.mjs';
import { startSimMessageAdapters } from './sim-message-adapters.mjs';
import { startHostAgentReceiver } from './host-agent-receiver.mjs';
import { createProbeHistory } from './probe-history.mjs';

const bindHost = process.env.NMS_BIND_HOST || '0.0.0.0';
const access = await createAccessControl({
  configPath: process.env.NMS_ACCESS_CONFIG,
  allowInsecureCookies: ['127.0.0.1', '::1', 'localhost'].includes(bindHost),
});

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
  CREATE INDEX IF NOT EXISTS alarm_recent ON alarms(opened DESC, id DESC);
  CREATE TABLE IF NOT EXISTS collection_success (
    server_id TEXT PRIMARY KEY,
    profile_revision INTEGER NOT NULL,
    collected_at TEXT NOT NULL
  );
`);
const resourceManagement = createProvisioningResources(database);
const provisioningCore = await startProvisioningCore({ database, port: 0 });
const provisioningJobs = createProvisioningJobs(database, provisioningCore);
const simProxmox = await startProxmoxMonitoring();
const realProxmox = process.env.NMS_PROXMOX_CONFIG
  ? await startProxmoxMonitoring({ configPath: process.env.NMS_PROXMOX_CONFIG })
  : null;
const hostReceiver = await startHostAgentReceiver({ configPath: process.env.NMS_HOST_AGENT_RECEIVER_CONFIG, database });
const modeRoutes = createModeRoutes({ simProxmox, realProxmox, hostReceiver });
const emulator = createEmulator();
await new Promise(resolve => emulator.listen(Number(process.env.EMULATOR_PORT || 3001), '127.0.0.1', resolve));
const getAssets = emulator.getAssets;
const [redfish, snmp, hostAgent, simHttps, simMessages] = await Promise.all([
  startRedfishLab({ port: Number(process.env.REDFISH_PORT ?? REDFISH_DEFAULT_PORT), getAssets }),
  startSnmpLab({ port: Number(process.env.SNMP_PORT ?? 3161), getAssets }),
  startHostAgentLab({ port: Number(process.env.HOST_AGENT_PORT ?? 3445), getAssets }),
  startSimHttpsAdapters({ port: Number(process.env.SIM_HTTPS_PORT ?? 3460), getAssets }),
  startSimMessageAdapters({
    syslogPort: Number(process.env.SIM_SYSLOG_PORT ?? 3461),
    sftpPort: Number(process.env.SIM_SFTP_PORT ?? 3462),
    getAssets,
  }),
]);
const labProtocols = {
  'emulator-http': { port: emulator.address().port, path: '/snapshot', credentialRef: '' },
  redfish: { port: redfish.port, path: REDFISH_SYSTEMS_PATH, credentialRef: REDFISH_CREDENTIAL_REF },
  'snmp-v3': { port: snmp.port, path: '', credentialRef: snmp.credentialRef },
  'agent-https': { port: hostAgent.port, path: '/v1/telemetry', credentialRef: 'lab-host-agent-token' },
  ...simHttps.bindings,
  ...simMessages.bindings,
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
  ...simHttps.adapters,
  ...simMessages.adapters,
});
const connectionAdmin = createConnectionAdmin(database, labProtocols, runCollection);
const lastServerSamples = new Map();

const readSnapshot = database.prepare('SELECT body FROM snapshot WHERE id = 1');
const acknowledgment = createAlarmAcknowledgments(database, () => updateDashboard(persistedSnapshot()));
const probeHistory = createProbeHistory(database);
const saveSnapshot = database.prepare('INSERT INTO snapshot VALUES (1, ?) ON CONFLICT(id) DO UPDATE SET body = excluded.body');
const readActive = database.prepare('SELECT * FROM alarms WHERE cleared IS NULL');
const clearAlarm = database.prepare('UPDATE alarms SET cleared = ? WHERE id = ?');
const createAlarm = database.prepare('INSERT INTO alarms (asset,severity,opened) VALUES (?,?,?)');
const checkStorage = database.prepare('SELECT 1 value');
const getIncidentCounts = database.prepare('SELECT severity, count(*) count FROM alarms WHERE cleared IS NULL GROUP BY severity');
const lastSuccesses = database.prepare('SELECT server_id, profile_revision, collected_at FROM collection_success');
const rememberSuccess = database.prepare(`
  INSERT INTO collection_success (server_id, profile_revision, collected_at) VALUES (?, ?, ?)
  ON CONFLICT(server_id) DO UPDATE SET profile_revision=excluded.profile_revision, collected_at=excluded.collected_at
`);

function persistedSnapshot() {
  const row = readSnapshot.get();
  return row ? JSON.parse(row.body) : null;
}

function noServerSample(asset, source) {
  return {
    ...asset, state: 'unknown', cpu: null, memory: null, disk: null, hardware: null, quality: null, virtualization: null,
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
let snapshotAt = null;
let dashboard = null;
let stopping = false;
let collectionTimer;
let collectionRound;
let collectedScenarioRevision = -1;

function updateDashboard(snapshot) {
  snapshotAt = snapshot?.observedAt ?? null;
  const body = JSON.stringify({ mode: 'SIMUL', snapshot, alarms: acknowledgment.recent(), collectionError });
  const etag = '"' + createHash('sha256').update(body).digest('hex') + '"';
  dashboard = { body, etag, ready: Boolean(snapshot) };
}

async function collect() {
  try {
    const { revision } = emulator.scenarioStatus();
    if (collectedScenarioRevision !== revision) lastServerSamples.clear();
    const sharedHttp = readHttpSnapshot(AbortSignal.timeout(3000));
    const [http, updates] = await Promise.all([
      sharedHttp.catch(error => {
        console.error('HTTP snapshot:', error.message);
        return null;
      }),
      Promise.all(connectionAdmin.profilesFor(getAssets()).map(profile => collectProfile(profile, sharedHttp))),
    ]);
    if (emulator.scenarioStatus().revision !== revision) return;
    collectionError = !http;
    const snapshot = http?.snapshot ?? persistedSnapshot();
    if (!snapshot) {
      updateDashboard(null);
      return;
    }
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
    const active = new Map(readActive.all().map(alarm => [alarm.asset, alarm]));
    database.exec('BEGIN');
    try {
      probeHistory.prune();
      for (const update of accepted.values()) {
        connectionAdmin.recordResult(update.profile, 'collection', update.result);
        probeHistory.record(update);
        if (update.result.status === 'success') {
          rememberSuccess.run(update.profile.serverId, update.profile.revision, update.result.at);
        }
      }
      for (const asset of snapshot.assets) {
        const previous = active.get(asset.id);
        const observation = asset.collectedAt || snapshot.observedAt;
        if (asset.state === 'unknown' || previous?.severity === asset.state) continue;
        if (previous) clearAlarm.run(observation, previous.id);
        if (asset.state === 'critical' || asset.state === 'warning') {
          createAlarm.run(asset.id, asset.state, observation);
        }
      }
      saveSnapshot.run(JSON.stringify(snapshot));
      database.exec('COMMIT');
      for (const [serverId, update] of accepted) lastServerSamples.set(serverId, update);
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
    collectedScenarioRevision = revision;
    updateDashboard(snapshot);
  } catch (error) {
    if (!collectionError || !dashboard) {
      collectionError = true;
      updateDashboard(persistedSnapshot());
    }
    console.error('Collector:', error.message);
  } finally {
    if (!stopping) collectionTimer = setTimeout(startCollectionRound, 5000);
  }
}
function startCollectionRound() {
  collectionRound = collect();
  return collectionRound;
}
await startCollectionRound();

const files = {
  '/': ['index.html', 'text/html'],
  '/login': ['login.html', 'text/html'],
  '/access.js': ['access.js', 'text/javascript'],
  '/access.css': ['access.css', 'text/css'],
  '/app.js': ['app.js', 'text/javascript'],
  '/real-hosts.js': ['real-hosts.js', 'text/javascript'],
  '/probe-history.js': ['probe-history.js', 'text/javascript'],
  '/probe-history.css': ['probe-history.css', 'text/css'],
  '/alarms.js': ['alarms.js', 'text/javascript'],
  '/alarms.css': ['alarms.css', 'text/css'],
  '/style.css': ['style.css', 'text/css'],
  '/admin.js': ['admin.js', 'text/javascript'],
  '/admin.css': ['admin.css', 'text/css'],
  '/metrics.js': ['metrics.js', 'text/javascript'],
  '/metrics.css': ['metrics.css', 'text/css'],
  '/structure.js': ['structure.js', 'text/javascript'],
  '/structure.css': ['structure.css', 'text/css'],
  '/operations.js': ['operations.js', 'text/javascript'],
  '/provisioning.js': ['provisioning.js', 'text/javascript'],
  '/provisioning.css': ['provisioning.css', 'text/css'],
  '/virtualization.js': ['virtualization.js', 'text/javascript'],
  '/virtualization.css': ['virtualization.css', 'text/css'],
};
const staticFiles = new Map(Object.entries(files).map(([route, [name, contentType]]) =>
  [route, { contentType, url: new URL('./public/' + name, import.meta.url) }]
));
const webServer = createServer(async (req, res) => {
  const path = req.url.split('?')[0];
  const headers = { 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' };
  let operator;
  try {
    if (await access.handle(req, res, path)) return;
    if (path.startsWith('/api/') || path.startsWith('/downloads/')) operator = access.authorize(req);
    if (path.startsWith('/api/')) {
      const mode = requestMode(req.url);
      if (modeRoutes.handle(req, res, path, mode) || probeHistory.handle(req, res, path, mode)) return;
      if (path === '/api/sim/scenario') {
        if (req.method === 'PUT') {
          if (!isSameOrigin(req)) throw new RequestError(403, '같은 출처의 운용 화면에서 다시 요청하세요.');
          const body = await readJson(req, 1024);
          if (!body || Object.keys(body).length !== 1 || !['incident', 'normal'].includes(body.scenario)) {
            throw new RequestError(400, '정상 운영 또는 장애 상황을 선택하세요.');
          }
          emulator.setScenario(body.scenario === 'incident' ? 'demo' : 'normal');
        } else if (req.method !== 'GET') {
          sendJson(res, 405, { error: 'GET 또는 PUT을 사용하세요.' }, { Allow: 'GET, PUT' });
          return;
        }
        sendJson(res, 200, emulator.scenarioStatus());
        return;
      }
      if (await acknowledgment.handle(req, res, path, operator)) return;
    }
  } catch (error) {
    req.resume();
    if (error instanceof RequestError) sendJson(res, error.status, { error: error.message });
    else {
      console.error('Request routing:', error.code ?? error.name);
      sendJson(res, 500, { error: '요청을 처리하지 못했습니다.' });
    }
    return;
  }
  if (req.method === 'GET' && path === '/' && access.enabled && !access.session(req).authenticated) {
    res.writeHead(303, { ...headers, Location: '/login' }).end();
    return;
  }
  if (path.startsWith('/api/admin/') && await connectionAdmin.handle(req, res, path, getAssets)) return;
  if (path.startsWith('/api/provisioning/')) {
    try {
      if (req.method !== 'GET' && !isSameOrigin(req)) throw new RequestError(403, '같은 출처의 개통 화면에서 다시 요청하세요.');
      if (await resourceManagement.handle(req, res, path) || await provisioningJobs.handle(req, res, path)) return;
      sendJson(res, 404, { error: '개통 API 경로를 찾을 수 없습니다.' });
    } catch (error) {
      req.resume();
      if (error instanceof RequestError) sendJson(res, error.status, { error: error.message });
      else {
        console.error('Provisioning:', error.code ?? error.name);
        sendJson(res, 500, { error: '개통 요청을 처리하지 못했습니다.' });
      }
    }
    return;
  }
  if (req.method === 'GET' && (path === '/api/operations' || path === '/healthz')) {
    let storageReady = false;
    try {
      storageReady = checkStorage.get().value === 1;
    } catch (error) {
      console.error('Storage readiness:', error.code ?? error.name);
    }
    const age = Date.now() - Date.parse(snapshotAt);
    const collectorStatus = collectionError ? 'error' : !snapshotAt ? 'waiting' : age > 45000 ? 'stale' : 'success';
    const ready = storageReady && collectorStatus === 'success';
    if (path === '/healthz') {
      sendJson(res, ready ? 200 : 503, { ready, collector: collectorStatus, storage: storageReady });
      return;
    }
    const successes = new Map((storageReady ? lastSuccesses.all() : []).map(row => [row.server_id, row]));
    const incidents = { critical: 0, warning: 0 };
    for (const row of storageReady ? getIncidentCounts.all() : []) {
      if (Object.hasOwn(incidents, row.severity)) incidents[row.severity] = row.count;
    }
    const profiles = (storageReady ? connectionAdmin.profilesFor(getAssets()) : []).map(profile => {
      const checkedAt = profile.collection?.at ?? null;
      const delayed = checkedAt && Date.now() - Date.parse(checkedAt) > (profile.intervalSeconds + 15) * 1000 + profile.timeoutMs;
      const status = profile.status !== 'lab-active' ? profile.status :
        delayed ? 'stale' : profile.collection?.status ?? 'waiting';
      const previousSuccess = successes.get(profile.serverId);
      const sameRevision = previousSuccess?.profile_revision === profile.revision;
      return {
        serverId: profile.serverId, protocol: profile.protocol, status, checkedAt,
        code: profile.collection?.code ?? null,
        lastSuccessAt: sameRevision ? previousSuccess.collected_at : null,
      };
    });
    sendJson(res, ready ? 200 : 503, {
      uptimeSeconds: Math.floor(process.uptime()),
      storage: { ready: storageReady }, incidents,
      collector: { status: collectorStatus, lastSnapshotAt: snapshotAt, profiles },
      provisioning: storageReady ? provisioningJobs.summary() : { stats: {} },
    });
    return;
  }
  if (req.method === 'GET' && ['/downloads/in-netdeck-screenshots.zip', '/downloads/in-0000-screenshots.zip', '/downloads/smartship-screenshots.zip'].includes(path)) {
    try {
      const archive = await readFile(dataDirectory + '/smartship-screenshots.zip');
      res.writeHead(200, {
        ...headers,
        'Content-Type': 'application/zip',
        'Content-Disposition': 'attachment; filename="in-netdeck-screenshots.zip"',
      }).end(archive);
    } catch (error) {
      res.writeHead(error.code === 'ENOENT' ? 404 : 500, headers).end();
    }
    return;
  }
  if (req.method === 'GET' && path === '/api/dashboard') {
    const { body, etag, ready } = dashboard;
    const cache = { ...headers, 'Cache-Control': 'private, no-cache', ETag: etag };
    if (ready && req.headers['if-none-match']?.split(',').some(value => [etag, 'W/' + etag, '*'].includes(value.trim()))) {
      res.writeHead(304, cache).end();
      return;
    }
    res.writeHead(ready ? 200 : 503, { ...cache, 'Content-Type': 'application/json' }).end(body);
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
}).listen(Number(process.env.PORT || 3000), bindHost);

process.once('SIGTERM', shutdown);
process.once('SIGINT', shutdown);
function shutdown() {
  stopping = true;
  clearTimeout(collectionTimer);
  const deadline = setTimeout(() => process.exit(1), 5000);
  deadline.unref();
  webServer.close(async () => {
    try {
      await collectionRound;
      await provisioningJobs.close();
      await Promise.all([
        provisioningCore.close(), simProxmox.close(), realProxmox?.close(), hostReceiver.close(),
        redfish.close(), snmp.close(), hostAgent.close(), simHttps.close(), simMessages.close(),
      ]);
      emulator.closeAllConnections();
      emulator.close(() => {
        database.close();
        clearTimeout(deadline);
      });
    } catch (error) {
      console.error('Shutdown:', error.code ?? error.name);
      process.exitCode = 1;
    }
  });
}
