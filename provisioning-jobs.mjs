import { createHash, randomUUID } from 'node:crypto';
import { readJson, RequestError, sendJson } from './provisioning-http.mjs';

const statuses = ['SUBMITTED', 'APPROVED', 'REJECTED', 'QUEUED', 'SENT', 'SUCCEEDED', 'FAILED', 'UNKNOWN'];
const operations = ['ACTIVATE', 'CHANGE', 'TERMINATE'];
const scenarios = ['normal', 'lost-response', 'failed'];
const kinds = ['device', 'sim', 'number', 'ip'];
const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const basePath = '/api/provisioning/jobs';
const stamp = () => new Date().toISOString();
const hash = body => createHash('sha256').update(body).digest('hex');

function transaction(database, operation) {
  database.exec('BEGIN IMMEDIATE');
  try {
    const result = operation();
    database.exec('COMMIT');
    return result;
  } catch (error) {
    database.exec('ROLLBACK');
    throw error;
  }
}

function fields(body, allowed) {
  if (!body || typeof body !== 'object' || Array.isArray(body) ||
      Object.keys(body).some(key => !allowed.includes(key))) {
    throw new RequestError(400, '요청의 JSON 항목을 확인하세요.');
  }
  return body;
}

function normalizeRequest(body) {
  const { operation, subscriptionId, assetIds, dnn, subject, requestKey, scenario = 'normal' } =
    fields(body, ['operation', 'subscriptionId', 'assetIds', 'dnn', 'subject', 'requestKey', 'scenario']);
  if (!operations.includes(operation) || !scenarios.includes(scenario)) throw new RequestError(400, '시험 작업 유형과 시나리오를 확인하세요.');
  if (operation === 'ACTIVATE' ? subscriptionId != null : typeof subscriptionId !== 'string' || !uuid.test(subscriptionId)) {
    throw new RequestError(400, '대상 가입 식별자를 확인하세요.');
  }
  if (requestKey != null && (typeof requestKey !== 'string' || !uuid.test(requestKey))) {
    throw new RequestError(400, '중복 방지 키는 UUID여야 합니다.');
  }
  if (operation === 'TERMINATE' && (assetIds != null || dnn != null || subject != null)) {
    throw new RequestError(400, '해지 요청에는 변경할 자원이나 가입 정보를 입력할 수 없습니다.');
  }
  if ((subject != null || operation === 'ACTIVATE') && (typeof subject !== 'string' || !/^LAB-[A-Z0-9][A-Z0-9-]{0,30}$/.test(subject))) {
    throw new RequestError(400, '가입자는 LAB-USER-01과 같은 시험 식별자로 입력하세요.');
  }
  if (dnn != null && (typeof dnn !== 'string' || dnn.length > 40 || !/^lab\.[a-z0-9-]+(?:\.[a-z0-9-]+)*$/.test(dnn))) {
    throw new RequestError(400, 'DNN은 lab.default와 같은 시험 이름을 사용하세요.');
  }
  const requestedAssets = assetIds === undefined ? {} : fields(assetIds, kinds);
  const canonicalAssets = {};
  for (const kind of kinds) {
    if (!Object.hasOwn(requestedAssets, kind)) continue;
    const id = requestedAssets[kind];
    if (!(kind === 'number' && id === null) && (typeof id !== 'string' || !/^[A-Za-z0-9-]{1,64}$/.test(id))) {
      throw new RequestError(400, '시험 자산 식별자를 확인하세요.');
    }
    canonicalAssets[kind] = id;
  }
  if (operation === 'ACTIVATE' && ['device', 'sim', 'ip'].some(kind => !canonicalAssets[kind])) {
    throw new RequestError(400, '개통에는 단말, SIM, IP 자원이 필요합니다.');
  }
  return {
    operation, subscriptionId: subscriptionId?.toLowerCase() ?? null, assetIds: canonicalAssets,
    dnn: dnn ?? (operation === 'ACTIVATE' ? 'lab.default' : null), subject: subject ?? null,
    scenario, requestKey: requestKey?.toLowerCase() ?? null,
  };
}

export function createProvisioningJobs(database, core) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS provisioning_subscriptions (
      id TEXT PRIMARY KEY, external_id TEXT UNIQUE NOT NULL, status TEXT NOT NULL,
      body TEXT NOT NULL CHECK(json_valid(body)), created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS provisioning_jobs (
      id TEXT PRIMARY KEY, subscription_id TEXT NOT NULL, operation TEXT NOT NULL, status TEXT NOT NULL,
      request_key TEXT UNIQUE, request_hash TEXT NOT NULL, approval_hash TEXT, external_id TEXT,
      body TEXT NOT NULL CHECK(json_valid(body)), created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
    CREATE UNIQUE INDEX IF NOT EXISTS provisioning_subscription_locks ON provisioning_jobs(subscription_id)
      WHERE status IN ('SUBMITTED', 'APPROVED', 'QUEUED', 'SENT', 'UNKNOWN');
    CREATE TABLE IF NOT EXISTS provisioning_reservations (
      asset_id TEXT PRIMARY KEY, subscription_id TEXT, job_id TEXT,
      CHECK ((subscription_id IS NULL) != (job_id IS NULL))
    );
    CREATE TABLE IF NOT EXISTS provisioning_job_events (
      id INTEGER PRIMARY KEY, job_id TEXT NOT NULL, type TEXT NOT NULL, actor TEXT NOT NULL,
      from_status TEXT, to_status TEXT NOT NULL, at TEXT NOT NULL, note TEXT
    );
    CREATE INDEX IF NOT EXISTS provisioning_job_event_history ON provisioning_job_events(job_id, id DESC);
  `);

  const getRow = database.prepare('SELECT * FROM provisioning_jobs WHERE id = ?');
  const getByKey = database.prepare('SELECT * FROM provisioning_jobs WHERE request_key = ?');
  const getSubscription = database.prepare('SELECT * FROM provisioning_subscriptions WHERE id = ?');
  const getReservation = database.prepare('SELECT * FROM provisioning_reservations WHERE asset_id = ?');
  const reserve = database.prepare('INSERT INTO provisioning_reservations (asset_id, job_id) VALUES (?, ?)');
  const releaseJob = database.prepare('DELETE FROM provisioning_reservations WHERE job_id = ?');
  const insertEvent = database.prepare('INSERT INTO provisioning_job_events (job_id,type,actor,from_status,to_status,at,note) VALUES (?,?,?,?,?,?,?)');
  const updateState = database.prepare('UPDATE provisioning_jobs SET status = ?, updated_at = ?, external_id = ? WHERE id = ?');
  const updateApproval = database.prepare('UPDATE provisioning_jobs SET approval_hash = ? WHERE id = ?');
  const getQueued = database.prepare("SELECT * FROM provisioning_jobs WHERE status = 'QUEUED' ORDER BY updated_at, rowid LIMIT 1");

  function addEvent(id, type, actor, from, to, at, note = null) {
    insertEvent.run(id, type, actor, from, to, at, note);
  }

  function move(row, to, type, actor, note = null, externalId = row.external_id) {
    const at = stamp();
    updateState.run(to, at, externalId, row.id);
    addEvent(row.id, type, actor, row.status, to, at, note);
  }

  function publicSubscription(row) {
    return {
      id: row.id, externalId: row.external_id, status: row.status,
      ...JSON.parse(row.body), createdAt: row.created_at, updatedAt: row.updated_at,
    };
  }

  function publicJob(row) {
    const events = database.prepare(`
      SELECT id, type, actor, from_status AS fromStatus, to_status AS toStatus, at, note
      FROM provisioning_job_events WHERE job_id = ? ORDER BY id DESC LIMIT 50
    `).all(row.id).reverse();
    return {
      id: row.id, subscriptionId: row.subscription_id, operation: row.operation, status: row.status,
      requestKey: row.request_key, externalId: row.external_id, ...JSON.parse(row.body),
      createdAt: row.created_at, updatedAt: row.updated_at, events,
    };
  }

  function requireRow(id) {
    const row = getRow.get(id);
    if (!row) throw new RequestError(404, '시험 개통 작업을 찾을 수 없습니다.');
    return row;
  }

  function summary() {
    const stats = Object.fromEntries(statuses.map(status => [status, 0]));
    for (const row of database.prepare('SELECT status, COUNT(*) AS count FROM provisioning_jobs GROUP BY status').all()) stats[row.status] = row.count;
    const resources = database.prepare(`
      SELECT COUNT(job_id) AS reservedResources, COUNT(subscription_id) AS allocatedResources FROM provisioning_reservations
    `).get();
    const activeSubscriptions = database.prepare("SELECT COUNT(*) AS count FROM provisioning_subscriptions WHERE status = 'ACTIVE'").get().count;
    return { stats, activeSubscriptions, ...resources };
  }

  function resolveResources(request, before, subscriptionId, jobId) {
    if (request.operation === 'TERMINATE') return before.assetIds;
    const assetIds = { ...(before?.assetIds ?? {}), ...request.assetIds };
    const dnn = request.dnn ?? before?.dnn;
    const assetById = database.prepare('SELECT id, kind, status, site, dnn FROM provisioning_assets WHERE id = ?');
    const device = assetById.get(assetIds.device);
    const site = device?.site ?? null;
    if (!assetIds.number) {
      const available = database.prepare(`
        SELECT a.id FROM provisioning_assets a LEFT JOIN provisioning_reservations r ON r.asset_id = a.id
        WHERE a.kind = 'number' AND a.status = 'available' AND r.asset_id IS NULL
          AND (a.site IS NULL OR a.site = ?) AND (a.dnn IS NULL OR a.dnn = ?)
        ORDER BY a.value COLLATE BINARY, a.id LIMIT 1
      `).get(site, dnn);
      if (!available) throw new RequestError(409, '선택한 사이트와 DNN에 가용 번호가 없습니다.');
      assetIds.number = available.id;
    }
    for (const kind of kinds) {
      const asset = assetById.get(assetIds[kind]);
      if (!asset || asset.kind !== kind || asset.status !== 'available' ||
          (asset.site && asset.site !== site) || (asset.dnn && asset.dnn !== dnn)) {
        throw new RequestError(409, '선택한 시험 자원이 가용 상태이며 같은 사이트·DNN에 있는지 확인하세요.');
      }
      const existing = getReservation.get(asset.id);
      if (existing && existing.subscription_id !== subscriptionId) {
        throw new RequestError(409, '선택한 자원은 이미 다른 작업에 예약되었거나 할당되었습니다.');
      }
      if (!existing) reserve.run(asset.id, jobId);
    }
    return assetIds;
  }

  function create(body) {
    const request = normalizeRequest(body);
    const requestHash = hash(JSON.stringify(request));
    const { requestKey, operation, scenario } = request;
    return transaction(database, () => {
      if (requestKey) {
        const precedent = getByKey.get(requestKey);
        if (precedent) {
          if (precedent.request_hash !== requestHash) throw new RequestError(409, '같은 중복 방지 키에 다른 작업 내용이 지정되었습니다.');
          return { job: publicJob(precedent), replay: true };
        }
      }
      const id = randomUUID();
      const subscriptionId = request.subscriptionId ?? randomUUID();
      const current = request.subscriptionId ? getSubscription.get(subscriptionId) : null;
      if (request.subscriptionId && current?.status !== 'ACTIVE') throw new RequestError(409, '활성 가입에 대해서만 변경 또는 해지할 수 있습니다.');
      const locked = database.prepare("SELECT id FROM provisioning_jobs WHERE subscription_id = ? AND status IN ('SUBMITTED','APPROVED','QUEUED','SENT','UNKNOWN')").get(subscriptionId);
      if (locked) throw new RequestError(409, '이 가입에 처리 중이거나 결과가 미확정인 작업이 있습니다.');
      const before = current ? publicSubscription(current) : null;
      const assetIds = resolveResources(request, before, subscriptionId, id);
      const site = database.prepare('SELECT site FROM provisioning_assets WHERE id = ?').get(assetIds.device)?.site ?? null;
      const payload = {
        assetIds, site, dnn: request.dnn ?? before?.dnn ?? null, subject: request.subject ?? before?.subject ?? null,
        scenario, before,
      };
      const now = stamp();
      database.prepare(`
        INSERT INTO provisioning_jobs (id,subscription_id,operation,status,request_key,request_hash,external_id,body,created_at,updated_at)
        VALUES (?,?,?,'SUBMITTED',?,?,?,?,?,?)
      `).run(id, subscriptionId, operation, requestKey, requestHash, current?.external_id ?? null, JSON.stringify(payload), now, now);
      addEvent(id, 'requested', 'lab-operator', null, 'SUBMITTED', now);
      return { job: publicJob(requireRow(id)), replay: false };
    });
  }

  function review(id, body) {
    const { decision, reason } = fields(body, ['decision', 'reason']);
    if (!['approve', 'reject'].includes(decision) ||
        (reason != null && (typeof reason !== 'string' || reason.length > 120 || /[\u0000-\u001f\u007f]/.test(reason)))) {
      throw new RequestError(400, '승인 또는 반려와 120자 이내의 시험 메모를 입력하세요.');
    }
    return transaction(database, () => {
      const row = requireRow(id);
      if (row.status !== 'SUBMITTED') throw new RequestError(409, '요청 상태의 작업만 검토할 수 있습니다.');
      if (decision === 'approve') {
        updateApproval.run(hash(row.body), id);
        move(row, 'APPROVED', 'review-approved', 'lab-reviewer', reason?.trim() || null);
      } else {
        releaseJob.run(id);
        move(row, 'REJECTED', 'review-rejected', 'lab-reviewer', reason?.trim() || null);
      }
      return publicJob(requireRow(id));
    });
  }

  function queue(id) {
    return transaction(database, () => {
      const row = requireRow(id);
      if (row.status !== 'APPROVED' || row.approval_hash !== hash(row.body)) {
        throw new RequestError(409, '승인된 내용의 작업만 실행할 수 있습니다.');
      }
      move(row, 'QUEUED', 'execution-queued', 'lab-operator');
      return publicJob(requireRow(id));
    });
  }

  function claim() {
    if (!getQueued.get()) return null;
    return transaction(database, () => {
      const row = getQueued.get();
      if (!row) return null;
      const { assetIds } = JSON.parse(row.body);
      const available = database.prepare("SELECT id FROM provisioning_assets WHERE id = ? AND status = 'available'");
      const eligible = Object.values(assetIds).every(id => {
        const hold = getReservation.get(id);
        return Boolean(available.get(id)) && (hold?.job_id === row.id || hold?.subscription_id === row.subscription_id);
      });
      if (!eligible || row.approval_hash !== hash(row.body)) {
        releaseJob.run(row.id);
        move(row, 'FAILED', 'execution-validation-failed', 'lab-worker', '실행 전 승인 내용 또는 자원 예약을 확인할 수 없습니다.');
        return null;
      }
      move(row, 'SENT', 'core-dispatch', 'lab-worker');
      return { ...row, status: 'SENT' };
    });
  }

  function applyResult(id, expected, result, actor) {
    return transaction(database, () => {
      const row = requireRow(id);
      if (row.status !== expected) return publicJob(row);
      if (!result || result.jobId !== id || result.subscriptionId !== row.subscription_id ||
          !['SUCCEEDED', 'FAILED'].includes(result.status) ||
          (result.status === 'SUCCEEDED' && (typeof result.externalId !== 'string' || !result.externalId.startsWith('LAB-CORE-') ||
            !uuid.test(result.externalId.slice(9)) || (row.external_id && row.external_id !== result.externalId)))) {
        if (expected === 'SENT') {
          move(row, 'UNKNOWN', 'core-response-unknown', actor, 'Core 결과를 확인할 수 없습니다. 조회 대조가 필요합니다.');
        } else {
          move(row, 'UNKNOWN', 'reconcile-unconfirmed', actor, '확정 결과가 확인되지 않아 자원 예약을 유지합니다.');
        }
        return publicJob(requireRow(id));
      }
      if (result.status === 'FAILED') {
        releaseJob.run(id);
        move(row, 'FAILED', 'core-confirmed-failure', actor, '시험 Core가 작업 실패를 확정했습니다.');
        return publicJob(requireRow(id));
      }
      const { assetIds, site, dnn, subject } = JSON.parse(row.body);
      const now = stamp();
      if (row.operation === 'ACTIVATE') {
        database.prepare("INSERT INTO provisioning_subscriptions VALUES (?, ?, 'ACTIVE', ?, ?, ?)")
          .run(row.subscription_id, result.externalId, JSON.stringify({ assetIds, site, dnn, subject }), now, now);
      } else if (row.operation === 'CHANGE') {
        database.prepare('UPDATE provisioning_subscriptions SET body = ?, updated_at = ? WHERE id = ?')
          .run(JSON.stringify({ assetIds, site, dnn, subject }), now, row.subscription_id);
        database.prepare('DELETE FROM provisioning_reservations WHERE subscription_id = ? AND asset_id NOT IN (?, ?, ?, ?)')
          .run(row.subscription_id, ...kinds.map(kind => assetIds[kind]));
      } else {
        database.prepare("UPDATE provisioning_subscriptions SET status = 'TERMINATED', updated_at = ? WHERE id = ?").run(now, row.subscription_id);
        database.prepare('DELETE FROM provisioning_reservations WHERE subscription_id = ?').run(row.subscription_id);
      }
      database.prepare('UPDATE provisioning_reservations SET subscription_id = ?, job_id = NULL WHERE job_id = ?').run(row.subscription_id, id);
      move(row, 'SUCCEEDED', expected === 'UNKNOWN' ? 'reconcile-confirmed' : 'core-confirmed', actor, null, result.externalId);
      return publicJob(requireRow(id));
    });
  }

  async function reconcile(id) {
    if (requireRow(id).status !== 'UNKNOWN') throw new RequestError(409, '결과 미확정 작업만 조회 대조할 수 있습니다.');
    let result;
    try {
      result = await core.status(id);
    } catch {
      result = null;
    }
    return applyResult(id, 'UNKNOWN', result, 'lab-operator');
  }

  async function runNext() {
    const row = claim();
    if (!row) return;
    const { before, ...command } = JSON.parse(row.body);
    let result;
    try {
      result = await core.send({
        ...command, id: row.id, subscriptionId: row.subscription_id, operation: row.operation, externalId: row.external_id,
      });
    } catch {
      result = null;
    }
    try {
      applyResult(row.id, 'SENT', result, 'lab-worker');
    } catch (error) {
      // A known remote outcome must remain available for reconciliation if local commit fails.
      applyResult(row.id, 'SENT', null, 'lab-worker');
      throw error;
    }
  }

  transaction(database, () => {
    for (const row of database.prepare("SELECT * FROM provisioning_jobs WHERE status = 'SENT'").all()) {
      move(row, 'UNKNOWN', 'startup-recovery', 'lab-recovery', '재시작 전 전송 작업입니다. 결과를 조회 대조하세요.');
    }
  });
  let running;
  const worker = setInterval(() => {
    if (!running) running = runNext().catch(error => console.error('LAB provisioning worker:', error.message)).finally(() => { running = null; });
  }, 100);
  worker.unref();

  async function handle(req, res, path) {
    const match = /^\/api\/provisioning\/jobs\/([0-9a-f-]{36})(?:\/(review|execute|reconcile))?$/i.exec(path);
    if (path !== basePath && !match) return false;
    if (req.method === 'GET' && path === basePath) {
      const jobs = database.prepare('SELECT * FROM provisioning_jobs ORDER BY created_at DESC, rowid DESC LIMIT 200').all().map(publicJob);
      const subscriptions = database.prepare('SELECT * FROM provisioning_subscriptions ORDER BY updated_at DESC, rowid DESC LIMIT 200').all().map(publicSubscription);
      sendJson(res, 200, { jobs, subscriptions, ...summary() });
    } else if (req.method === 'POST' && path === basePath) {
      const { job, replay } = create(await readJson(req));
      sendJson(res, replay ? 200 : 201, { job });
    } else if (req.method === 'GET' && match && !match[2]) {
      sendJson(res, 200, { job: publicJob(requireRow(match[1].toLowerCase())) });
    } else if (req.method === 'POST' && match?.[2]) {
      const id = match[1].toLowerCase();
      const action = match[2].toLowerCase();
      const body = await readJson(req);
      if (action !== 'review') fields(body, []);
      const job = action === 'review' ? review(id, body) : action === 'execute' ? queue(id) : await reconcile(id);
      sendJson(res, action === 'execute' ? 202 : 200, { job });
    } else {
      const allow = path === basePath ? 'GET, POST' : match[2] ? 'POST' : 'GET';
      sendJson(res, 405, { error: '지원하지 않는 요청 방식입니다.' }, { Allow: allow });
    }
    return true;
  }

  return {
    handle, summary,
    async close() {
      clearInterval(worker);
      await running;
    },
  };
}
