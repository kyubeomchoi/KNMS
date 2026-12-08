import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { test } from 'node:test';
import { createProbeHistory } from '../probe-history.mjs';

const day = 86400000;
const base = Date.parse('2026-12-08T03:00:00.000Z');
const iso = seconds => new Date(base + seconds * 1000).toISOString();
const route = '/api/probe-history';

function sample(second, { serverId = 'SRV-01', protocol = 'probe-https', revision = 3,
  status = 'success', code = 'ok', quality = { available: true, httpStatus: 204, elapsedMs: 9 },
} = {}) {
  return {
    profile: { serverId, protocol, revision, host: 'private.local', credentialRef: 'lab/private' },
    startedAt: base + second * 1000 - 10,
    sample: { quality },
    result: { status, code, at: iso(second), message: 'private detail', durationMs: 1000 },
  };
}

function request(history, path = route, { method = 'GET', mode = 'SIMUL' } = {}) {
  let response;
  const res = {
    writeHead(status, headers) {
      response = { status, headers };
      return res;
    },
    end(body) {
      response.body = JSON.parse(body);
    },
  };
  const handled = history.handle({ url: path, method, resume() {} }, res, path.split('?')[0], mode);
  return handled ? response : null;
}

test('history persists immutable probe outcomes and distinguishes HTTP, deadlines and diagnostic errors', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'netdeck-probe-history-'));
  const filename = join(directory, 'history.sqlite');
  let database = new DatabaseSync(filename);
  t.after(async () => {
    database.close();
    await rm(directory, { recursive: true, force: true });
  });
  const now = () => base + day;
  let history = createProbeHistory(database, { now });
  assert.equal(history.record(sample(0, { quality: { available: true, httpStatus: 204, elapsedMs: 0 } })), true);
  assert.equal(history.record(sample(1, { quality: { available: false, httpStatus: 503, elapsedMs: 10 } })), true);
  assert.equal(history.record(sample(2, { status: 'error', code: 'timeout' })), true);
  assert.equal(history.record(sample(3, { status: 'error', code: 'auth-reference' })), true);
  assert.equal(history.record(sample(4, { status: 'error', code: 'free-form-upstream-secret' })), true);
  assert.equal(history.record(sample(5, { quality: { available: true, httpStatus: 503, elapsedMs: 15 } })), true);
  assert.equal(history.record(sample(1)), false);
  assert.equal(history.record(sample(6, { protocol: 'rest-https' })), false);
  assert.equal(history.record(sample(6, { serverId: 'outside.test.invalid' })), false);

  database.close();
  database = new DatabaseSync(filename);
  history = createProbeHistory(database, { now });
  const exported = request(history, route + '/export');
  assert.equal(exported.status, 200);
  assert.match(exported.headers['Content-Disposition'], /netdeck-simul-https-probe\.json/);
  assert.equal(exported.body.mode, 'SIMUL');
  assert.deepEqual(exported.body.summary, {
    attemptCount: 6, responseCount: 2, availableCount: 1, unavailableCount: 1, timeoutCount: 1, errorCount: 3,
    httpAvailabilityPct: 50, timeoutRatePct: 33.3, minElapsedMs: 0, avgElapsedMs: 5, p95ElapsedMs: 10, maxElapsedMs: 10,
  });
  assert.deepEqual(exported.body.observations.map(row => row.errorCode), [
    'invalid-response', 'collection-error', 'auth-reference', 'timeout', null, null,
  ]);
  assert.deepEqual(exported.body.observations.map(row => row.available), [null, null, null, null, false, true]);
  assert.deepEqual(exported.body.observations.map(row => row.httpStatus), [null, null, null, null, 503, 204]);
  assert.doesNotMatch(JSON.stringify(exported), /private\.local|lab\/private|private detail|free-form-upstream-secret|rsrp|throughput/);
});

test('history filters an inclusive UTC time range and aggregates the full scope before slicing records', t => {
  const database = new DatabaseSync(':memory:');
  t.after(() => database.close());
  const history = createProbeHistory(database, { now: () => base + 100000 });
  for (let i = 0; i < 20; i++) {
    history.record(sample(i, { quality: { available: true, httpStatus: 204, elapsedMs: i } }));
    history.record(sample(i, { serverId: 'SRV-02', quality: { available: false, httpStatus: 503, elapsedMs: i * 2 } }));
  }
  database.exec('BEGIN');
  assert.equal(history.record(sample(21)), true);
  database.exec('ROLLBACK');

  const range = new URLSearchParams({ mode: 'SIMUL', serverId: 'SRV-01', from: iso(0), to: iso(19), limit: '2' });
  const result = request(history, route + '?' + range).body;
  assert.deepEqual(result.observations.map(row => row.observedAt), [iso(19), iso(18)]);
  assert.ok(result.observations.every(row => row.serverId === 'SRV-01'));
  assert.equal(result.summary.attemptCount, 20);
  assert.equal(result.summary.httpAvailabilityPct, 100);
  assert.equal(result.summary.timeoutRatePct, 0);
  assert.equal(result.summary.p95ElapsedMs, 18);
  assert.equal(request(history).body.summary.attemptCount, 40);
  assert.equal(request(history, route + '?serverId=SRV-99').body.summary.timeoutRatePct, null);
});

test('history restricts limits, dates and mode, and malformed selectors do not leak results', t => {
  const database = new DatabaseSync(':memory:');
  t.after(() => database.close());
  const history = createProbeHistory(database, { now: () => base + day });
  history.record(sample(0));

  for (const filter of [
    'limit=0', 'limit=1001', 'limit=1.5', 'limit=',
    'serverId=SRV-01&serverId=SRV-02', 'serverId=invalid', 'item=unknown',
    'from=2026-02-30T00%3A00%3A00.000Z', 'from=2026-12-08',
    'from=' + encodeURIComponent(iso(2)) + '&to=' + encodeURIComponent(iso(0)),
  ]) {
    assert.throws(() => request(history, route + '?' + filter), { status: 400 }, filter);
  }
  assert.throws(() => request(history, route + '?mode=REAL'), { status: 409 });
  assert.throws(() => request(history, route, { mode: 'REAL' }), { status: 409 });
  assert.equal(request(history, route, { method: 'POST' }).status, 405);
  assert.equal(request(history, '/api/other'), null);
});

test('history keeps at most seven days and 10000 observations across servers', t => {
  const database = new DatabaseSync(':memory:');
  t.after(() => database.close());
  let now = base;
  let history = createProbeHistory(database, { now: () => now });
  assert.equal(history.record(sample(-8 * day / 1000)), false);
  const initial = base - 3 * day;
  database.prepare(`
    INSERT INTO probe_observations (server_id,profile_revision,started_at,observed_at,outcome,http_status,elapsed_ms)
    VALUES ('SRV-01', 1, ?, ?, 'responded', 204, 2)
  `).run(base - 8 * day, base - 8 * day);
  database.prepare(`
    INSERT INTO probe_observations (server_id,profile_revision,started_at,observed_at,outcome,http_status,elapsed_ms)
    WITH RECURSIVE seq(i) AS (VALUES (0) UNION ALL SELECT i+1 FROM seq WHERE i<10004)
    SELECT CASE WHEN i % 2 = 0 THEN 'SRV-01' ELSE 'SRV-02' END, 1, ?+i, ?+i, 'responded', 204, 3 FROM seq
  `).run(initial, initial);

  history = createProbeHistory(database, { now: () => now });
  const count = database.prepare('SELECT COUNT(*) AS n, MIN(observed_at) AS oldest FROM probe_observations');
  assert.deepEqual({ ...count.get() }, { n: 10000, oldest: initial + 5 });
  const rows = request(history, route + '/export').body;
  assert.equal(rows.observations.length, 1000);
  assert.equal(rows.summary.attemptCount, 10000);
  assert.equal(history.record(sample(0)), true);
  assert.deepEqual({ ...count.get() }, { n: 10000, oldest: initial + 6 });

  now += 5 * day;
  assert.equal(request(history).body.summary.attemptCount, 1);
  history.prune();
  assert.deepEqual({ ...count.get() }, { n: 1, oldest: base });
});
