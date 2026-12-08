import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createSocket } from 'node:dgram';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';

const profilesPath = '/api/admin/profiles';
const host = '127.0.0.1';
const appDirectory = fileURLToPath(new URL('../', import.meta.url));
const targets = [
  ['SRV-01', 'redfish'],
  ['SRV-02', 'snmp-v3'],
  ['SRV-03', 'agent-https'],
];

async function availableWebPort() {
  const server = createServer();
  server.listen(0, host);
  await once(server, 'listening');
  const { port } = server.address();
  await new Promise((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
  return port;
}

async function availableSnmpPort() {
  const socket = createSocket('udp4');
  socket.bind(0, host);
  await once(socket, 'listening');
  const { port } = socket.address();
  await new Promise(resolve => socket.close(resolve));
  return port;
}

function startService(environment) {
  const child = spawn(process.execPath, ['server.mjs'], {
    cwd: appDirectory,
    env: { ...process.env, ...environment },
    stdio: ['ignore', 'pipe', 'pipe'],
  });
  let output = '';
  for (const stream of [child.stdout, child.stderr]) {
    stream.setEncoding('utf8');
    stream.on('data', chunk => { output = (output + chunk).slice(-8000); });
  }
  let ended = false;
  const exit = new Promise(resolve => {
    function finish() {
      ended = true;
      resolve();
    }
    child.once('error', error => {
      output += '\n' + error.message;
      finish();
    });
    child.once('exit', finish);
  });

  return {
    async ready() {
      const deadline = Date.now() + 12000;
      do {
        try {
          const response = await fetch(`http://${host}:${environment.PORT}${profilesPath}`, {
            signal: AbortSignal.timeout(1200),
          });
          if (response.ok && (await response.json()).profiles?.length === 5) return;
        } catch {
          // The application starts its protocol services before opening HTTP.
        }
        await delay(100);
      } while (!ended && Date.now() < deadline);
      assert.fail(`IN-NetDeck service never became ready.\n${output}`);
    },
    async stop() {
      if (ended) return;
      child.kill('SIGTERM');
      const force = setTimeout(() => child.kill('SIGKILL'), 3000);
      force.unref();
      try {
        await exit;
      } finally {
        clearTimeout(force);
      }
    },
  };
}

function makeClient(port) {
  const base = `http://${host}:${port}`;
  async function response(path, { method = 'GET', body, status = 200, headers = {} } = {}) {
    const options = { method, signal: AbortSignal.timeout(8000), headers };
    if (body !== undefined) {
      options.headers = { 'Content-Type': 'application/json', ...headers };
      options.body = typeof body === 'string' ? body : JSON.stringify(body);
    }
    const result = await fetch(base + path, options);
    assert.match(result.headers.get('content-type') ?? '', /^application\/json\b/);
    const data = await result.json();
    assert.equal(result.status, status, `${method} ${path} returned ${JSON.stringify(data)}`);
    return { data, headers: result.headers };
  }
  const json = async (...args) => (await response(...args)).data;
  const profile = async id => {
    const { profiles } = await json(profilesPath);
    const item = profiles.find(candidate => candidate.serverId === id);
    assert.ok(item, `Missing connection profile for ${id}`);
    return item;
  };
  return { response, json, profile };
}

function expectResult(result, status, code) {
  assert.equal(result?.status, status, JSON.stringify(result));
  assert.equal(result.code, code);
  assert.ok(result.message.trim());
  assert.ok(Number.isFinite(Date.parse(result.at)));
  assert.ok(Number.isFinite(result.durationMs) && result.durationMs >= 0);
}

test('saved admin profiles test and collect through real lab protocols', { timeout: 70000 }, async t => {
  const dataDirectory = await mkdtemp(join(tmpdir(), 'smartship-admin-test-'));
  let service;
  t.after(async () => {
    await service?.stop();
    await rm(dataDirectory, { recursive: true, force: true });
  });

  const [webPort, snmpPort] = await Promise.all([availableWebPort(), availableSnmpPort()]);
  const environment = {
    NMS_DATA_DIR: dataDirectory,
    PORT: String(webPort),
    EMULATOR_PORT: '0',
    REDFISH_PORT: '0',
    SNMP_PORT: String(snmpPort),
    HOST_AGENT_PORT: '0',
  };
  const { json, profile, response } = makeClient(webPort);
  service = startService(environment);
  await service.ready();

  assert.deepEqual(await json('/healthz'), { ready: true, collector: 'success', storage: true });
  const operations = await json('/api/operations');
  assert.equal(operations.collector.profiles.length, 5);
  assert.equal(operations.provisioning.stats.UNKNOWN, 0);
  const initialDashboard = await response('/api/dashboard');
  const etag = initialDashboard.headers.get('etag');
  assert.match(etag, /^"[0-9a-f]{64}"$/);
  const conditional = await fetch(`http://${host}:${webPort}/api/dashboard`, { headers: { 'If-None-Match': etag } });
  assert.equal(conditional.status, 304);
  assert.equal(await conditional.text(), '');
  assert.equal((await json('/api/provisioning/resources')).assets.length, 22);
  await json('/api/provisioning/jobs', {
    method: 'POST', body: {}, status: 403,
    headers: { Origin: 'https://unrelated.example', 'Sec-Fetch-Site': 'cross-site' },
  });

  const { protocols, profiles } = await json(profilesPath);
  assert.deepEqual(profiles.map(item => item.serverId), ['SRV-01', 'SRV-02', 'SRV-03', 'SRV-04', 'SRV-05']);
  const protocolMap = new Map(protocols.map(item => [item.id, item]));
  for (const [, id] of targets) assert.equal(protocolMap.get(id)?.labActive, true);

  async function save(id, protocol, overrides = {}) {
    const chosen = protocolMap.get(protocol);
    const { revision } = await profile(id);
    const { profile: saved } = await json(`${profilesPath}/${id}`, {
      method: 'PUT',
      body: {
        revision,
        protocol,
        host: chosen.defaultHost,
        port: chosen.defaultPort,
        path: chosen.defaultPath,
        credentialRef: chosen.defaultCredentialRef,
        intervalSeconds: 5,
        timeoutMs: 2500,
        enabled: true,
        ...overrides,
      },
    });
    assert.equal(saved.revision, revision + 1);
    assert.equal(saved.test, null);
    assert.equal(saved.collection, null);
    return saved;
  }

  async function runTest(saved, status, code) {
    const result = await json(`${profilesPath}/${saved.serverId}/test`, {
      method: 'POST',
      body: { revision: saved.revision },
    });
    expectResult(result.test, status, code);
    assert.deepEqual(result.profile.test, result.test);
    assert.equal(result.profile.revision, saved.revision);
    return result.test;
  }

  async function expectCollection(saved, status, code) {
    const deadline = Date.now() + 15000;
    do {
      const latest = await profile(saved.serverId);
      assert.equal(latest.revision, saved.revision);
      if (latest.collection) {
        expectResult(latest.collection, status, code);
        const { snapshot } = await json('/api/dashboard');
        const asset = snapshot.assets.find(item => item.id === saved.serverId);
        assert.ok(asset, `Dashboard missing ${saved.serverId}`);
        return asset;
      }
      await delay(250);
    } while (Date.now() < deadline);
    assert.fail(`No automatic collection for ${saved.serverId} at revision ${saved.revision}`);
  }

  async function verifyDashboard(saved) {
    const asset = await expectCollection(saved, 'success', 'ok');
    assert.equal(asset.managementSource, saved.protocol);
    assert.ok(Number.isFinite(Date.parse(asset.collectedAt)));
    if (saved.protocol === 'redfish') {
      assert.ok(asset.hardware.processorCount > 0);
      assert.equal(asset.cpu, null, 'Redfish BMC data must not imply OS CPU utilization');
    } else {
      assert.ok(Number.isFinite(asset.cpu) && asset.cpu >= 0 && asset.cpu <= 100);
    }
  }

  const original = await Promise.all(targets.map(async ([id, protocol]) => {
    const saved = await save(id, protocol);
    await runTest(saved, 'success', 'ok');
    await verifyDashboard(saved);
    return saved;
  }));

  const failed = await Promise.all(targets.map(async ([id, protocol], index) => {
    const saved = await save(id, protocol, { credentialRef: 'lab/wrong-reference' });
    await runTest(saved, 'error', 'auth-reference');
    await json(`${profilesPath}/${id}/test`, {
      method: 'POST',
      body: { revision: original[index].revision },
      status: 409,
    });
    const asset = await expectCollection(saved, 'error', 'auth-reference');
    assert.equal(asset.managementSource, 'auth-reference');
    assert.equal(asset.cpu, null);
    assert.equal(asset.collectedAt, null);
    return saved;
  }));

  const recovered = await Promise.all(targets.map(async ([id, protocol]) => {
    const saved = await save(id, protocol);
    return { saved, result: await runTest(saved, 'success', 'ok') };
  }));
  await Promise.all(recovered.map(({ saved }) => verifyDashboard(saved)));

  const id = 'SRV-01';
  const path = `${profilesPath}/${id}`;
  const currentRevision = recovered[0].saved.revision;
  await json(`${path}/test`, {
    method: 'POST', body: { revision: currentRevision }, status: 403,
    headers: { Origin: 'https://other.example', 'Sec-Fetch-Site': 'cross-site' },
  });
  await json(path, { method: 'PUT', body: '{', status: 400 });
  const { serverId, rack, updatedAt, status, collection, test: previousTest, ...config } = failed[0];
  await json(path, { method: 'PUT', body: config, status: 409 });
  assert.equal((await profile(id)).revision, currentRevision);

  const nonLabEndpoint = await save(id, 'redfish', { host: '192.0.2.10' });
  await runTest(nonLabEndpoint, 'error', 'profile-endpoint');
  const restored = await save(id, 'redfish');
  const restoredResult = await runTest(restored, 'success', 'ok');
  await verifyDashboard(restored);
  recovered[0] = { saved: restored, result: restoredResult };

  const exported = await response(profilesPath + '/export');
  assert.match(exported.headers.get('content-disposition') ?? '', /attachment; filename="smartship-connection-profiles\.json"/);
  assert.equal(exported.data.schemaVersion, 1);
  assert.equal(exported.data.dataset, 'lab');
  assert.equal(exported.data.profiles.length, 5);
  assert.ok(exported.data.profiles.every(item => !Object.hasOwn(item, 'test') && !Object.hasOwn(item, 'collection')));
  for (const { saved } of recovered) {
    const item = exported.data.profiles.find(candidate => candidate.serverId === saved.serverId);
    assert.equal(item.revision, saved.revision);
    assert.equal(item.protocol, saved.protocol);
    assert.equal(item.credentialRef, protocolMap.get(saved.protocol).defaultCredentialRef);
  }

  await service.stop();
  service = startService({
    ...environment,
    EMULATOR_PORT: String(protocolMap.get('emulator-http').defaultPort),
    REDFISH_PORT: String(protocolMap.get('redfish').defaultPort),
    HOST_AGENT_PORT: String(protocolMap.get('agent-https').defaultPort),
  });
  await service.ready();
  for (const { saved, result } of recovered) {
    const reopened = await profile(saved.serverId);
    assert.equal(reopened.revision, saved.revision);
    assert.equal(reopened.protocol, saved.protocol);
    assert.equal(reopened.port, saved.port);
    assert.equal(reopened.credentialRef, saved.credentialRef);
    assert.deepEqual(reopened.test, result);
    await verifyDashboard(reopened);
  }
});
