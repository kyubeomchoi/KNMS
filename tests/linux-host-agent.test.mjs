import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readFile, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { createLinuxSampler } from '../host-agent-linux.mjs';
import { startHostAgentReceiver } from '../host-agent-receiver.mjs';
import { getLabTls } from '../lab-tls.mjs';
import { createHostAgent, loadHostAgentConfig, openHostQueue, sendHostSample } from '../scripts/host-agent.mjs';

test('Linux host sampler, persistent queue, exact authenticated TLS sender and deduplicating receipt', { skip: process.platform !== 'linux' }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'in-netdeck-agent-test-'));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const tls = await getLabTls('linux-agent-test');
  const secret = randomUUID().replaceAll('-', '') + '1234';
  const db = new DatabaseSync(join(directory, 'receiver.sqlite'));
  t.after(() => db.close());
  await Promise.all([
    writeFile(join(directory, 'ca.pem'), tls.ca),
    writeFile(join(directory, 'cert.pem'), tls.cert),
    writeFile(join(directory, 'key.pem'), tls.key, { mode: 0o600 }),
    writeFile(join(directory, 'token'), secret + '\n', { mode: 0o600 }),
  ]);
  const receiverFile = join(directory, 'receive.json');
  const receiveData = { host: '127.0.0.1', port: 0, certFile: 'cert.pem', keyFile: 'key.pem',
    agents: [{ serverId: 'SRV-01', tokenFile: 'token' }], staleAfterSeconds: 5 };
  await writeFile(receiverFile, JSON.stringify(receiveData));
  let receiver = await startHostAgentReceiver({ configPath: receiverFile, database: db });
  t.after(async () => { if (receiver) await receiver.close(); });
  assert.equal(receiver.status().hosts[0].status, 'waiting');
  const comm = (await readFile('/proc/self/comm', 'utf8')).trim();
  const sendPath = join(directory, 'send.json');
  const sendData = {
    serverId: 'SRV-01', endpoint: `https://127.0.0.1:${receiver.port}/v1/host-telemetry`,
    tokenFile: 'token', caFile: 'ca.pem', interfaceNames: ['lo'], mounts: [{ path: '/', label: 'root' }],
    processNames: [comm], queueFile: 'spool.json', queueLimit: 2, intervalSeconds: 5, timeoutMs: 1000,
  };
  await writeFile(sendPath, JSON.stringify(sendData));
  const config = await loadHostAgentConfig(sendPath);
  const sampler = createLinuxSampler(config);
  const startup = await sampler();
  assert.equal(startup.cpu, null);
  assert.equal(startup.rxMbps, null);
  assert.equal(startup.txMbps, null);
  assert.equal(startup.mounts[0].label, 'root');
  assert.ok(startup.mounts[0].capacityBytes > 0);
  assert.ok(startup.memory >= 0 && startup.memory <= 100);
  assert.ok(startup.processes.inspected > 0);
  assert.equal(startup.processes.matched[0].name, comm);
  assert.ok(startup.processes.matched[0].count > 0);
  await delay(80);
  const sample = await sampler();
  assert.ok(Number.isFinite(sample.cpu));
  assert.ok(Number.isFinite(sample.rxMbps));
  assert.ok(Number.isFinite(sample.txMbps));
  const receipt = await sendHostSample(config, sample);
  assert.deepEqual(await sendHostSample(config, sample), receipt);
  assert.equal(receiver.status().hosts[0].cpu, sample.cpu);
  assert.equal(receiver.status().hosts[0].status, 'fresh');
  assert.equal(receiver.status().hosts[0].receivedAt, receipt.receivedAt);
  assert.equal(receiver.status().hosts[0].observedAt, sample.observedAt);
  assert.equal(db.prepare('SELECT COUNT(*) AS count FROM linux_agent_receipts').get().count, 1);
  await assert.rejects(sendHostSample(config, { ...sample, disk: null }), { code: 'sample-rejected' });
  await assert.rejects(sendHostSample({ ...config, ca: undefined }, sample), { code: 'send-tls' });
  await assert.rejects(sendHostSample({ ...config, token: 'a'.repeat(32) }, sample), { code: 'agent-credential' });
  await assert.rejects(sendHostSample(config, { ...sample, serverId: 'SRV-02', sampleId: randomUUID() }), { code: 'sample-rejected' });
  const older = { ...sample, observedAt: new Date(Date.now() - 10000).toISOString(), sampleId: randomUUID() };
  await sendHostSample(config, older);
  assert.equal(receiver.status().hosts[0].observedAt, sample.observedAt);
  assert.ok(!JSON.stringify(receiver.status()).includes(secret));

  const queue = await openHostQueue(config);
  assert.equal(await queue.append(startup), 0);
  assert.equal(await queue.append(sample), 0);
  assert.equal(await queue.append(older), 1);
  assert.equal(queue.first().sampleId, sample.sampleId);
  assert.equal((await stat(config.queueFile)).mode & 0o777, 0o600);
  const recovered = await openHostQueue(config);
  assert.equal(recovered.size(), 2);
  assert.equal(recovered.first().sampleId, sample.sampleId);
  const port = receiver.port;
  await receiver.close();
  receiver = undefined;
  const events = [];
  const agent = createHostAgent(config, recovered, { onEvent: event => events.push(event) });
  await agent.tick();
  assert.ok(events.some(event => event.code === 'send-connection'));
  assert.equal(recovered.size(), 2);
  const queuedSampleId = recovered.first().sampleId;
  await writeFile(receiverFile, JSON.stringify({ ...receiveData, port }));
  receiver = await startHostAgentReceiver({ configPath: receiverFile, database: db });
  assert.deepEqual(await sendHostSample(config, sample), receipt);
  assert.equal(recovered.first().sampleId, queuedSampleId);
  await delay(1100);
  await agent.tick();
  assert.equal(recovered.size(), 0);
  assert.ok(events.some(event => event.code === 'delivered'));
  assert.deepEqual(JSON.parse(await readFile(config.queueFile)), []);
  assert.ok(!JSON.stringify(events).includes(secret));
  await writeFile(sendPath, JSON.stringify({ ...sendData, endpoint: sendData.endpoint.replace('https:', 'http:') }));
  await assert.rejects(loadHostAgentConfig(sendPath), { code: 'host-agent-config' });
});
