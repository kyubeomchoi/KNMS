import assert from 'node:assert/strict';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:https';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import test from 'node:test';
import { getLabTls } from '../lab-tls.mjs';
import { startProxmoxMonitoring } from '../proxmox.mjs';

const secret = 'unit-fixture-token-123';
const validHeader = `PVEAPIToken=reader@pve!in0000=${secret}`;
const validNode = { id: 'node/pve-a', type: 'node', node: 'pve-a', status: 'online', cpu: 0.215, mem: 4096, maxmem: 8192 };
const sampleGuest = { id: 'qemu/101', type: 'qemu', vmid: 101, node: 'pve-a', name: 'guest-a', status: 'running', cpu: 0.302 };

test('Proxmox LAB collects five nodes and twenty QEMU/LXC guests over HTTPS', async t => {
  const monitoring = await startProxmoxMonitoring();
  t.after(() => monitoring.close());
  await monitoring.refresh();
  const view = monitoring.snapshot();
  assert.equal(view.status, 'ok');
  assert.equal(view.source, 'lab');
  assert.equal(view.stale, false);
  assert.equal(view.nodes.length, 5);
  assert.equal(view.guests.length, 20);
  assert.deepEqual(view.nodes.map(node => node.name), ['SRV-01', 'SRV-02', 'SRV-03', 'SRV-04', 'SRV-05']);
  assert.deepEqual([...new Set(view.guests.map(guest => guest.type))].sort(), ['lxc', 'qemu']);
  assert.ok(view.guests.every(guest => view.nodes.some(node => node.name === guest.node)));
  assert.ok(view.guests.every(guest => guest.cpuPercent >= 0 && guest.cpuPercent <= 100));
  assert.ok(!JSON.stringify(view).includes('PVEAPIToken'));
});

test('Proxmox read-only real client routes, TLS, auth, failed-poll retention and stable IDs', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'in-netdeck-pve-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const tls = await getLabTls('pve-test');
  await writeFile(join(directory, 'pve-ca.pem'), tls.ca);
  await writeFile(join(directory, 'token.txt'), secret + '\n', { mode: 0o600 });
  const configPath = join(directory, 'client.json');
  const calls = [];
  let mode = 'ok';
  let guestNode = 'pve-a';
  const fixture = createServer({ key: tls.key, cert: tls.cert }, (req, res) => {
    calls.push([req.method, req.url, req.headers.authorization]);
    switch (mode) {
      case 'redirect': res.writeHead(302, { Location: '/external-route' }).end(); return;
      case 'timeout': return;
      case 'malformed': res.writeHead(200).end('{"different": []}'); return;
      default: break;
    }
    if (req.headers.authorization !== validHeader) {
      res.writeHead(401).end();
      return;
    }
    const nodeB = { ...validNode, id: 'node/pve-b', node: 'pve-b' };
    const data = req.url.endsWith('?type=node') ? [validNode, nodeB] : [{ ...sampleGuest, node: guestNode }];
    res.writeHead(200, { 'Content-Type': 'application/json' }).end(JSON.stringify({ data }));
  });
  await new Promise(accept => fixture.listen(0, '127.0.0.1', accept));
  t.after(() => new Promise(accept => { fixture.close(accept); fixture.closeAllConnections(); }));
  const configuration = {
    endpoint: 'https://127.0.0.1:' + fixture.address().port,
    tokenId: 'reader@pve!in0000', tokenSecretFile: 'token.txt', caFile: 'pve-ca.pem',
  };
  const save = config => writeFile(configPath, JSON.stringify(config));
  await save(configuration);
  const monitoring = await startProxmoxMonitoring({ configPath, timeoutMs: 250 });
  t.after(() => monitoring.close());
  await monitoring.refresh();
  const initial = monitoring.snapshot();
  assert.equal(initial.source, 'proxmox');
  assert.equal(initial.status, 'ok');
  assert.equal(initial.guests[0].cpuPercent, 30.2);
  assert.equal(initial.guests[0].netInBytes, null);
  assert.deepEqual(initial.nodes.map(node => node.name), ['pve-a', 'pve-b']);
  assert.deepEqual(calls.map(([method, path]) => [method, path]).sort(), [
    ['GET', '/api2/json/cluster/resources?type=node'], ['GET', '/api2/json/cluster/resources?type=vm'],
  ]);
  assert.ok(calls.every(([, , auth]) => auth === validHeader));

  guestNode = 'pve-b';
  await monitoring.refresh();
  assert.equal(monitoring.snapshot().guests[0].id, initial.guests[0].id);
  assert.equal(monitoring.snapshot().guests[0].node, 'pve-b');
  const beforeErrors = monitoring.snapshot();
  for (const [scenario, code] of [['redirect', 'upstream'], ['malformed', 'response'], ['timeout', 'timeout']]) {
    mode = scenario;
    await monitoring.refresh();
    const snapshot = monitoring.snapshot();
    assert.equal(snapshot.error.code, code);
    assert.equal(snapshot.stale, true);
    assert.equal(snapshot.collectedAt, beforeErrors.collectedAt);
    assert.deepEqual(snapshot.guests, beforeErrors.guests);
  }
  assert.ok(!calls.some(([, url]) => url === '/external-route'));
  mode = 'ok';
  await monitoring.refresh();
  assert.equal(monitoring.snapshot().stale, false);
  assert.equal(monitoring.snapshot().error, null);

  await save({ ...configuration, tokenId: 'other@pve!missing' });
  const denied = await startProxmoxMonitoring({ configPath });
  t.after(() => denied.close());
  await denied.refresh();
  assert.equal(denied.snapshot().error.code, 'auth');
  assert.deepEqual(denied.snapshot().guests, []);
  assert.ok(!JSON.stringify(denied.snapshot()).includes(secret));

  const callsBeforeTlsError = calls.length;
  const { caFile, ...systemTrustConfig } = configuration;
  await save(systemTrustConfig);
  const untrusted = await startProxmoxMonitoring({ configPath });
  t.after(() => untrusted.close());
  await untrusted.refresh();
  assert.equal(untrusted.snapshot().error.code, 'tls');
  assert.equal(calls.length, callsBeforeTlsError);
  assert.equal(untrusted.snapshot().source, 'proxmox');

  await save({ ...configuration, endpoint: configuration.endpoint.replace('https:', 'http:') });
  const invalid = await startProxmoxMonitoring({ configPath });
  t.after(() => invalid.close());
  assert.equal(invalid.snapshot().error.code, 'config');
  assert.equal(invalid.snapshot().source, 'proxmox');
  assert.deepEqual(invalid.snapshot().nodes, []);
});
