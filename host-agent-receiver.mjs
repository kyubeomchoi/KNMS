import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer } from 'node:https';
import { isIP } from 'node:net';
import { agentError, intOption, normalizeSample, readBounded, readConfig, readRequestJson, readToken,
  requiredFile, sampleLimit, samplePath, serverIdPattern } from './host-agent-shared.mjs';

const digest = value => createHash('sha256').update(value).digest();
const send = (res, status, value) => res.writeHead(status, {
  'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store',
}).end(JSON.stringify(value));

async function receiverConfig(configPath) {
  try {
    const { data, directory } = await readConfig(configPath);
    const host = data.host ?? '127.0.0.1';
    const port = intOption(data.port, 3446, 0, 65535);
    const staleMs = intOption(data.staleAfterSeconds, 90, 5, 86400) * 1000;
    if (typeof host !== 'string' || (!isIP(host) && host !== 'localhost') || !Array.isArray(data.agents) ||
        !data.agents.length || data.agents.length > 256 ||
        data.agents.some(agent => !agent || typeof agent.serverId !== 'string' || !serverIdPattern.test(agent.serverId)) ||
        new Set(data.agents.map(agent => agent.serverId)).size !== data.agents.length) throw agentError('config');
    const [key, cert, agents] = await Promise.all([
      readBounded(requiredFile(directory, data.keyFile), 1048576),
      readBounded(requiredFile(directory, data.certFile), 1048576),
      Promise.all(data.agents.map(async ({ serverId, tokenFile }) => [serverId, digest(await readToken(directory, tokenFile))])),
    ]);
    if (new Set(agents.map(([, hash]) => hash.toString('hex'))).size !== agents.length) throw agentError('config-token');
    return { host, port, key, cert, agents: new Map(agents), staleMs };
  } catch {
    throw agentError('host-agent-receiver-config');
  }
}

export async function startHostAgentReceiver({ configPath, database } = {}) {
  if (!configPath) return { status: () => ({ source: 'linux-agent', configured: false, hosts: [] }), close: async () => {} };
  const config = await receiverConfig(configPath);

  database.exec(`
    CREATE TABLE IF NOT EXISTS linux_agent_receipts (
      receipt_no INTEGER PRIMARY KEY, server_id TEXT NOT NULL, sample_id TEXT NOT NULL,
      body_hash TEXT NOT NULL, received_at TEXT NOT NULL, UNIQUE(server_id, sample_id)
    );
    CREATE INDEX IF NOT EXISTS linux_agent_recent_receipt ON linux_agent_receipts(server_id, receipt_no DESC);
    CREATE TABLE IF NOT EXISTS linux_agent_latest (
      server_id TEXT PRIMARY KEY, observed_at TEXT NOT NULL, received_at TEXT NOT NULL, body TEXT NOT NULL
    );
  `);
  const previous = database.prepare('SELECT body_hash, received_at FROM linux_agent_receipts WHERE server_id = ? AND sample_id = ?');
  const record = database.prepare('INSERT INTO linux_agent_receipts(server_id, sample_id, body_hash, received_at) VALUES (?, ?, ?, ?)');
  const retain = database.prepare(`DELETE FROM linux_agent_receipts WHERE server_id = ? AND receipt_no < (
    SELECT receipt_no FROM linux_agent_receipts WHERE server_id = ? ORDER BY receipt_no DESC LIMIT 1 OFFSET 4095
  )`);
  const publish = database.prepare(`
    INSERT INTO linux_agent_latest(server_id, observed_at, received_at, body) VALUES (?, ?, ?, ?)
    ON CONFLICT(server_id) DO UPDATE SET observed_at = excluded.observed_at,
      received_at = excluded.received_at, body = excluded.body
    WHERE excluded.observed_at >= linux_agent_latest.observed_at
  `);
  const latest = database.prepare('SELECT observed_at, received_at, body FROM linux_agent_latest WHERE server_id = ?');

  function persist(sample) {
    const body = JSON.stringify(sample);
    const hash = digest(body).toString('hex');
    const replay = previous.get(sample.serverId, sample.sampleId);
    if (replay) {
      if (replay.body_hash !== hash) throw agentError('sample-conflict');
      return { duplicate: true, receivedAt: replay.received_at };
    }
    const receivedAt = new Date().toISOString();
    database.exec('BEGIN IMMEDIATE');
    try {
      record.run(sample.serverId, sample.sampleId, hash, receivedAt);
      publish.run(sample.serverId, sample.observedAt, receivedAt, body);
      retain.run(sample.serverId, sample.serverId);
      database.exec('COMMIT');
      return { duplicate: false, receivedAt };
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
  }

  const receiver = createServer({
    cert: config.cert, key: config.key, minVersion: 'TLSv1.2', handshakeTimeout: 5000,
    requestTimeout: 5000, headersTimeout: 5000, maxHeaderSize: 8192,
  }, async (req, res) => {
    if (req.method !== 'POST' || req.url !== samplePath) {
      req.resume();
      send(res, 404, { error: 'route' });
      return;
    }
    const serverId = req.headers['x-agent-id'];
    const secret = /^Bearer ([a-z0-9._~-]{32,256})$/i.exec(req.headers.authorization ?? '')?.[1];
    const expected = config.agents.get(serverId);
    if (!secret || !expected || !timingSafeEqual(digest(secret), expected)) {
      req.resume();
      send(res, 401, { error: 'agent-credential' });
      return;
    }
    if (req.headers['content-type'] !== 'application/json') {
      req.resume();
      send(res, 415, { error: 'content-type' });
      return;
    }
    try {
      const sample = normalizeSample(await readRequestJson(req, sampleLimit));
      if (sample.serverId !== serverId) throw agentError('sample-identity');
      const { duplicate, receivedAt } = persist(sample);
      send(res, duplicate ? 200 : 202, { sampleId: sample.sampleId, receivedAt });
    } catch (error) {
      req.resume();
      if (error instanceof SyntaxError) send(res, 400, { error: 'sample-json' });
      else if (error.code === 'body-limit') send(res, 413, { error: 'body-limit' });
      else if (error.code === 'invalid-sample' || error.code === 'sample-identity') send(res, 422, { error: error.code });
      else if (error.code === 'sample-conflict') send(res, 409, { error: error.code });
      else send(res, 503, { error: 'sample-store' });
    }
  });
  await new Promise((accept, reject) => {
    receiver.once('error', reject);
    receiver.listen(config.port, config.host, () => {
      receiver.removeListener('error', reject);
      accept();
    });
  });

  return {
    port: receiver.address().port,
    status() {
      const now = Date.now();
      const hosts = [...config.agents.keys()].map(serverId => {
        const row = latest.get(serverId);
        if (!row) return { serverId, status: 'waiting', observedAt: null, receivedAt: null, cpu: null,
          memory: null, disk: null, rxMbps: null, txMbps: null, mounts: [], processes: null };
        const { cpu, memory, disk, rxMbps, txMbps, mounts, processes } = JSON.parse(row.body);
        const status = now - Math.min(Date.parse(row.received_at), Date.parse(row.observed_at)) > config.staleMs ? 'stale' : 'fresh';
        return { serverId, status, observedAt: row.observed_at, receivedAt: row.received_at,
          cpu, memory, disk, rxMbps, txMbps, mounts, processes };
      });
      return { source: 'linux-agent', configured: true, hosts };
    },
    close: () => new Promise((accept, reject) => {
      receiver.close(error => error ? reject(error) : accept());
      receiver.closeAllConnections();
    }),
  };
}
