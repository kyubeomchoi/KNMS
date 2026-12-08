import { randomUUID, timingSafeEqual } from 'node:crypto';
import { open } from 'node:fs/promises';
import { createServer, request } from 'node:https';
import { dirname, resolve } from 'node:path';
import { getLabTls } from './lab-tls.mjs';

const apiPath = '/api2/json/cluster/resources';
const responseLimit = 4 * 1024 * 1024;
const resourceLimit = 10000;
const tokenIdPattern = /^[\w.+-]{1,96}@[\w.-]{1,48}![\w.-]{1,64}$/;
const tokenSecretPattern = /^[\w.~-]{12,256}$/;
const messages = {
  config: 'Proxmox 설정, CA 또는 API 토큰 파일을 확인하세요.',
  auth: 'Proxmox API 토큰과 조회 권한을 확인하세요.',
  tls: 'Proxmox 인증서와 신뢰 CA를 확인하세요.',
  timeout: 'Proxmox 조회 응답 시간이 초과되었습니다.',
  connection: 'Proxmox API에 연결할 수 없습니다.',
  upstream: 'Proxmox API가 정상 응답을 반환하지 않았습니다.',
  response: 'Proxmox API 응답의 형식 또는 크기가 올바르지 않습니다.',
};

class ProxmoxError extends Error {
  constructor(code) {
    super(messages[code]);
    this.code = code;
  }
}

async function readBounded(path, limit) {
  const file = await open(path, 'r');
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > limit) throw new ProxmoxError('config');
    const buffer = Buffer.alloc(limit + 1);
    const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
    if (bytesRead > limit) throw new ProxmoxError('config');
    return buffer.subarray(0, bytesRead);
  } finally {
    await file.close();
  }
}

async function connectionFromConfig(configPath) {
  try {
    const config = JSON.parse(await readBounded(configPath, 16384));
    if (typeof config?.endpoint !== 'string' || typeof config.tokenId !== 'string' ||
        typeof config.tokenSecretFile !== 'string' || !config.tokenSecretFile ||
        !tokenIdPattern.test(config.tokenId) ||
        (config.caFile !== undefined && (typeof config.caFile !== 'string' || !config.caFile))) {
      throw new ProxmoxError('config');
    }
    const endpoint = new URL(config.endpoint);
    if (endpoint.protocol !== 'https:' || endpoint.username || endpoint.password ||
        endpoint.pathname !== '/' || endpoint.search || endpoint.hash) throw new ProxmoxError('config');
    const directory = dirname(resolve(configPath));
    const tokenSecret = (await readBounded(resolve(directory, config.tokenSecretFile), 4096)).toString('utf8').trim();
    if (!tokenSecretPattern.test(tokenSecret)) throw new ProxmoxError('config');
    const ca = config.caFile ? await readBounded(resolve(directory, config.caFile), 1048576) : undefined;
    if (ca && !ca.toString('ascii').includes('-----BEGIN CERTIFICATE-----')) throw new ProxmoxError('config');
    return { endpoint, ca, authorization: `PVEAPIToken=${config.tokenId}=${tokenSecret}` };
  } catch {
    throw new ProxmoxError('config');
  }
}

function labRows(anchor) {
  const phase = Math.floor((Date.now() - anchor) / 15000);
  const nodes = Array.from({ length: 5 }, (_, index) => {
    const host = `SRV-0${index + 1}`;
    return {
      id: 'node/' + host, type: 'node', node: host, status: 'online',
      cpu: (24 + ((index * 11 + phase) % 31)) / 100,
      mem: (39 + ((index * 7 + phase) % 26)) * 1024 ** 3, maxmem: 96 * 1024 ** 3,
      maxcpu: 24, uptime: 3600 * (40 - index) + phase * 15,
    };
  });
  const guests = nodes.flatMap((host, index) => Array.from({ length: 4 }, (_, position) => {
    const type = position === 3 ? 'lxc' : 'qemu';
    const vmid = 101 + index * 10 + position;
    const stopped = (index === 2 && position === 1) || (index === 4 && position === 0);
    const memory = [8, 16, 12, 4][position];
    const sample = index * 7 + position * 2 + phase;
    return {
      id: type + '/' + vmid, type, vmid, node: host.node, name: ['application', 'database', 'service', 'utility'][position] + `-0${index + 1}`,
      status: stopped ? 'stopped' : 'running', template: 0, maxcpu: position === 1 ? 8 : 4,
      cpu: stopped ? 0 : (4 + sample % 38) / 100, mem: stopped ? 0 : memory * (48 + sample % 25) * 1024 ** 3 / 100,
      maxmem: memory * 1024 ** 3, disk: (12 + index * 2 + position * 6) * 1024 ** 3,
      maxdisk: (position === 1 ? 128 : 64) * 1024 ** 3, uptime: stopped ? 0 : 22000 - index * 2400 + phase * 15,
      netin: stopped ? 0 : 64 * 1024 ** 2 + sample * 5000000,
      netout: stopped ? 0 : 22 * 1024 ** 2 + sample * 2600000,
    };
  }));
  return { nodes, guests };
}

async function startLab() {
  const { ca, cert, key } = await getLabTls('proxmox');
  const authorization = `PVEAPIToken=observer@pve!in-netdeck=${randomUUID()}`;
  const expected = Buffer.from(authorization);
  const anchor = Date.now();
  const server = createServer({ cert, key, minVersion: 'TLSv1.2' }, (req, res) => {
    const supplied = Buffer.from(req.headers.authorization ?? '');
    if (supplied.length !== expected.length || !timingSafeEqual(supplied, expected)) {
      res.writeHead(401).end();
      return;
    }
    const { nodes, guests } = labRows(anchor);
    const rows = req.method !== 'GET' ? null : {
      [apiPath + '?type=node']: nodes,
      [apiPath + '?type=vm']: guests,
    }[req.url];
    if (!Array.isArray(rows)) {
      res.writeHead(404).end();
      return;
    }
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data: rows }));
  });
  await new Promise((accept, reject) => {
    server.once('error', reject);
    server.listen(0, '127.0.0.1', accept);
  });
  return {
    endpoint: new URL('https://127.0.0.1:' + server.address().port),
    ca, authorization,
    close: () => new Promise(accept => { server.close(accept); server.closeAllConnections(); }),
  };
}

function classify(error, signal) {
  if (error instanceof ProxmoxError) return error;
  if (signal.aborted && signal.reason?.name === 'TimeoutError') return new ProxmoxError('timeout');
  if (/TLS|SSL|CERT|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER|SELF_SIGNED|INVALID_CA/.test(error.code ?? '')) {
    return new ProxmoxError('tls');
  }
  return new ProxmoxError('connection');
}

function fetchResources(connection, type, signal) {
  const url = new URL(apiPath + '?type=' + type, connection.endpoint);
  return new Promise((accept, reject) => {
    const pending = request(url, {
      method: 'GET',
      signal,
      ca: connection.ca,
      rejectUnauthorized: true,
      minVersion: 'TLSv1.2',
      headers: { Authorization: connection.authorization, Accept: 'application/json' },
    }, response => {
      if (response.statusCode !== 200) {
        response.destroy();
        reject(new ProxmoxError([401, 403].includes(response.statusCode) ? 'auth' : 'upstream'));
        return;
      }
      const chunks = [];
      let size = 0;
      response.on('error', reject);
      response.on('data', chunk => {
        size += chunk.length;
        if (size > responseLimit) {
          response.destroy(new ProxmoxError('response'));
          return;
        }
        chunks.push(chunk);
      });
      response.on('end', () => {
        try {
          if (!response.complete) throw new ProxmoxError('response');
          const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
          if (!Array.isArray(body?.data) || body.data.length > resourceLimit) throw new ProxmoxError('response');
          accept(body.data);
        } catch {
          reject(new ProxmoxError('response'));
        }
      });
    });
    pending.on('error', reject);
    pending.end();
  });
}

function cleanString(value) {
  return typeof value === 'string' && value.length > 0 && value.length <= 256 && !/[\u0000-\u001f\u007f]/.test(value) ? value : null;
}
function positive(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= Number.MAX_SAFE_INTEGER ? value : null;
}
function common(row) {
  const cpu = positive(row.cpu);
  return {
    cpuPercent: cpu === null || cpu > 1 ? null : Math.round(cpu * 1000) / 10,
    cpus: positive(row.maxcpu),
    memoryBytes: positive(row.mem),
    maxMemoryBytes: positive(row.maxmem),
    uptimeSeconds: positive(row.uptime),
  };
}
function nodeFrom(row) {
  const name = cleanString(row?.node);
  if (!name || row.type !== 'node') throw new ProxmoxError('response');
  return { id: 'node/' + name, name, status: ['online', 'offline'].includes(row.status) ? row.status : 'unknown', ...common(row) };
}
function guestFrom(row) {
  const node = cleanString(row?.node);
  const type = row?.type;
  const vmid = row?.vmid;
  if (!node || !['qemu', 'lxc'].includes(type) || !Number.isSafeInteger(vmid) || vmid < 1) {
    throw new ProxmoxError('response');
  }
  return {
    id: type + '/' + vmid, type, vmid, node, name: cleanString(row.name) ?? type + '/' + vmid,
    status: ['running', 'stopped', 'paused'].includes(row.status) ? row.status : 'unknown',
    template: row.template === 1 || row.template === true,
    ...common(row),
    diskBytes: positive(row.disk), maxDiskBytes: positive(row.maxdisk),
    netInBytes: positive(row.netin), netOutBytes: positive(row.netout),
  };
}
function uniqueRows(rows) {
  if (new Set(rows.map(row => row.id)).size !== rows.length) throw new ProxmoxError('response');
  return rows;
}

export async function startProxmoxMonitoring({ configPath, intervalMs = 15000, timeoutMs = 3500 } = {}) {
  const source = configPath ? 'proxmox' : 'lab';
  let snapshot = { source, status: 'loading', collectedAt: null, attemptedAt: null, stale: false, error: null, nodes: [], guests: [] };
  let connection;
  try {
    connection = configPath ? await connectionFromConfig(configPath) : await startLab();
  } catch (error) {
    const publicError = new ProxmoxError(error.code === 'config' ? 'config' : 'connection');
    snapshot = { ...snapshot, status: 'error', attemptedAt: new Date().toISOString(),
      error: { code: publicError.code, message: publicError.message } };
  }
  const lifecycle = new AbortController();
  let timer;
  let pending;
  async function poll() {
    const attemptedAt = new Date().toISOString();
    const signal = AbortSignal.any([lifecycle.signal, AbortSignal.timeout(timeoutMs)]);
    try {
      const [rawNodes, rawGuests] = await Promise.all([
        fetchResources(connection, 'node', signal), fetchResources(connection, 'vm', signal),
      ]);
      const nodes = uniqueRows(rawNodes.map(nodeFrom)).sort((a, b) => a.name.localeCompare(b.name));
      const guests = uniqueRows(rawGuests.map(guestFrom)).sort((a, b) => a.vmid - b.vmid);
      snapshot = { source, status: 'ok', collectedAt: new Date().toISOString(), attemptedAt, stale: false, error: null, nodes, guests };
    } catch (error) {
      if (lifecycle.signal.aborted) return;
      const failure = classify(error, signal);
      snapshot = { ...snapshot, status: 'error', attemptedAt, stale: Boolean(snapshot.collectedAt),
        error: { code: failure.code, message: failure.message } };
    }
  }
  function refresh() {
    if (!connection || lifecycle.signal.aborted) return Promise.resolve();
    pending ??= poll().finally(() => { pending = undefined; });
    return pending;
  }
  async function tick() {
    await refresh();
    if (!lifecycle.signal.aborted) timer = setTimeout(tick, intervalMs).unref();
  }
  if (connection) void tick();
  return {
    snapshot: () => snapshot,
    refresh,
    async close() {
      clearTimeout(timer);
      lifecycle.abort();
      await pending;
      await connection?.close?.();
    },
  };
}
