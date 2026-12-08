import { createHash, randomBytes, randomUUID, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { createServer } from 'node:http';
import { readJson, RequestError, sendJson } from './provisioning-http.mjs';

const loopback = '127.0.0.1';

export async function startProvisioningCore({ database, port = 0 }) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS lab_core_subscriptions (
      id TEXT PRIMARY KEY, external_id TEXT NOT NULL UNIQUE, status TEXT NOT NULL,
      body TEXT NOT NULL CHECK(json_valid(body))
    );
    CREATE TABLE IF NOT EXISTS lab_core_jobs (
      id TEXT PRIMARY KEY, request_hash TEXT NOT NULL, result TEXT NOT NULL CHECK(json_valid(result))
    );
  `);
  const token = 'Bearer ' + randomBytes(32).toString('base64url');
  const expected = Buffer.from(token);
  const readOutcome = database.prepare('SELECT request_hash, result FROM lab_core_jobs WHERE id = ?');
  const readSubscription = database.prepare('SELECT * FROM lab_core_subscriptions WHERE id = ?');
  const insertSubscription = database.prepare('INSERT INTO lab_core_subscriptions VALUES (?, ?, ?, ?)');
  const updateSubscription = database.prepare('UPDATE lab_core_subscriptions SET status = ?, body = ? WHERE id = ?');
  const saveOutcome = database.prepare('INSERT INTO lab_core_jobs VALUES (?, ?, ?)');

  function apply(command) {
    const requestHash = createHash('sha256').update(JSON.stringify(command)).digest('hex');
    database.exec('BEGIN IMMEDIATE');
    try {
      const previous = readOutcome.get(command.id);
      if (previous) {
        if (previous.request_hash !== requestHash) throw new RequestError(409, '같은 작업 ID의 명령 내용이 다릅니다.');
        database.exec('COMMIT');
        return { replay: true, result: JSON.parse(previous.result) };
      }
      const subscription = readSubscription.get(command.subscriptionId);
      const failed = command.scenario === 'failed' ||
        (command.operation === 'ACTIVATE' ? Boolean(subscription)
          : subscription?.status !== 'ACTIVE' || subscription.external_id !== command.externalId);
      const externalId = failed ? null : subscription?.external_id ?? 'LAB-CORE-' + randomUUID();
      const result = {
        jobId: command.id, subscriptionId: command.subscriptionId,
        status: failed ? 'FAILED' : 'SUCCEEDED', externalId,
      };
      if (!failed) {
        const { assetIds, dnn, subject, site } = command;
        const body = JSON.stringify({ assetIds, dnn, subject, site });
        const status = command.operation === 'TERMINATE' ? 'TERMINATED' : 'ACTIVE';
        if (subscription) updateSubscription.run(status, body, command.subscriptionId);
        else insertSubscription.run(command.subscriptionId, externalId, status, body);
      }
      saveOutcome.run(command.id, requestHash, JSON.stringify(result));
      database.exec('COMMIT');
      return { replay: false, result };
    } catch (error) {
      database.exec('ROLLBACK');
      throw error;
    }
  }

  const server = createServer({ requestTimeout: 5000 }, async (req, res) => {
    try {
      const received = Buffer.from(req.headers.authorization ?? '');
      if (received.length !== expected.length || !timingSafeEqual(received, expected)) {
        req.resume();
        sendJson(res, 401, { error: '시험 Core 인증이 필요합니다.' });
        return;
      }
      if (req.method === 'POST' && req.url === '/jobs') {
        const command = await readJson(req);
        if (!command || !['ACTIVATE', 'CHANGE', 'TERMINATE'].includes(command.operation) ||
            typeof command.id !== 'string' || typeof command.subscriptionId !== 'string') {
          throw new RequestError(400, '시험 Core 명령 형식 오류');
        }
        const { replay, result } = apply(command);
        if (!replay && command.scenario === 'lost-response') {
          res.destroy();
          return;
        }
        sendJson(res, replay ? 200 : 201, result);
        return;
      }
      const id = /^\/jobs\/([0-9a-f-]{36})$/.exec(req.url)?.[1];
      if (req.method === 'GET' && id) {
        const outcome = readOutcome.get(id);
        sendJson(res, outcome ? 200 : 404, outcome ? JSON.parse(outcome.result) : { error: '시험 Core 작업을 찾을 수 없습니다.' });
        return;
      }
      req.resume();
      sendJson(res, 404, { error: '시험 Core 경로를 찾을 수 없습니다.' });
    } catch (error) {
      req.resume();
      const status = error instanceof RequestError ? error.status : 500;
      sendJson(res, status, { error: status === 500 ? '시험 Core 처리 오류' : error.message });
    }
  });

  server.listen(port, loopback);
  await once(server, 'listening');
  const url = 'http://' + loopback + ':' + server.address().port;

  async function request(path, method, command) {
    const response = await fetch(url + path, {
      method, redirect: 'error', signal: AbortSignal.timeout(2500),
      headers: { Authorization: token, ...(command ? { 'Content-Type': 'application/json' } : {}) },
      ...(command ? { body: JSON.stringify(command) } : {}),
    });
    if (method === 'GET' && response.status === 404) {
      await response.body.cancel();
      return null;
    }
    if (!response.ok) {
      await response.body.cancel();
      throw new Error('시험 Core 응답을 확인할 수 없습니다.');
    }
    return response.json();
  }

  return {
    send: command => request('/jobs', 'POST', command),
    status: id => request('/jobs/' + id, 'GET'),
    close: () => new Promise(resolve => server.close(resolve)),
  };
}
