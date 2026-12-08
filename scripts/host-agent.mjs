import { randomUUID } from 'node:crypto';
import { unlink, open, rename } from 'node:fs/promises';
import { request } from 'node:https';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLinuxSampler } from '../host-agent-linux.mjs';
import { agentError, intOption, maxSampleAgeMs, namedOptions, normalizeSample, processPattern, readBounded, readConfig,
  readRequestJson, readToken, requiredFile, sampleLimit, samplePath, serverIdPattern, validMounts } from '../host-agent-shared.mjs';

export async function loadHostAgentConfig(configPath) {
  try {
    const { data, directory } = await readConfig(configPath);
    const endpoint = new URL(data.endpoint);
    if (typeof data.serverId !== 'string' || !serverIdPattern.test(data.serverId) || endpoint.protocol !== 'https:' ||
        endpoint.username || endpoint.password || endpoint.pathname !== samplePath || endpoint.search || endpoint.hash) {
      throw agentError('config');
    }
    return {
      endpoint,
      serverId: data.serverId,
      token: await readToken(directory, data.tokenFile),
      ca: data.caFile === undefined ? undefined : await readBounded(requiredFile(directory, data.caFile), 1048576),
      queueFile: data.queueFile === undefined ? undefined : requiredFile(directory, data.queueFile),
      queueLimit: intOption(data.queueLimit, 100, 1, 500),
      intervalSeconds: intOption(data.intervalSeconds, 30, 5, 3600),
      timeoutMs: intOption(data.timeoutMs, 3500, 100, 15000),
      mounts: validMounts(data.mounts),
      interfaceNames: namedOptions(data.interfaceNames, /^[A-Za-z0-9_.-]{1,15}$/, 16),
      processNames: namedOptions(data.processNames, processPattern, 16),
    };
  } catch {
    throw agentError('host-agent-config');
  }
}

export function sendHostSample(config, sample, signal) {
  const payload = JSON.stringify(sample);
  const deadline = AbortSignal.timeout(config.timeoutMs);
  const combined = signal ? AbortSignal.any([signal, deadline]) : deadline;
  return new Promise((accept, reject) => {
    const req = request(config.endpoint, {
      method: 'POST',
      ca: config.ca,
      rejectUnauthorized: true,
      minVersion: 'TLSv1.2',
      signal: combined,
      headers: { Authorization: 'Bearer ' + config.token, 'X-Agent-Id': config.serverId,
        'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) },
    }, async res => {
      const { statusCode } = res;
      if (statusCode !== 200 && statusCode !== 202) {
        res.destroy();
        const code = [401, 403].includes(statusCode) ? 'agent-credential'
          : statusCode >= 500 || statusCode === 429 ? 'receiver-retry'
          : statusCode >= 300 && statusCode < 400 ? 'redirect-blocked' : 'sample-rejected';
        reject(agentError(code, code === 'receiver-retry'));
        return;
      }
      try {
        const receipt = await readRequestJson(res, 1024);
        if (receipt.sampleId !== sample.sampleId || !Number.isFinite(Date.parse(receipt.receivedAt))) {
          throw agentError('receipt-invalid', true);
        }
        accept(receipt);
      } catch {
        reject(agentError('receipt-invalid', true));
      }
    });
    req.once('error', error => {
      if (deadline.aborted) reject(agentError('send-timeout', true));
      else if (signal?.aborted) reject(agentError('stopped', true));
      else if (/TLS|SSL|CERT|UNABLE_TO_VERIFY|UNABLE_TO_GET_ISSUER|SELF_SIGNED|INVALID_CA/.test(error.code ?? '')) {
        reject(agentError('send-tls'));
      } else reject(agentError('send-connection', true));
    });
    req.end(payload);
  });
}

async function writeQueue(path, items) {
  if (!path) return;
  const temporary = path + '.' + randomUUID() + '.tmp';
  let file;
  try {
    file = await open(temporary, 'wx', 0o600);
    await file.writeFile(JSON.stringify(items));
    await file.sync();
    await file.close();
    file = undefined;
    await rename(temporary, path);
  } catch {
    await file?.close().catch(() => {});
    await unlink(temporary).catch(() => {});
    throw agentError('queue-write');
  }
}

export async function openHostQueue(config) {
  let items = [];
  if (config.queueFile) {
    let rows;
    try { rows = JSON.parse(await readBounded(config.queueFile, 500 * sampleLimit + 10)); }
    catch (error) { if (error.code !== 'ENOENT') throw agentError('queue-load'); }
    if (rows !== undefined) {
      if (!Array.isArray(rows) || rows.length > 500) throw agentError('queue-load');
      try {
        items = rows.filter(row => Date.now() - Date.parse(row?.observedAt) < maxSampleAgeMs).map(row => normalizeSample(row));
        if (items.some(row => row.serverId !== config.serverId)) throw agentError('queue-load');
        items = items.slice(-config.queueLimit);
      } catch { throw agentError('queue-load'); }
    }
  }
  async function replace(next) {
    await writeQueue(config.queueFile, next);
    items = next;
  }
  return {
    async append(sample) {
      const current = items.filter(row => Date.now() - Date.parse(row.observedAt) < maxSampleAgeMs);
      const next = [...current, normalizeSample(sample)].slice(-config.queueLimit);
      const dropped = items.length + 1 - next.length;
      await replace(next);
      return dropped;
    },
    first: () => items[0],
    size: () => items.length,
    release: () => replace(items.slice(1)),
  };
}

export function createHostAgent(config, queue, { onEvent = () => {}, signal } = {}) {
  const sampler = createLinuxSampler(config);
  let retryAt = 0;
  let backoff = 1000;
  return {
    async tick() {
      if (signal?.aborted) return;
      try {
        const dropped = await queue.append(await sampler());
        if (dropped) onEvent({ code: 'queue-dropped', dropped, pending: queue.size() });
        if (Date.now() < retryAt) return;
        for (let attempt = 0; attempt < 10 && queue.first() && !signal?.aborted; attempt++) {
          let receipt;
          try {
            receipt = await sendHostSample(config, queue.first(), signal);
          } catch (error) {
            retryAt = Date.now() + backoff;
            backoff = Math.min(60000, backoff * 2);
            onEvent({ code: error.code ?? 'send-error', pending: queue.size() });
            return;
          }
          await queue.release();
          onEvent({ code: 'delivered', receivedAt: receipt.receivedAt, pending: queue.size() });
          retryAt = 0;
          backoff = 1000;
        }
      } catch (error) {
        onEvent({ code: error.code ?? 'sample-error', pending: queue.size() });
      }
    },
  };
}

async function main() {
  if (process.argv.length !== 3) {
    console.error('사용법: node scripts/host-agent.mjs <송신기 JSON>');
    process.exitCode = 2;
    return;
  }
  const controller = new AbortController();
  let timer;
  const stop = () => {
    controller.abort();
    clearTimeout(timer);
  };
  process.once('SIGINT', stop);
  process.once('SIGTERM', stop);
  try {
    const config = await loadHostAgentConfig(process.argv[2]);
    const queue = await openHostQueue(config);
    const agent = createHostAgent(config, queue, { signal: controller.signal, onEvent: event => console.log(JSON.stringify(event)) });
    async function tick() {
      await agent.tick();
      if (!controller.signal.aborted) timer = setTimeout(tick, config.intervalSeconds * 1000);
    }
    await tick();
  } catch (error) {
    console.error(error.code ?? 'host-agent-start');
    process.exitCode = 1;
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) await main();
