import assert from 'node:assert/strict';
import { once } from 'node:events';
import { createServer } from 'node:https';
import { test } from 'node:test';
import { getLabTls } from '../lab-tls.mjs';
import { startSimHttpsAdapters } from '../sim-https-adapters.mjs';

const rest = 'rest-https';
const virtual = 'virtualization-api';
const probe = 'probe-https';
const protocols = [rest, virtual, probe];

const first = { id: 'SRV-01', state: 'normal', cpu: 0, memory: 61, disk: 45, rxMbps: 18.23, txMbps: 9.18 };
const second = { id: 'SRV-02', state: 'critical', cpu: 97, memory: 70, disk: 58, rxMbps: 0, txMbps: 4.1 };

function profileFor(bindings, protocol, overrides = {}) {
  return {
    protocol, host: '127.0.0.1', timeoutMs: 2000,
    ...bindings[protocol], ...overrides,
  };
}

test('SIMUL HTTPS collector reads only source-specific metrics through three verified endpoints', { timeout: 10000 }, async t => {
  let assets = [first, second];
  const lab = await startSimHttpsAdapters({ port: 0, getAssets: () => assets });
  t.after(() => lab.close());
  const collect = (protocol, id, overrides) => lab.adapters[protocol].collect(profileFor(lab.bindings, protocol, overrides), id);

  const [telemetry, inventory, standby, offline] = await Promise.all([
    collect(rest, first.id), collect(virtual, second.id), collect(probe, first.id), collect(probe, second.id),
  ]);
  for (const metric of ['state', 'cpu', 'memory', 'disk', 'rxMbps', 'txMbps']) {
    assert.equal(telemetry[metric], first[metric], metric);
  }
  assert.ok(Number.isFinite(Date.parse(telemetry.collectedAt)));
  assert.equal(telemetry.virtualization, undefined);
  assert.deepEqual(inventory.virtualization, {
    hostId: second.id, platform: 'SIMUL', guestCount: 3, runningGuests: 0, stoppedGuests: 3,
  });
  assert.equal(inventory.state, 'critical');
  assert.equal(inventory.cpu, undefined);
  assert.equal(standby.state, 'normal');
  assert.equal(standby.quality.available, true);
  assert.equal(standby.quality.httpStatus, 204);
  assert.ok(Number.isFinite(standby.quality.elapsedMs) && standby.quality.elapsedMs >= 0);
  assert.equal(offline.state, 'critical');
  assert.equal(offline.quality.available, false);
  assert.equal(offline.quality.httpStatus, 503);
  assert.equal(standby.quality.throughputMbps, undefined);
  assert.equal(standby.rxMbps, undefined);

  assets = [{ id: first.id, state: 'unknown', simHttpsDelayMs: 80 }, second];
  const missing = await collect(rest, first.id);
  assert.equal(missing.state, 'unknown');
  assert.equal(missing.cpu, null);
  const missingGuest = await collect(virtual, first.id);
  assert.equal(missingGuest.virtualization, undefined);
  const timed = await collect(probe, first.id);
  assert.equal(timed.quality.available, true);
  assert.ok(timed.quality.elapsedMs >= 70, 'a real delayed HTTPS response is reflected in probe elapsed time');
});

test('SIMUL HTTPS authentication, timeout and malformed responses are distinguishable', { timeout: 10000 }, async t => {
  let assets = [first];
  const lab = await startSimHttpsAdapters({ port: 0, getAssets: () => assets });
  t.after(() => lab.close());
  const collect = (protocol, overrides, id = first.id) => lab.adapters[protocol]
    .collect(profileFor(lab.bindings, protocol, overrides), id);

  await Promise.all(protocols.map(protocol => assert.rejects(
    collect(protocol, { credentialRef: 'sim/unknown' }), { code: 'auth-reference' },
  )));
  await assert.rejects(collect(rest, undefined, 'SRV-99'), { code: 'unknown-server' });
  await assert.rejects(collect(rest, { host: 'outside.test.invalid' }), { code: 'profile-endpoint' });
  await assert.rejects(collect(probe, { path: lab.bindings[rest].path }), { code: 'profile-endpoint' });
  await assert.rejects(collect(virtual, { timeoutMs: 12 }), { code: 'invalid-timeout' });
  await assert.rejects(
    lab.adapters[rest].collect(profileFor(lab.bindings, rest), first.id, AbortSignal.abort()), { code: 'aborted' },
  );

  assets = [{
    ...first, cpu: 101, simProbeAvailable: 'unexpected',
    simVirtualizationGuests: [{ id: 'LAB-VM-1-1', state: 'running' }, { id: 'LAB-VM-1-1', state: 'stopped' }],
  }];
  await assert.rejects(collect(rest), { code: 'invalid-response' });
  await assert.rejects(collect(virtual), { code: 'invalid-response' });
  await assert.rejects(collect(probe), { code: 'upstream-status' });

  assets = [{ ...first, simHttpsDelayMs: 230 }];
  await Promise.all(protocols.map(protocol => assert.rejects(
    collect(protocol, { timeoutMs: 100 }), { code: 'timeout' },
  )));
});

test('SIMUL HTTPS collector does not send requests to a TLS endpoint with a different CA', { timeout: 10000 }, async t => {
  const lab = await startSimHttpsAdapters({ port: 0, getAssets: () => [first] });
  t.after(() => lab.close());
  await lab.close();

  const { cert, key } = await getLabTls('sim-untrusted-test');
  let requests = 0;
  const endpoint = createServer({ cert, key }, (req, res) => {
    requests += 1;
    req.resume();
    res.writeHead(204).end();
  });
  endpoint.listen(lab.bindings[rest].port, '127.0.0.1');
  await once(endpoint, 'listening');
  t.after(() => new Promise(resolve => endpoint.close(resolve)));
  for (const protocol of protocols) {
    await assert.rejects(lab.adapters[protocol].collect(profileFor(lab.bindings, protocol), first.id), { code: 'tls-error' });
  }
  assert.equal(requests, 0);
});
