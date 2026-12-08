import { open } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';

export const samplePath = '/v1/host-telemetry';
export const sampleLimit = 32768;
export const serverIdPattern = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/;
export const uuidPattern = /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
export const maxSampleAgeMs = 86400000 * 7;

export function agentError(code, retryable = false) {
  return Object.assign(new Error(code), { code, retryable });
}

export async function readBounded(path, limit) {
  const file = await open(path, 'r');
  try {
    const details = await file.stat();
    if (!details.isFile() || details.size > limit) throw agentError('file-size');
    const result = Buffer.alloc(limit + 1);
    let total = 0;
    while (total <= limit) {
      const { bytesRead } = await file.read(result, total, result.length - total, total);
      if (!bytesRead) return result.subarray(0, total);
      total += bytesRead;
    }
    throw agentError('file-size');
  } finally {
    await file.close();
  }
}

export async function readConfig(path) {
  try {
    const data = JSON.parse(await readBounded(path, 16384));
    if (!data || typeof data !== 'object' || Array.isArray(data)) throw agentError('config');
    return { data, directory: dirname(resolve(path)) };
  } catch {
    throw agentError('config');
  }
}

export function requiredFile(directory, value) {
  if (typeof value !== 'string' || !value.trim()) throw agentError('config');
  return resolve(directory, value);
}

export async function readToken(directory, value) {
  const token = (await readBounded(requiredFile(directory, value), 1024)).toString('ascii').trim();
  if (!/^[a-z0-9._~-]{32,256}$/i.test(token)) throw agentError('config-token');
  return token;
}

export function intOption(value, fallback, min, max) {
  if (value === undefined) return fallback;
  if (!Number.isInteger(value) || value < min || value > max) throw agentError('config');
  return value;
}

export function namedOptions(value, pattern, limit) {
  if (value === undefined) return [];
  if (!Array.isArray(value) || value.length > limit || value.some(name => typeof name !== 'string' || !pattern.test(name)) ||
      new Set(value).size !== value.length) throw agentError('config');
  return value;
}

export async function readRequestJson(message, limit) {
  const chunks = [];
  let size = 0;
  if (Number(message.headers['content-length']) > limit) throw agentError('body-limit');
  for await (const chunk of message.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > limit) throw agentError('body-limit');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

const nullableNumber = (value, max = Number.MAX_SAFE_INTEGER) =>
  value === null || (typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= max);
const labelPattern = /^[A-Za-z0-9][A-Za-z0-9._ -]{0,31}$/;
export const processPattern = /^[A-Za-z0-9_.-]{1,15}$/;

export function normalizeSample(value, now = Date.now()) {
  const observedAtMs = Date.parse(value?.observedAt);
  if (!value || value.version !== 1 || typeof value.serverId !== 'string' || !serverIdPattern.test(value.serverId) ||
      typeof value.sampleId !== 'string' || !uuidPattern.test(value.sampleId) || typeof value.observedAt !== 'string' ||
      !Number.isFinite(observedAtMs) || observedAtMs < now - maxSampleAgeMs || observedAtMs > now + 300000 ||
      ['cpu', 'memory', 'disk'].some(key => !nullableNumber(value[key], 100)) ||
      ['rxMbps', 'txMbps'].some(key => !nullableNumber(value[key])) ||
      !Array.isArray(value.mounts) || value.mounts.length > 16) throw agentError('invalid-sample');
  const mounts = value.mounts.map(mount => {
    if (!mount || typeof mount.label !== 'string' || !labelPattern.test(mount.label) ||
        !nullableNumber(mount.capacityBytes) || !nullableNumber(mount.availableBytes) ||
        !nullableNumber(mount.usagePercent, 100) ||
        (mount.availableBytes !== null && mount.capacityBytes !== null && mount.availableBytes > mount.capacityBytes)) {
      throw agentError('invalid-sample');
    }
    const { label, capacityBytes, availableBytes, usagePercent } = mount;
    return { label, capacityBytes, availableBytes, usagePercent };
  });
  const processInfo = value.processes;
  if (!processInfo || !Number.isInteger(processInfo.inspected) || processInfo.inspected < 0 || processInfo.inspected > 4096 ||
      typeof processInfo.truncated !== 'boolean' || !Array.isArray(processInfo.matched) || processInfo.matched.length > 16) {
    throw agentError('invalid-sample');
  }
  const matched = processInfo.matched.map(item => {
    if (!item || typeof item.name !== 'string' || !processPattern.test(item.name) || !Number.isInteger(item.count) ||
        item.count < 0 || item.count > processInfo.inspected || !nullableNumber(item.rssBytes)) throw agentError('invalid-sample');
    const { name, count, rssBytes } = item;
    return { name, count, rssBytes };
  });
  const { sampleId, serverId, cpu, memory, disk, rxMbps, txMbps } = value;
  return { version: 1, sampleId: sampleId.toLowerCase(), serverId, observedAt: new Date(observedAtMs).toISOString(),
    cpu, memory, disk, rxMbps, txMbps, mounts,
    processes: { inspected: processInfo.inspected, truncated: processInfo.truncated, matched } };
}

export function validMounts(mounts = [{ path: '/', label: 'root' }]) {
  if (!Array.isArray(mounts) || mounts.length > 16 ||
      mounts.some(mount => !mount || typeof mount.path !== 'string' || !mount.path.startsWith('/') ||
        mount.path.includes('\x00') || typeof mount.label !== 'string' || !labelPattern.test(mount.label)) ||
      new Set(mounts.map(mount => mount.label)).size !== mounts.length) throw agentError('config');
  return mounts.map(({ path, label }) => ({ path, label }));
}
