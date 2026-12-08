import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { mkdtemp, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';
import { startProvisioningCore } from '../provisioning-core.mjs';
import { isSameOrigin, RequestError, sendJson } from '../provisioning-http.mjs';
import { createProvisioningJobs } from '../provisioning-jobs.mjs';

const jobsPath = '/api/provisioning/jobs';

const fixtureIds = index => ({
  device: 'LAB-DEV-0' + index, sim: 'LAB-SIM-0' + index,
  number: 'LAB-NUM-0' + index, ip: 'LAB-IP-0' + index,
});

function seedResources(database) {
  database.exec(`
    CREATE TABLE provisioning_assets (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL, value TEXT NOT NULL,
      status TEXT NOT NULL, site TEXT, dnn TEXT, UNIQUE(kind, value)
    );
  `);
  const insert = database.prepare("INSERT INTO provisioning_assets VALUES (?, ?, ?, 'available', 'LAB-A', ?)");
  for (let index = 1; index <= 4; index++) {
    for (const [kind, id] of Object.entries(fixtureIds(index))) {
      insert.run(id, kind, id, kind === 'number' || kind === 'ip' ? 'lab.default' : null);
    }
  }
}

async function startApp(filename) {
  const database = new DatabaseSync(filename);
  const emulatorDb = new DatabaseSync(filename);
  const core = await startProvisioningCore({ database: emulatorDb });
  const jobs = createProvisioningJobs(database, core);
  const server = createServer(async (req, res) => {
    try {
      if (req.method === 'POST' && !isSameOrigin(req)) throw new RequestError(403, 'Cross-origin test request');
      if (!(await jobs.handle(req, res, req.url.split('?')[0]))) sendJson(res, 404, {});
    } catch (error) {
      req.resume();
      sendJson(res, error instanceof RequestError ? error.status : 500, { error: error.message });
    }
  });
  server.listen(0, '127.0.0.1');
  await once(server, 'listening');
  let closing;
  return {
    database,
    request: async (path, body, headers) => {
      const endpoint = 'http://127.0.0.1:' + server.address().port + path;
      const response = await fetch(endpoint, body === undefined ? {} : {
        method: 'POST', headers: { 'Content-Type': 'application/json', ...headers }, body: JSON.stringify(body),
      });
      return { status: response.status, body: await response.json() };
    },
    close() {
      return closing ??= (async () => {
        await new Promise(resolve => server.close(resolve));
        await jobs.close();
        await core.close();
        database.close();
        emulatorDb.close();
      })();
    },
  };
}

function expectHttp(response, status) {
  assert.equal(response.status, status, JSON.stringify(response.body));
  return response.body;
}

function activate(index, options = {}) {
  const { number, ...assetIds } = fixtureIds(index);
  return { operation: 'ACTIVATE', subject: 'LAB-USER-0' + index, assetIds, ...options };
}

function review(app, id, decision = 'approve') {
  return app.request(jobsPath + '/' + id + '/review', { decision });
}

async function waitForStatus(app, id, status) {
  for (let i = 0; i < 100; i++) {
    const { job } = expectHttp(await app.request(jobsPath + '/' + id), 200);
    if (job.status === status) return job;
    if (['REJECTED', 'SUCCEEDED', 'FAILED', 'UNKNOWN'].includes(job.status)) {
      assert.fail('Unexpected terminal status ' + job.status + ': ' + JSON.stringify(job.events));
    }
    await delay(25);
  }
  assert.fail('Provisioning job did not reach ' + status);
}

test('concurrent requests reserve unique resources, and only approved execution applies Core changes', { timeout: 10000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'smartship-provisioning-'));
  const filename = join(directory, 'lab.sqlite');
  const fixtures = new DatabaseSync(filename);
  seedResources(fixtures);
  fixtures.close();
  let app = await startApp(filename);
  t.after(async () => {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  });

  const requestKey = randomUUID();
  const firstRequest = activate(1, { requestKey });
  const concurrent = await Promise.all([app.request(jobsPath, firstRequest), app.request(jobsPath, activate(2))]);
  const [first, second] = concurrent.map(response => expectHttp(response, 201).job);
  assert.notEqual(first.id, first.subscriptionId);
  assert.equal(first.externalId, null);
  assert.deepEqual([first.assetIds.number, second.assetIds.number].sort(), ['LAB-NUM-01', 'LAB-NUM-02']);
  assert.equal(expectHttp(await app.request(jobsPath, firstRequest), 200).job.id, first.id);
  expectHttp(await app.request(jobsPath, { ...firstRequest, subject: 'LAB-CHANGED' }), 409);
  const occupied = activate(3);
  occupied.assetIds.sim = first.assetIds.sim;
  expectHttp(await app.request(jobsPath, occupied), 409);
  assert.equal(app.database.prepare('SELECT asset_id FROM provisioning_reservations WHERE asset_id = ?').get(occupied.assetIds.device), undefined);

  expectHttp(await app.request(jobsPath + '/' + first.id + '/execute', {}), 409);
  const approved = expectHttp(await review(app, first.id), 200).job;
  assert.equal(approved.status, 'APPROVED');
  assert.equal(app.database.prepare('SELECT COUNT(*) AS count FROM lab_core_jobs').get().count, 0);
  expectHttp(await app.request(jobsPath + '/' + first.id + '/execute', {}, {
    Origin: 'https://outside.test.invalid', 'Sec-Fetch-Site': 'cross-site',
  }), 403);
  assert.equal(expectHttp(await review(app, second.id, 'reject'), 200).job.status, 'REJECTED');
  assert.equal(app.database.prepare('SELECT COUNT(*) AS count FROM provisioning_reservations WHERE job_id = ?').get(second.id).count, 0);

  assert.equal(expectHttp(await app.request(jobsPath + '/' + first.id + '/execute', {}), 202).job.status, 'QUEUED');
  const activated = await waitForStatus(app, first.id, 'SUCCEEDED');
  assert.match(activated.externalId, /^LAB-CORE-/);
  assert.deepEqual(activated.events.map(event => event.toStatus), ['SUBMITTED', 'APPROVED', 'QUEUED', 'SENT', 'SUCCEEDED']);
  assert.deepEqual(activated.events.map(event => event.actor), ['lab-operator', 'lab-reviewer', 'lab-operator', 'lab-worker', 'lab-worker']);
  const originalIp = activated.assetIds.ip;
  const change = { operation: 'CHANGE', subscriptionId: first.subscriptionId, assetIds: { ip: fixtureIds(3).ip } };

  const failure = expectHttp(await app.request(jobsPath, { ...change, scenario: 'failed' }), 201).job;
  expectHttp(await review(app, failure.id), 200);
  expectHttp(await app.request(jobsPath + '/' + failure.id + '/execute', {}), 202);
  await waitForStatus(app, failure.id, 'FAILED');
  assert.equal(expectHttp(await app.request(jobsPath), 200).subscriptions[0].assetIds.ip, originalIp);

  const replacement = expectHttp(await app.request(jobsPath, change), 201).job;
  expectHttp(await review(app, replacement.id), 200);
  expectHttp(await app.request(jobsPath + '/' + replacement.id + '/execute', {}), 202);
  const changed = await waitForStatus(app, replacement.id, 'SUCCEEDED');
  assert.equal(changed.externalId, activated.externalId);
  assert.equal(changed.before.assetIds.ip, originalIp);
  assert.equal(changed.assetIds.ip, fixtureIds(3).ip);
  assert.equal(app.database.prepare('SELECT asset_id FROM provisioning_reservations WHERE asset_id = ?').get(originalIp), undefined);

  const termination = expectHttp(await app.request(jobsPath, {
    operation: 'TERMINATE', subscriptionId: first.subscriptionId, scenario: 'lost-response',
  }), 201).job;
  expectHttp(await review(app, termination.id), 200);
  expectHttp(await app.request(jobsPath + '/' + termination.id + '/execute', {}), 202);
  await waitForStatus(app, termination.id, 'UNKNOWN');
  const uncertain = expectHttp(await app.request(jobsPath), 200);
  assert.equal(uncertain.stats.UNKNOWN, 1);
  assert.equal(uncertain.subscriptions[0].status, 'ACTIVE');
  assert.equal(uncertain.allocatedResources, 4);
  expectHttp(await app.request(jobsPath, activate(1)), 409);
  expectHttp(await app.request(jobsPath, change), 409);
  assert.equal(app.database.prepare('SELECT status FROM lab_core_subscriptions WHERE id = ?').get(first.subscriptionId).status, 'TERMINATED');

  await app.close();
  app = await startApp(filename);
  assert.equal(expectHttp(await app.request(jobsPath + '/' + termination.id), 200).job.status, 'UNKNOWN');
  const reconciled = expectHttp(await app.request(jobsPath + '/' + termination.id + '/reconcile', {}), 200).job;
  assert.equal(reconciled.status, 'SUCCEEDED');
  assert.equal(reconciled.events.at(-1).type, 'reconcile-confirmed');
  const completed = expectHttp(await app.request(jobsPath), 200);
  assert.equal(completed.subscriptions[0].status, 'TERMINATED');
  assert.equal(completed.allocatedResources, 0);
  expectHttp(await app.request(jobsPath, activate(1)), 201);
});

test('startup treats interrupted dispatch as uncertain and retains reservations without sending again', { timeout: 10000 }, async t => {
  const directory = await mkdtemp(join(tmpdir(), 'smartship-provisioning-restart-'));
  const filename = join(directory, 'lab.sqlite');
  const fixtures = new DatabaseSync(filename);
  seedResources(fixtures);
  fixtures.close();
  let app = await startApp(filename);
  t.after(async () => {
    await app.close();
    await rm(directory, { recursive: true, force: true });
  });
  const { job } = expectHttp(await app.request(jobsPath, activate(1)), 201);
  const approved = expectHttp(await review(app, job.id), 200).job;
  assert.equal(approved.status, 'APPROVED');
  app.database.prepare("UPDATE provisioning_jobs SET status = 'SENT' WHERE id = ?").run(job.id);
  await app.close();

  app = await startApp(filename);
  const recovered = expectHttp(await app.request(jobsPath + '/' + job.id), 200).job;
  assert.equal(recovered.status, 'UNKNOWN');
  assert.equal(recovered.events.at(-1).type, 'startup-recovery');
  const reconciled = expectHttp(await app.request(jobsPath + '/' + job.id + '/reconcile', {}), 200).job;
  assert.equal(reconciled.status, 'UNKNOWN');
  assert.equal(reconciled.events.at(-1).type, 'reconcile-unconfirmed');
  assert.equal(expectHttp(await app.request(jobsPath), 200).reservedResources, 4);
  assert.equal(app.database.prepare('SELECT COUNT(*) AS count FROM lab_core_jobs').get().count, 0);
  expectHttp(await app.request(jobsPath, activate(1)), 409);
});

test('the Core returns one persisted external ID even after a lost wire response', { timeout: 10000 }, async t => {
  const database = new DatabaseSync(':memory:');
  const core = await startProvisioningCore({ database });
  t.after(async () => {
    await core.close();
    database.close();
  });
  const command = {
    id: randomUUID(), subscriptionId: randomUUID(), operation: 'ACTIVATE',
    site: 'LAB-A', dnn: 'lab.default', subject: 'LAB-USER-01',
    assetIds: fixtureIds(1), scenario: 'lost-response',
  };
  await assert.rejects(core.send(command));
  const persisted = await core.status(command.id);
  assert.equal(persisted.status, 'SUCCEEDED');
  assert.deepEqual(await core.send(command), persisted);
  await assert.rejects(core.send({ ...command, subject: 'LAB-CHANGED' }));
  assert.equal(database.prepare('SELECT COUNT(*) AS count FROM lab_core_subscriptions').get().count, 1);
});
