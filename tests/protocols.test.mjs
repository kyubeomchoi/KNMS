import assert from 'node:assert/strict';
import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { createServer } from 'node:https';
import { test } from 'node:test';
import snmp from 'net-snmp';
import { startHostAgentLab } from '../host-agent-lab.mjs';
import { getLabTls } from '../lab-tls.mjs';
import { REDFISH_CREDENTIAL_REF, REDFISH_SYSTEMS_PATH, startRedfishLab } from '../redfish-lab.mjs';
import { startSnmpLab } from '../snmp-lab.mjs';

const loopback = '127.0.0.1';
const srv01 = { id: 'SRV-01', state: 'normal', cpu: 0, memory: 55, disk: 72, rxMbps: 27.012, txMbps: 14.654 };
const srv05 = { id: 'SRV-05', state: 'critical', cpu: 96, memory: 83, disk: 70, rxMbps: 42, txMbps: 24 };
const telemetryFields = ['state', 'cpu', 'memory', 'disk', 'rxMbps', 'txMbps'];

function expectTelemetry(sample, fixture) {
  for (const field of telemetryFields) assert.equal(sample[field], fixture[field], field);
  assert.ok(Number.isFinite(Date.parse(sample.collectedAt)), 'valid collection time');
}

async function startDifferentCaServer(t, port) {
  const { cert, key } = await getLabTls('untrusted-test');
  const received = [];
  const server = createServer({ cert, key }, (req, res) => {
    received.push(req.method);
    req.resume();
    res.writeHead(418).end();
  });
  server.listen(port, loopback);
  await once(server, 'listening');
  t.after(() => new Promise(resolve => server.close(resolve)));
  return received;
}

async function chooseUdpPort() {
  const socket = createSocket('udp4');
  socket.bind(0, loopback);
  try {
    await once(socket, 'listening');
    return socket.address().port;
  } finally {
    await new Promise(resolve => socket.close(resolve));
  }
}

async function trySnmpGet(session) {
  try {
    return await new Promise((resolve, reject) => {
      session.once('error', reject);
      session.get(['1.3.6.1.2.1.1.1.0'], (error, varbinds) => {
        if (error) reject(error);
        else resolve(varbinds);
      });
    });
  } finally {
    session.close();
  }
}

function isSnmpAuthenticationRejection(error) {
  return error.code === snmp.ResponseInvalidCode.EAuthFailure || error instanceof snmp.RequestTimedOutError;
}

test('SNMPv3 authenticates and decrypts independent server rows with real UDP requests', { timeout: 10000 }, async t => {
  let assets = [srv01, srv05];
  // net-snmp treats port 0 as its default port 161. Reserve a kernel-selected test port first.
  const lab = await startSnmpLab({ port: await chooseUdpPort(), getAssets: () => assets });
  t.after(() => lab.close());
  const profile = { protocol: 'snmp-v3', host: lab.host, port: lab.port, path: '', credentialRef: lab.credentialRef, timeoutMs: 2000 };
  const collect = server => lab.collect(profile, server);
  const [first, fifth] = await Promise.all([collect(srv01.id), collect(srv05.id)]);
  expectTelemetry(first, srv01);
  expectTelemetry(fifth, srv05);
  assert.equal(first.managementSource, 'snmp-v3');

  assets = [{ ...srv01, state: 'unknown' }, { ...srv05, cpu: 48 }];
  const missing = await collect(srv01.id);
  assert.equal(missing.state, 'unknown');
  for (const field of telemetryFields.slice(1)) assert.equal(missing[field], null);
  assert.equal((await collect(srv05.id)).cpu, 48);

  await assert.rejects(lab.collect({ ...profile, host: 'outside.test.invalid' }, srv05.id), { code: 'config' });
  await assert.rejects(lab.collect({ ...profile, credentialRef: 'missing' }, srv05.id), { code: 'auth' });

  const sessionOptions = { port: lab.port, retries: 0, timeout: 500 };
  const username = 'smartship-lab-reader';
  await Promise.all([
    assert.rejects(trySnmpGet(snmp.createV3Session(loopback, {
      name: username, level: snmp.SecurityLevel.authPriv,
      authProtocol: snmp.AuthProtocols.sha256, authKey: 'invalid-test-auth-key',
      privProtocol: snmp.PrivProtocols.aes, privKey: 'invalid-test-privacy-key',
    }, sessionOptions)), isSnmpAuthenticationRejection),
    assert.rejects(trySnmpGet(snmp.createV3Session(loopback, {
      name: username, level: snmp.SecurityLevel.noAuthNoPriv,
    }, sessionOptions)), isSnmpAuthenticationRejection),
    assert.rejects(trySnmpGet(snmp.createSession(loopback, 'public', {
      ...sessionOptions, version: snmp.Version2c,
    })), snmp.RequestTimedOutError),
  ]);

  await lab.close();
  await assert.rejects(lab.collect({ ...profile, timeoutMs: 100 }, srv05.id), { code: 'timeout' });
});

test('Redfish collection validates TLS, reads ComputerSystem hardware health and rejects bad credentials', { timeout: 10000 }, async t => {
  let assets = [srv01, srv05];
  let suspended;
  const lab = await startRedfishLab({ port: 0, getAssets: () => suspended?.promise ?? assets });
  t.after(() => lab.close());
  const profile = {
    protocol: 'redfish', host: loopback, port: lab.port, path: REDFISH_SYSTEMS_PATH,
    credentialRef: REDFISH_CREDENTIAL_REF, timeoutMs: 2000,
  };
  const first = await lab.collect(profile, srv01.id);
  const fifth = await lab.collect({ ...profile, path: REDFISH_SYSTEMS_PATH + '/' + srv05.id }, srv05.id);
  assert.equal(first.state, 'normal');
  assert.equal(first.hardware.health, 'OK');
  assert.equal(first.hardware.powerState, 'On');
  assert.ok(first.hardware.memoryGiB > 0);
  assert.ok(first.hardware.processorCount > 0);
  assert.equal(fifth.state, 'critical');
  assert.equal(fifth.hardware.health, 'Critical');
  assert.equal(first.cpu, undefined);
  await assert.rejects(lab.collect({ ...profile, credentialRef: 'missing' }, srv01.id), { code: 'auth-error', status: 401 });
  await assert.rejects(lab.collect(profile, 'SRV-99'), { code: 'not-found', status: 404 });
  await assert.rejects(lab.collect({ ...profile, path: profile.path + '/' + srv05.id }, srv01.id), { code: 'invalid-config' });

  assets = [{ ...srv01, state: 'unknown' }];
  const unobserved = await lab.collect(profile, srv01.id);
  assert.equal(unobserved.state, 'unknown');
  assert.equal(unobserved.hardware.health, null);
  suspended = Promise.withResolvers();
  try {
    await assert.rejects(lab.collect({ ...profile, timeoutMs: 100 }, srv01.id), { code: 'timeout' });
  } finally {
    suspended.resolve(assets);
  }
  await lab.close();
  const received = await startDifferentCaServer(t, lab.port);
  await assert.rejects(lab.collect(profile, srv01.id), { code: 'tls-error' });
  assert.deepEqual(received, [], 'untrusted endpoint received no HTTP request');
});

test('Host Agent push acknowledges unique synthetic samples over HTTPS and rejects invalid profiles', { timeout: 10000 }, async t => {
  let assets = [srv01, srv05];
  const lab = await startHostAgentLab({ port: 0, getAssets: () => assets });
  let closed = false;
  t.after(() => closed ? undefined : lab.close());
  const profile = {
    protocol: 'agent-https', host: loopback, port: lab.port, path: '/v1/telemetry',
    credentialRef: 'lab-host-agent-token', timeoutMs: 2000,
  };
  const samples = await Promise.all([srv01, srv05, srv01].map(asset => lab.collect(profile, asset.id)));
  for (const [i, expected] of [srv01, srv05, srv01].entries()) {
    const sample = samples[i];
    expectTelemetry(sample, expected);
    assert.equal(sample.serverId, expected.id);
    assert.equal(sample.direction, 'push');
    assert.equal(sample.transport, 'HTTPS');
    assert.equal(sample.authentication, 'bearer');
    assert.equal(sample.observedAt, sample.collectedAt);
    assert.ok(Number.isFinite(Date.parse(sample.acceptedAt)));
  }
  assert.ok(samples.every(sample => typeof sample.sampleId === 'string' && sample.sampleId.length > 0));
  assert.equal(new Set(samples.map(sample => sample.sampleId)).size, samples.length);
  await assert.rejects(lab.collect({ ...profile, host: 'outside.test.invalid' }, srv01.id), { code: 'profile-endpoint' });
  await assert.rejects(lab.collect({ ...profile, credentialRef: 'missing' }, srv01.id), { code: 'auth-reference' });
  await assert.rejects(lab.collect(profile, 'SRV-99'), { code: 'unknown-server' });
  await assert.rejects(lab.collect(profile, srv01.id, AbortSignal.abort()), { code: 'aborted' });
  assets = [{ ...srv01, cpu: 101 }];
  await assert.rejects(lab.collect(profile, srv01.id), { code: 'invalid-sample' });
  assets = [srv01];
  await lab.close();
  closed = true;
  const received = await startDifferentCaServer(t, lab.port);
  await assert.rejects(lab.collect(profile, srv01.id), { code: 'transport-error' });
  assert.deepEqual(received, [], 'untrusted endpoint received no HTTP request');
});
