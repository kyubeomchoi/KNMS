import { createServer } from 'node:http';
import { metricFixtures } from './metric-fixtures.mjs';

const groups = [
  ['SRV', '응용서버', 5], ['SW', 'L3 스위치', 5], ['UPS', 'UPS', 2],
  ['CPE', '5G CPE', 2], ['RoIP', 'RoIP', 1], ['GW', 'IoT 게이트웨이', 30],
  ['BLE', 'BLE Reader', 200], ['FIRE', '화재 센서', 50], ['ENV', '온습도 센서', 44],
];
const assets = groups.flatMap(([prefix, type, count]) => Array.from({ length: count }, (_, i) => ({
  id: prefix + '-' + String(i + 1).padStart(2, '0'), type,
  rack: prefix === 'SRV' ? (i < 3 ? 1 : 2) : null,
  unit: prefix === 'SRV' ? 36 - (i < 3 ? i : i - 3) * 4 : null,
})));

export function createEmulator() {
  let scenario = 'demo';
  let revision = 0;
  function setScenario(mode) {
    if (!['demo', 'normal'].includes(mode)) return false;
    if (scenario !== mode) {
      scenario = mode;
      revision += 1;
    }
    return true;
  }
  const scenarioStatus = () => ({ scenario: scenario === 'demo' ? 'incident' : 'normal', revision });
  function getAssets(now = Date.now()) {
    const tick = Math.floor(now / 15000);
    return assets.map((asset, i) => ({
      ...asset,
      state: scenario === 'demo' && [4, 7].includes(i) ? 'critical'
        : scenario === 'demo' && [1, 6, 10, 14, 30].includes(i) ? 'warning'
        : i >= 331 ? 'unknown' : 'normal',
      cpu: asset.rack ? (scenario === 'demo' && i === 4 ? 96 : 27 + ((tick + i * 17) % 34)) : null,
      memory: asset.rack ? 48 + ((tick + i * 7) % 39) : null,
      disk: asset.rack ? [68, 53, 87, 61, 72][i] : null,
      rxMbps: asset.rack ? 32 + ((tick + i * 13) % 34) : null,
      txMbps: asset.rack ? 14 + ((tick + i * 11) % 27) : null,
    }));
  }
  const server = createServer((req, res) => {
    const url = new URL(req.url, 'http://localhost');
    if (req.method === 'PUT' && url.pathname === '/scenario' && setScenario(url.searchParams.get('mode'))) {
      res.writeHead(204).end();
      return;
    }
    if (url.pathname !== '/snapshot' || req.method !== 'GET') {
      res.writeHead(404).end();
      return;
    }
    const now = Date.now();
    const samples = getAssets(now);
    const traffic = Array.from({ length: 24 }, (_, i) => ({
      hour: i,
      rx: Math.round(45 + 2 * i + 18 * Math.sin(i * .77) + 10 * Math.cos(i * 1.67)),
      tx: Math.round(22 + 1.2 * i + 8 * Math.sin(i * .95) + 4 * Math.cos(i * 1.51)),
    }));
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({
      source: 'emulator', observedAt: new Date(now).toISOString(), assets: samples, traffic, metrics: metricFixtures,
    }));
  });
  return Object.assign(server, { getAssets, setScenario, scenarioStatus });
}
