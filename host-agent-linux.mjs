import { randomUUID } from 'node:crypto';
import { open, readFile, readdir, statfs } from 'node:fs/promises';

const asPercent = (used, total) => total > 0 && used >= 0 && used <= total ? Math.round(1000 * used / total) / 10 : null;
const mib = 1024;

async function procText(path) {
  try { return await readFile('/proc/' + path, 'utf8'); }
  catch { return ''; }
}

function cpuCounters(text) {
  const line = text.split('\n', 1)[0];
  if (!/^cpu\s/.test(line)) return null;
  const counters = line.trim().split(/\s+/).slice(1, 9).map(Number);
  if (counters.length < 4 || counters.some(value => !Number.isSafeInteger(value) || value < 0)) return null;
  return { total: counters.reduce((total, value) => total + value, 0), idle: counters[3] + (counters[4] ?? 0) };
}
function useBetween(before, after) {
  if (!before || !after) return null;
  const total = after.total - before.total;
  return asPercent(total - (after.idle - before.idle), total);
}
function memoryPercent(text) {
  const total = Number(/^MemTotal:\s+(\d+) kB/m.exec(text)?.[1]);
  const available = Number(/^MemAvailable:\s+(\d+) kB/m.exec(text)?.[1]);
  return asPercent(total - available, total);
}

async function mountStats({ path, label }) {
  try {
    const stats = await statfs(path);
    const capacityBytes = stats.bsize * stats.blocks;
    const availableBytes = stats.bsize * stats.bavail;
    if (!Number.isSafeInteger(capacityBytes) || !Number.isSafeInteger(availableBytes) ||
        capacityBytes < availableBytes || availableBytes < 0) throw new Error('invalid filesystem size');
    return { label, capacityBytes, availableBytes, usagePercent: asPercent(capacityBytes - availableBytes, capacityBytes) };
  } catch {
    return { label, capacityBytes: null, availableBytes: null, usagePercent: null };
  }
}

function networkCounters(text, names) {
  if (!names.length) return null;
  const counters = new Map();
  for (const line of text.split('\n')) {
    const [name, row] = line.split(':');
    if (!row || !names.includes(name.trim())) continue;
    const fields = row.trim().split(/\s+/);
    try { counters.set(name.trim(), [BigInt(fields[0]), BigInt(fields[8])]); }
    catch { return null; }
  }
  if (counters.size !== names.length) return null;
  return counters;
}

function transferBetween(before, after, elapsedMs) {
  if (!before || !after || !(elapsedMs > 0)) return [null, null];
  let rx = 0n;
  let tx = 0n;
  for (const [name, [currentRx, currentTx]] of after) {
    const [previousRx, previousTx] = before.get(name);
    if (previousRx > currentRx || previousTx > currentTx) return [null, null];
    rx += currentRx - previousRx;
    tx += currentTx - previousTx;
  }
  return [rx, tx].map(value => Math.round(Number(value) * 8 / elapsedMs) / 1000);
}

async function processSummary(watches) {
  let entries;
  try { entries = await readdir('/proc', { withFileTypes: true }); }
  catch { return { inspected: 0, truncated: true, matched: [] }; }
  const pids = entries.filter(file => file.isDirectory() && /^\d+$/.test(file.name)).map(file => file.name);
  const inspected = Math.min(4096, pids.length);
  let truncated = pids.length > inspected;
  const byName = new Map(watches.map(name => [name, { name, count: 0, rssBytes: 0 }]));
  if (!watches.length) return { inspected, truncated, matched: [] };
  async function inspect(pid) {
    let file;
    try {
      file = await open('/proc/' + pid + '/status', 'r');
      const buffer = Buffer.alloc(4096);
      const { bytesRead } = await file.read(buffer, 0, buffer.length, 0);
      const summary = buffer.subarray(0, bytesRead).toString('utf8');
      const name = /^Name:\s+(\S+)$/m.exec(summary)?.[1];
      const item = byName.get(name);
      if (!item) return;
      item.count += 1;
      const rss = Number(/^VmRSS:\s+(\d+) kB/m.exec(summary)?.[1]);
      item.rssBytes = item.rssBytes === null || !Number.isSafeInteger(rss) ? null : item.rssBytes + rss * mib;
    } catch (error) {
      if (error.code !== 'ENOENT' && error.code !== 'ESRCH') truncated = true;
    } finally {
      await file?.close();
    }
  }
  for (let index = 0; index < inspected; index += 32) {
    await Promise.all(pids.slice(index, index + 32).map(inspect));
  }
  return { inspected, truncated, matched: [...byName.values()] };
}

export function createLinuxSampler({ serverId, mounts, interfaceNames = [], processNames = [] }) {
  if (process.platform !== 'linux') throw new Error('linux-required');
  let previous;
  return async function sample() {
    const [cpuText, memoryText, networkText, disks, processes] = await Promise.all([
      procText('stat'), procText('meminfo'), interfaceNames.length ? procText('net/dev') : '',
      Promise.all(mounts.map(mountStats)), processSummary(processNames),
    ]);
    const now = performance.now();
    const current = { cpu: cpuCounters(cpuText), network: networkCounters(networkText, interfaceNames), now };
    const [rxMbps, txMbps] = transferBetween(previous?.network, current.network, now - (previous?.now ?? now));
    const cpu = useBetween(previous?.cpu, current.cpu);
    previous = current;
    const memory = memoryPercent(memoryText);
    const diskMeasurements = disks.map(disk => disk.usagePercent).filter(value => value !== null);
    return { version: 1, sampleId: randomUUID(), serverId, observedAt: new Date().toISOString(), cpu, memory,
      disk: diskMeasurements.length ? Math.max(...diskMeasurements) : null, rxMbps, txMbps, mounts: disks, processes };
  };
}
