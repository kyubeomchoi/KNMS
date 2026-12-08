import { RequestError, sendJson } from './provisioning-http.mjs';

const pathForHistory = '/api/probe-history';
const pathForExport = pathForHistory + '/export';
const protocol = 'probe-https';
const retention = { days: 7, maxRows: 10000 };
const millisecondsPerDay = 86400000;
const allowedFilters = new Set(['mode', 'serverId', 'from', 'to', 'limit']);
const serverIdFormat = /^SRV-\d{2,6}$/;
const knownErrors = new Set([
  'aborted', 'auth-reference', 'invalid-response', 'invalid-sample', 'invalid-timeout',
  'profile-endpoint', 'rejected-sample', 'tls-error', 'transport-error', 'unknown-server', 'upstream-status',
]);

function utcMilliseconds(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/.test(value)) return null;
  const timestamp = Date.parse(value);
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString() === value ? timestamp : null;
}

function readFilters(url, defaultLimit) {
  const params = new URL(url, 'http://localhost').searchParams;
  for (const key of params.keys()) {
    if (!allowedFilters.has(key) || params.getAll(key).length !== 1) {
      throw new RequestError(400, '시험 Probe 조회 필터를 확인하세요.');
    }
  }
  if (params.has('mode') && params.get('mode') !== 'SIMUL') {
    throw new RequestError(409, '시험 Probe 조회는 SIMUL에서만 사용할 수 있습니다.');
  }
  const serverId = params.get('serverId');
  if (serverId !== null && !serverIdFormat.test(serverId)) throw new RequestError(400, '시험 서버 식별자가 올바르지 않습니다.');
  const from = params.get('from');
  const to = params.get('to');
  const fromMs = utcMilliseconds(from);
  const toMs = utcMilliseconds(to);
  if ((from !== null && fromMs === null) || (to !== null && toMs === null) ||
      (fromMs !== null && toMs !== null && fromMs > toMs)) {
    throw new RequestError(400, '조회 기간은 순서에 맞는 UTC 날짜와 시각으로 입력하세요.');
  }
  const requestedLimit = params.get('limit');
  const limit = requestedLimit === null ? defaultLimit : Number(requestedLimit);
  if ((requestedLimit !== null && !/^\d{1,4}$/.test(requestedLimit)) || limit < 1 || limit > 1000) {
    throw new RequestError(400, '표시 건수는 1–1000 사이의 정수여야 합니다.');
  }
  return { serverId, from, to, limit, fromMs, toMs };
}

function summarize(observations) {
  let availableCount = 0;
  let unavailableCount = 0;
  let timeoutCount = 0;
  let errorCount = 0;
  let totalLatency = 0;
  const latencies = [];
  for (const entry of observations) {
    if (entry.outcome === 'responded') {
      if (entry.available) availableCount++;
      else unavailableCount++;
      latencies.push(entry.elapsedMs);
      totalLatency += entry.elapsedMs;
    } else if (entry.outcome === 'timeout') timeoutCount++;
    else errorCount++;
  }
  latencies.sort((a, b) => a - b);
  const responseCount = availableCount + unavailableCount;
  const timeoutEligibleCount = responseCount + timeoutCount;
  const round = value => Math.round(value * 10) / 10;
  return {
    attemptCount: observations.length, responseCount, availableCount, unavailableCount, timeoutCount, errorCount,
    httpAvailabilityPct: responseCount ? round(100 * availableCount / responseCount) : null,
    timeoutRatePct: timeoutEligibleCount ? round(100 * timeoutCount / timeoutEligibleCount) : null,
    minElapsedMs: latencies[0] ?? null,
    avgElapsedMs: responseCount ? round(totalLatency / responseCount) : null,
    p95ElapsedMs: latencies[Math.ceil(0.95 * responseCount) - 1] ?? null,
    maxElapsedMs: latencies.at(-1) ?? null,
  };
}

function publicObservation(row) {
  return {
    id: row.id, serverId: row.server_id, profileRevision: row.profile_revision,
    observedAt: new Date(row.observed_at).toISOString(), outcome: row.outcome,
    available: row.outcome === 'responded' ? row.http_status === 204 : null,
    httpStatus: row.http_status, elapsedMs: row.elapsed_ms, errorCode: row.error_code,
  };
}

export function createProbeHistory(database, { now = Date.now } = {}) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS probe_observations (
      id INTEGER PRIMARY KEY AUTOINCREMENT,
      server_id TEXT NOT NULL,
      profile_revision INTEGER NOT NULL CHECK(profile_revision >= 0),
      started_at INTEGER NOT NULL,
      observed_at INTEGER NOT NULL,
      outcome TEXT NOT NULL CHECK(outcome IN ('responded', 'timeout', 'error')),
      http_status INTEGER,
      elapsed_ms INTEGER,
      error_code TEXT,
      UNIQUE(server_id, profile_revision, started_at),
      CHECK (
        (outcome = 'responded' AND http_status IS NOT NULL AND http_status IN (204, 503)
          AND elapsed_ms IS NOT NULL AND elapsed_ms >= 0 AND error_code IS NULL)
        OR (outcome IN ('timeout', 'error') AND http_status IS NULL AND elapsed_ms IS NULL AND error_code IS NOT NULL)
      )
    );
    CREATE INDEX IF NOT EXISTS probe_observations_time ON probe_observations(observed_at DESC, id DESC);
  `);
  const insert = database.prepare(`
    INSERT INTO probe_observations (server_id,profile_revision,started_at,observed_at,outcome,http_status,elapsed_ms,error_code)
    VALUES (?,?,?,?,?,?,?,?) ON CONFLICT(server_id,profile_revision,started_at) DO NOTHING
  `);
  const removeExpired = database.prepare('DELETE FROM probe_observations WHERE observed_at < ?');
  const fitQuota = database.prepare(`
    DELETE FROM probe_observations WHERE (observed_at, id) <= (
      SELECT observed_at, id FROM probe_observations ORDER BY observed_at DESC, id DESC LIMIT 1 OFFSET ?
    )
  `);
  const select = database.prepare(`
    SELECT * FROM probe_observations WHERE observed_at BETWEEN ? AND ? AND (? IS NULL OR server_id = ?)
    ORDER BY observed_at DESC, id DESC
  `);
  const floor = timestamp => timestamp - retention.days * millisecondsPerDay;

  function prune() {
    removeExpired.run(floor(now()));
    fitQuota.run(retention.maxRows);
  }

  function record(update) {
    if (update?.profile?.protocol !== protocol) return false;
    const { profile, startedAt, sample, result } = update;
    const observedAt = utcMilliseconds(result?.at);
    if (typeof profile.serverId !== 'string' || !serverIdFormat.test(profile.serverId) ||
        !Number.isSafeInteger(profile.revision) || profile.revision < 0 ||
        !Number.isSafeInteger(startedAt) || observedAt === null || observedAt < floor(now())) {
      return false;
    }
    const quality = sample?.quality;
    const validResponse = result.status === 'success' &&
      (quality?.httpStatus === 204 || quality?.httpStatus === 503) && quality.available === (quality.httpStatus === 204) &&
      Number.isInteger(quality.elapsedMs) && quality.elapsedMs >= 0 && quality.elapsedMs <= 60000;
    const outcome = validResponse ? 'responded' : result.status === 'error' && result.code === 'timeout' ? 'timeout' : 'error';
    const errorCode = validResponse ? null : outcome === 'timeout' ? 'timeout' :
      result.status === 'success' ? 'invalid-response' : knownErrors.has(result.code) ? result.code : 'collection-error';
    const { changes } = insert.run(
      profile.serverId, profile.revision, startedAt, observedAt, outcome,
      validResponse ? quality.httpStatus : null, validResponse ? quality.elapsedMs : null, errorCode,
    );
    if (changes) prune();
    return Boolean(changes);
  }

  function handle(req, res, path, mode = 'SIMUL') {
    if (path !== pathForHistory && path !== pathForExport) return false;
    if (req.method !== 'GET') {
      sendJson(res, 405, { error: '시험 Probe 이력은 조회만 지원합니다.' }, { Allow: 'GET' });
      return true;
    }
    if (mode !== 'SIMUL') throw new RequestError(409, '시험 Probe 조회는 SIMUL에서만 사용할 수 있습니다.');
    const exporting = path === pathForExport;
    const { fromMs, toMs, ...filters } = readFilters(req.url, exporting ? 1000 : 100);
    const timestamp = now();
    const records = select.all(
      Math.max(floor(timestamp), fromMs ?? -Infinity), Math.min(timestamp, toMs ?? Infinity),
      filters.serverId, filters.serverId,
    ).map(publicObservation);
    sendJson(res, 200, {
      mode, retention, filters, summary: summarize(records), observations: records.slice(0, filters.limit),
    }, exporting ? { 'Content-Disposition': 'attachment; filename="netdeck-simul-https-probe.json"' } : {});
    return true;
  }

  prune();
  return { record, handle, prune };
}
