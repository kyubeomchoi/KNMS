import { randomUUID } from 'node:crypto';
import { readJson, RequestError, sendJson } from './provisioning-http.mjs';

const root = '/api/provisioning';
const kinds = new Set(['device', 'sim', 'number', 'ip']);
const modelKinds = new Set(['device', 'sim']);
const defaults = { device: 'LAB-MODEL-DEV', sim: 'LAB-MODEL-SIM' };
const defaultLabels = { terminal: '산업용 단말 A', sim: 'USIM 프로파일 A', vendor: '기본 공급사', number: '가입자 번호 대역', ip: '가입자 IPv4 대역' };
const modelTypes = { device: ['terminal', 'modem'], sim: ['usim', 'esim'] };
const sitePattern = /^LAB-[A-Z0-9]{1,12}$/;
const dnnPattern = /^lab\.[a-z0-9]{1,16}(?:\.[a-z0-9]{1,16})?$/;
const assetIdPatterns = {
  device: /^LAB-TERM-[A-Z0-9][A-Z0-9-]{0,29}$/,
  sim: /^LAB-ICCID-[A-Z0-9][A-Z0-9-]{0,29}$/,
};
const serialPattern = /^LAB-SERIAL-[A-Z0-9][A-Z0-9-]{0,27}$/;
const csvHeader = 'value,modelId,site,serial';
const csvMaxBytes = 16384;
const csvMaxRows = 100;
const numberStartPattern = /^(LAB-MDN-(?:[A-Z]{1,6}-)?)([0-9]{4})$/;

function invalid(message) {
  throw new RequestError(400, message);
}

function conflict(message) {
  throw new RequestError(409, message);
}

function notFound(message) {
  throw new RequestError(404, message);
}

function object(input, keys) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).some(key => !keys.includes(key))) {
    invalid('지원하는 시험용 필드만 입력하세요.');
  }
}

function label(value, name, { empty = false, limit = 64 } = {}) {
  if (value === undefined && empty) return '';
  if (typeof value !== 'string') invalid(name + '을(를) 확인하세요.');
  const trimmed = value.trim();
  const words = /^[\p{L}\p{N}][\p{L}\p{N} ._()/·-]*$/u;
  if (!trimmed && empty) return '';
  if (trimmed.length > limit || !words.test(trimmed) || /\d{8,}|[a-f\d]{16,}/i.test(trimmed)) {
    invalid(name + '에 유효한 LAB 설명만 입력하세요.');
  }
  return trimmed;
}

function site(value = 'LAB-A') {
  if (typeof value !== 'string' || !sitePattern.test(value)) invalid('시험 사이트 ID는 LAB-A 형식을 사용하세요.');
  return value;
}

function dnn(value = 'lab.default') {
  if (typeof value !== 'string' || !dnnPattern.test(value)) invalid('시험 DNN은 lab.default 형식을 사용하세요.');
  return value;
}

function integer(value, minimum, maximum, field) {
  if (!Number.isSafeInteger(value) || value < minimum || value > maximum) {
    invalid(field + '에는 ' + minimum + '–' + maximum + ' 범위 정수를 입력하세요.');
  }
  return value;
}

function ipNumber(value) {
  if (typeof value !== 'string' || !/^(?:0|[1-9]\d{0,2})(?:\.(?:0|[1-9]\d{0,2})){3}$/.test(value)) {
    invalid('IPv4 주소의 형식을 확인하세요.');
  }
  const parts = value.split('.').map(Number);
  if (parts.some(part => part > 255)) invalid('IPv4 주소의 범위를 확인하세요.');
  return parts.reduce((total, part) => total * 256 + part, 0);
}

function ipString(value) {
  return [24, 16, 8, 0].map(shift => ((value >>> shift) & 255)).join('.');
}

export function validateIpPool(cidr, rangeStart, rangeEnd) {
  if (typeof cidr !== 'string' || !/^[^/]+\/(?:2[4-9]|30)$/.test(cidr)) {
    invalid('IPv4 접두어는 TEST-NET 범위의 /24–/30을 사용하세요.');
  }
  const [address, prefixText] = cidr.split('/');
  const network = ipNumber(address);
  const size = 2 ** (32 - Number(prefixText));
  const broadcast = network + size - 1;
  const documentation = ['192.0.2.0', '198.51.100.0', '203.0.113.0'].some(value => {
    const base = ipNumber(value);
    return network >= base && broadcast <= base + 255;
  });
  if (!documentation || network % size !== 0) invalid('TEST-NET의 정규 네트워크 주소를 입력하세요.');
  const start = rangeStart === undefined || rangeStart === '' ? network + 1 : ipNumber(rangeStart);
  const end = rangeEnd === undefined || rangeEnd === '' ? broadcast - 1 : ipNumber(rangeEnd);
  if (start <= network || end >= broadcast || start > end) {
    invalid('시작·종료 주소는 접두어의 사용 가능한 호스트 범위에 속해야 합니다.');
  }
  return {
    prefix: cidr, start: ipString(start), end: ipString(end), size: end - start + 1,
    rangeStart: network, rangeEnd: broadcast,
    values: Array.from({ length: end - start + 1 }, (_, index) => ipString(start + index)),
  };
}

function validateNumberPool(start, requestedSize) {
  const value = typeof start === 'string' ? numberStartPattern.exec(start) : null;
  if (!value) invalid('시험 번호 시작값은 LAB-MDN-0100 형식을 사용하세요.');
  const size = integer(requestedSize, 1, 100, '번호 수량');
  const first = Number(value[2]);
  const last = first + size - 1;
  if (last > 9999) invalid('시험 번호의 네 자리 범위를 초과했습니다.');
  const format = number => value[1] + String(number).padStart(4, '0');
  return {
    prefix: value[1], start, end: format(last), size, rangeStart: first, rangeEnd: last,
    values: Array.from({ length: size }, (_, index) => format(first + index)),
  };
}

function importRows(csv) {
  if (typeof csv !== 'string' || Buffer.byteLength(csv) > csvMaxBytes) {
    throw new RequestError(413, '시험 CSV는 16 KiB 이하로 입력하세요.');
  }
  const lines = csv.replace(/^\uFEFF/, '').replace(/\r\n/g, '\n').replace(/\n$/, '').split('\n');
  if (lines.shift() !== csvHeader || lines.length < 1 || lines.length > csvMaxRows) {
    invalid('UTF-8 CSV의 헤더를 value,modelId,site,serial로 입력하고 1–100행을 포함하세요.');
  }
  return lines.map((line, index) => {
    const cells = line.split(',');
    if (cells.length !== 4 || /["\r]/.test(line)) invalid('CSV ' + (index + 2) + '행의 열 형식을 확인하세요.');
    const [value, modelId, siteId, serial] = cells;
    return { value, modelId: modelId || undefined, site: siteId || undefined, serial: serial || undefined };
  });
}

function writeCsv(res, file, headers, rows) {
  function cell(value) {
    const text = String(value ?? '');
    const safe = /^[\t\r\n =+@-]/.test(text) ? "'" + text : text;
    return /[",\n\r]/.test(safe) ? '"' + safe.replaceAll('"', '""') + '"' : safe;
  }
  const csv = [headers, ...rows].map(row => row.map(cell).join(',')).join('\r\n') + '\r\n';
  res.writeHead(200, {
    'Content-Type': 'text/csv; charset=utf-8',
    'Content-Disposition': 'attachment; filename="' + file + '"',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin',
  }).end(csv);
}

const assetsProjection = `
  a.id, a.kind, a.value, a.status, a.site, a.dnn, a.pool_id AS poolId,
  a.model_id AS modelId, a.serial, a.note, a.review_note AS reviewNote,
  a.created_at AS createdAt, a.updated_at AS updatedAt
`;
const poolProjection = `
  id, kind, label, site, dnn, CASE WHEN kind = 'ip' THEN prefix END AS cidr,
  prefix, start_value AS start, end_value AS end, size
`;
const manufacturingProjection = `
  id, model_id AS modelId, site, count, status, note, created_at AS createdAt, updated_at AS updatedAt
`;
const currentTime = () => new Date().toISOString();

export function createProvisioningResources(db) {
  db.exec(`
    CREATE TABLE IF NOT EXISTS provisioning_models (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('device','sim')),
      label TEXT NOT NULL COLLATE NOCASE, vendor TEXT NOT NULL COLLATE NOCASE,
      model_type TEXT NOT NULL, active INTEGER NOT NULL CHECK(active IN (0,1)),
      UNIQUE(kind, label, vendor)
    );
    CREATE TABLE IF NOT EXISTS provisioning_pools (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('number','ip')),
      label TEXT NOT NULL, site TEXT NOT NULL, dnn TEXT NOT NULL,
      prefix TEXT NOT NULL, start_value TEXT NOT NULL, end_value TEXT NOT NULL,
      range_start INTEGER NOT NULL, range_end INTEGER NOT NULL, size INTEGER NOT NULL,
      UNIQUE(kind,prefix,range_start,range_end)
    );
    CREATE TABLE IF NOT EXISTS provisioning_assets (
      id TEXT PRIMARY KEY, kind TEXT NOT NULL CHECK(kind IN ('device','sim','number','ip')),
      value TEXT NOT NULL COLLATE NOCASE, status TEXT NOT NULL CHECK(status IN ('pending','available','rejected')),
      site TEXT NOT NULL, dnn TEXT, pool_id TEXT REFERENCES provisioning_pools(id),
      model_id TEXT REFERENCES provisioning_models(id), serial TEXT UNIQUE,
      note TEXT NOT NULL DEFAULT '', review_note TEXT NOT NULL DEFAULT '',
      created_at TEXT NOT NULL, updated_at TEXT NOT NULL,
      UNIQUE(kind,value)
    );
    CREATE INDEX IF NOT EXISTS provisioning_asset_pool ON provisioning_assets(pool_id);
    CREATE TABLE IF NOT EXISTS provisioning_manufacturing (
      id TEXT PRIMARY KEY, model_id TEXT NOT NULL REFERENCES provisioning_models(id),
      site TEXT NOT NULL, count INTEGER NOT NULL CHECK(count BETWEEN 1 AND 50),
      status TEXT NOT NULL CHECK(status IN ('draft','submitted','completed','cancelled')),
      note TEXT NOT NULL DEFAULT '', created_at TEXT NOT NULL, updated_at TEXT NOT NULL
    );
  `);

  const modelById = db.prepare('SELECT id,kind,label,vendor,model_type AS modelType,active FROM provisioning_models WHERE id=?');
  const existingAsset = db.prepare('SELECT id FROM provisioning_assets WHERE kind=? AND value=?');
  const existingSerial = db.prepare('SELECT id FROM provisioning_assets WHERE serial=?');
  const getAsset = db.prepare('SELECT ' + assetsProjection + ' FROM provisioning_assets a WHERE a.id=?');
  const insertModel = db.prepare('INSERT INTO provisioning_models VALUES (?,?,?,?,?,?)');
  const insertPool = db.prepare(`
    INSERT INTO provisioning_pools (id,kind,label,site,dnn,prefix,start_value,end_value,range_start,range_end,size)
    VALUES (?,?,?,?,?,?,?,?,?,?,?)
  `);
  const insertAsset = db.prepare(`
    INSERT INTO provisioning_assets (id,kind,value,status,site,dnn,pool_id,model_id,serial,note,created_at,updated_at)
    VALUES (:id,:kind,:value,:status,:site,:dnn,:poolId,:modelId,:serial,:note,:at,:at)
  `);
  const getPool = db.prepare('SELECT ' + poolProjection + ' FROM provisioning_pools WHERE id=?');
  const getManufacturing = db.prepare('SELECT ' + manufacturingProjection + ' FROM provisioning_manufacturing WHERE id=?');

  function transact(work) {
    db.exec('BEGIN IMMEDIATE');
    try {
      const result = work();
      db.exec('COMMIT');
      return result;
    } catch (error) {
      db.exec('ROLLBACK');
      throw error;
    }
  }

  function enqueueAsset(data, id = randomUUID()) {
    insertAsset.run({ dnn: null, poolId: null, modelId: null, serial: null, note: '', ...data, id, at: currentTime() });
    return getAsset.get(id);
  }

  function makePool(id, kind, name, siteId, dnnValue, range, assetPrefix) {
    insertPool.run(id, kind, name, siteId, dnnValue, range.prefix, range.start, range.end, range.rangeStart, range.rangeEnd, range.size);
    for (const [index, value] of range.values.entries()) {
      enqueueAsset({ kind, value, status: 'available', site: siteId, dnn: dnnValue, poolId: id },
        assetPrefix ? assetPrefix + String(index + 1).padStart(2, '0') : undefined);
    }
    return getPool.get(id);
  }

  transact(() => {
    if (modelById.get(defaults.device)) {
      const renameModel = db.prepare(`UPDATE OR IGNORE provisioning_models SET label=?, vendor=? WHERE id=? AND label=? AND vendor='LAB 제작사'`);
      renameModel.run(defaultLabels.terminal, defaultLabels.vendor, defaults.device, '시험 단말 A');
      renameModel.run(defaultLabels.sim, defaultLabels.vendor, defaults.sim, '시험 USIM A');
      const renamePool = db.prepare('UPDATE provisioning_pools SET label=? WHERE id=? AND label=?');
      renamePool.run(defaultLabels.number, 'LAB-POOL-NUM', '시험 번호 대역');
      renamePool.run(defaultLabels.ip, 'LAB-POOL-IP', '시험 IPv4 대역');
      return;
    }
    insertModel.run(defaults.device, 'device', defaultLabels.terminal, defaultLabels.vendor, 'terminal', 1);
    insertModel.run(defaults.sim, 'sim', defaultLabels.sim, defaultLabels.vendor, 'usim', 1);
    for (let index = 1; index <= 4; index++) {
      const key = String(index).padStart(2, '0');
      enqueueAsset({
        kind: 'device', value: 'LAB-TERM-' + key, serial: 'LAB-SERIAL-' + key, status: 'available',
        site: 'LAB-A', modelId: defaults.device,
      }, 'LAB-DEV-' + key);
      enqueueAsset({
        kind: 'sim', value: 'LAB-ICCID-' + key, status: 'available', site: 'LAB-A', modelId: defaults.sim,
      }, 'LAB-SIM-' + key);
    }
    makePool('LAB-POOL-NUM', 'number', defaultLabels.number, 'LAB-A', 'lab.default', validateNumberPool('LAB-MDN-0001', 8), 'LAB-NUM-');
    makePool('LAB-POOL-IP', 'ip', defaultLabels.ip, 'LAB-A', 'lab.default', validateIpPool('192.0.2.0/29'), 'LAB-IP-');
  });

  function readModel(id, kind) {
    const model = typeof id === 'string' && modelById.get(id);
    if (!model || model.kind !== kind || !model.active) invalid('해당 유형의 활성 시험 모델을 선택하세요.');
    return model;
  }

  function saveModel(input, id) {
    object(input, ['kind', 'label', 'vendor', 'modelType', 'active']);
    return transact(() => {
      const previous = id ? modelById.get(id) : null;
      if (id && !previous) notFound('시험 모델을 찾을 수 없습니다.');
      const kind = input.kind ?? previous?.kind ?? 'device';
      if (!modelKinds.has(kind) || (previous && kind !== previous.kind)) invalid('단말 또는 SIM 모델 유형을 확인하세요.');
      const type = input.modelType ?? previous?.modelType ?? modelTypes[kind][0];
      if (!modelTypes[kind].includes(type)) invalid('해당 종류의 모델 분류를 선택하세요.');
      const name = label(input.label ?? previous?.label, '시험 모델명');
      const vendor = label(input.vendor ?? previous?.vendor, '시험 제조사');
      if (input.active !== undefined && typeof input.active !== 'boolean') invalid('모델 활성 상태를 확인하세요.');
      const active = input.active === undefined ? previous?.active ?? 1 : Number(input.active);
      const duplicate = db.prepare('SELECT id FROM provisioning_models WHERE kind=? AND label=? AND vendor=?').get(kind,name,vendor);
      if (duplicate && duplicate.id !== id) conflict('같은 제조사와 이름의 모델이 이미 등록됐습니다.');
      if (previous) {
        db.prepare('UPDATE provisioning_models SET label=?,vendor=?,model_type=?,active=? WHERE id=?').run(name, vendor, type, active, id);
      } else {
        id = randomUUID();
        insertModel.run(id, kind, name, vendor, type, active);
      }
      const model = modelById.get(id);
      return { ...model, active: Boolean(model.active) };
    });
  }

  function createPool(input) {
    object(input, ['kind', 'label', 'site', 'dnn', 'cidr', 'start', 'end', 'size']);
    const { kind } = input;
    if (kind !== 'number' && kind !== 'ip') invalid('번호 또는 IPv4 풀을 선택하세요.');
    if (kind === 'number' && (input.cidr !== undefined || input.end !== undefined) ||
        kind === 'ip' && input.size !== undefined) {
      invalid('번호에는 수량, IP에는 접두어와 선택 범위를 입력하세요.');
    }
    const name = label(input.label, '시험 풀 이름');
    const siteId = site(input.site);
    const dnnValue = dnn(input.dnn);
    const range = kind === 'ip' ? validateIpPool(input.cidr, input.start, input.end) : validateNumberPool(input.start, input.size);
    return transact(() => {
      const overlap = db.prepare(`
        SELECT id FROM provisioning_pools WHERE kind=? AND (?='ip' OR prefix=?)
          AND range_start<=? AND range_end>=?
      `).get(kind, kind, range.prefix, range.rangeEnd, range.rangeStart);
      if (overlap) conflict('이미 등록된 시험 풀과 범위가 겹칩니다.');
      return makePool(randomUUID(), kind, name, siteId, dnnValue, range);
    });
  }

  function stagedData(kind, input) {
    if (!modelKinds.has(kind)) invalid('단말 또는 SIM 자원을 선택하세요.');
    if (typeof input.value !== 'string' || !assetIdPatterns[kind].test(input.value)) {
      invalid(kind === 'sim' ? 'SIM 식별자는 LAB-ICCID-01 형식을 사용하세요.' : '단말 식별자는 LAB-TERM-01 형식을 사용하세요.');
    }
    const hasSerial = input.serial !== undefined && input.serial !== '';
    if (hasSerial && (kind === 'sim' || typeof input.serial !== 'string' || !serialPattern.test(input.serial))) {
      invalid('시험 단말의 시리얼은 LAB-SERIAL-01 형식을 사용하세요. SIM은 비워두세요.');
    }
    const modelId = readModel(input.modelId ?? defaults[kind], kind).id;
    const serial = input.serial || null;
    if (existingAsset.get(kind, input.value)) conflict('같은 시험 식별자가 이미 등록됐습니다.');
    if (serial && existingSerial.get(serial)) conflict('같은 시험 시리얼이 이미 등록됐습니다.');
    return {
      kind, value: input.value, status: 'pending', modelId, serial,
      site: site(input.site), note: label(input.note, '메모', { empty: true, limit: 120 }),
    };
  }

  function createAsset(input) {
    object(input, ['kind', 'value', 'modelId', 'site', 'serial', 'note']);
    return transact(() => enqueueAsset(stagedData(input.kind, input)));
  }

  function importAssets(input) {
    object(input, ['kind', 'csv', 'validateOnly']);
    if (!modelKinds.has(input.kind)) invalid('단말 또는 SIM 자원을 선택하세요.');
    if (input.validateOnly !== undefined && typeof input.validateOnly !== 'boolean') invalid('CSV 검증 옵션을 확인하세요.');
    const rows = importRows(input.csv);
    return transact(() => {
      const values = new Set();
      const serials = new Set();
      const validated = rows.map((row, index) => {
        try {
          const data = stagedData(input.kind, row);
          if (values.has(data.value) || (data.serial && serials.has(data.serial))) conflict('파일에 중복 식별자가 있습니다.');
          values.add(data.value);
          if (data.serial) serials.add(data.serial);
          return data;
        } catch (error) {
          if (error instanceof RequestError) throw new RequestError(error.status, 'CSV ' + (index + 2) + '행 · ' + error.message);
          throw error;
        }
      });
      if (input.validateOnly) return { valid: true, count: validated.length, assets: validated };
      return { valid: true, count: validated.length, assets: validated.map(data => enqueueAsset(data)) };
    });
  }

  function reviewAssets(ids, input) {
    object(input, ['decision', 'note', 'ids']);
    const states = { approve: 'available', reject: 'rejected' };
    if (!Object.hasOwn(states, input.decision)) invalid('승인 또는 반려를 선택하세요.');
    const note = label(input.note, '검토 메모', { empty: true, limit: 120 });
    if (!Array.isArray(ids) || !ids.length || ids.length > csvMaxRows ||
        new Set(ids).size !== ids.length || ids.some(id => typeof id !== 'string' || !/^[A-Za-z0-9-]{1,80}$/.test(id))) {
      invalid('승인 또는 반려할 시험 자원 ID를 1–100개 선택하세요.');
    }
    return transact(() => {
      const review = db.prepare("UPDATE provisioning_assets SET status=?,review_note=?,updated_at=? WHERE id=? AND status='pending'");
      return ids.map(id => {
        const asset = getAsset.get(id);
        if (!asset) notFound('검토할 시험 자원을 찾을 수 없습니다.');
        if (!modelKinds.has(asset.kind) || asset.status !== 'pending') conflict('등록 승인 대기 중인 단말 또는 SIM만 검토할 수 있습니다.');
        if (input.decision === 'approve') readModel(asset.modelId, asset.kind);
        review.run(states[input.decision], note, currentTime(), id);
        return getAsset.get(id);
      });
    });
  }

  function manufacture(input) {
    object(input, ['modelId', 'site', 'count', 'note']);
    return transact(() => {
      const model = readModel(input.modelId ?? defaults.sim, 'sim');
      const id = randomUUID();
      const at = currentTime();
      db.prepare("INSERT INTO provisioning_manufacturing VALUES (?,?,?,?,'draft',?,?,?)")
        .run(id, model.id, site(input.site), integer(input.count, 1, 50, '시험 제작 수량'),
          label(input.note, '메모', { empty: true, limit: 120 }), at, at);
      return getManufacturing.get(id);
    });
  }

  function generatedSimValues(item) {
    const shortId = item.id.replaceAll('-', '').slice(0, 18).toUpperCase();
    return Array.from({ length: item.count }, (_, index) =>
      'LAB-ICCID-MFG-' + shortId + '-' + String(index + 1).padStart(2, '0')
    );
  }

  function transitionManufacturing(id, input) {
    object(input, ['action']);
    if (!['submit', 'complete', 'cancel'].includes(input.action)) invalid('제작 요청 작업을 확인하세요.');
    return transact(() => {
      const item = getManufacturing.get(id);
      if (!item) notFound('시험 SIM 제작 요청을 찾을 수 없습니다.');
      const transitions = { draft: { submit: 'submitted', cancel: 'cancelled' }, submitted: { complete: 'completed', cancel: 'cancelled' } };
      const next = transitions[item.status]?.[input.action];
      if (!next || typeof next !== 'string') conflict('현재 제작 상태에서 이 작업을 수행할 수 없습니다.');
      if (next === 'submitted') readModel(item.modelId, 'sim');
      if (next === 'completed') {
        for (const value of generatedSimValues(item)) {
          enqueueAsset(stagedData('sim', { value, modelId: item.modelId, site: item.site }));
        }
      }
      db.prepare('UPDATE provisioning_manufacturing SET status=?,updated_at=? WHERE id=?').run(next, currentTime(), id);
      return getManufacturing.get(id);
    });
  }

  function listAssets() {
    const reservationTable = db.prepare("SELECT 1 FROM sqlite_master WHERE type='table' AND name='provisioning_reservations'").get();
    const join = reservationTable ? 'LEFT JOIN provisioning_reservations r ON r.asset_id=a.id' : '';
    const reservationStatus = reservationTable ? "WHEN r.job_id IS NOT NULL THEN 'reserved' WHEN r.subscription_id IS NOT NULL THEN 'allocated'" : '';
    return db.prepare(`
      SELECT ${assetsProjection},
        CASE WHEN a.status<>'available' THEN 'unavailable' ${reservationStatus} ELSE 'free' END AS occupancy
      FROM provisioning_assets a ${join} ORDER BY a.kind,a.value
    `).all();
  }

  function listResources() {
    const assets = listAssets();
    const counts = new Map();
    for (const asset of assets) {
      if (!asset.poolId) continue;
      if (!counts.has(asset.poolId)) counts.set(asset.poolId, { free: 0, reserved: 0, allocated: 0, unavailable: 0 });
      counts.get(asset.poolId)[asset.occupancy]++;
    }
    return {
      assets,
      models: db.prepare('SELECT id,kind,label,vendor,model_type AS modelType,active FROM provisioning_models ORDER BY kind,label')
        .all().map(model => ({ ...model, active: Boolean(model.active) })),
      pools: db.prepare('SELECT ' + poolProjection + ' FROM provisioning_pools ORDER BY kind,start_value')
        .all().map(pool => ({ ...pool, counts: counts.get(pool.id) ?? { free: 0, reserved: 0, allocated: 0, unavailable: 0 } })),
      manufacturing: db.prepare('SELECT ' + manufacturingProjection + ' FROM provisioning_manufacturing ORDER BY created_at DESC,id').all(),
    };
  }

  async function handle(req, res, path) {
    const model = /^\/api\/provisioning\/models\/([A-Za-z0-9-]{1,80})$/.exec(path)?.[1];
    const review = /^\/api\/provisioning\/resources\/([A-Za-z0-9-]{1,80})\/review$/.exec(path)?.[1];
    const template = /^\/api\/provisioning\/resources\/template\/(device|sim)$/.exec(path)?.[1];
    const transition = /^\/api\/provisioning\/manufacturing\/([A-Za-z0-9-]{1,80})\/transition$/.exec(path)?.[1];
    const inputFile = /^\/api\/provisioning\/manufacturing\/([A-Za-z0-9-]{1,80})\/input$/.exec(path)?.[1];
    if (req.method === 'GET' && path === root + '/resources') {
      sendJson(res, 200, listResources());
    } else if (req.method === 'POST' && path === root + '/models') {
      sendJson(res, 201, { model: saveModel(await readJson(req)) });
    } else if (req.method === 'PUT' && model) {
      sendJson(res, 200, { model: saveModel(await readJson(req), model) });
    } else if (req.method === 'DELETE' && model) {
      sendJson(res, 200, { model: saveModel({ active: false }, model) });
    } else if (req.method === 'POST' && path === root + '/pools') {
      sendJson(res, 201, { pool: createPool(await readJson(req)) });
    } else if (req.method === 'POST' && path === root + '/resources') {
      sendJson(res, 201, { asset: createAsset(await readJson(req)) });
    } else if (req.method === 'POST' && path === root + '/resources/import') {
      const input = await readJson(req, 20000);
      sendJson(res, input?.validateOnly ? 200 : 201, importAssets(input));
    } else if (req.method === 'POST' && review) {
      const [asset] = reviewAssets([review], await readJson(req));
      sendJson(res, 200, { asset });
    } else if (req.method === 'POST' && path === root + '/resources/review') {
      const input = await readJson(req);
      sendJson(res, 200, { assets: reviewAssets(input?.ids, input) });
    } else if (req.method === 'GET' && template) {
      const example = template === 'device' ? ['LAB-TERM-EXAMPLE', defaults.device, 'LAB-A', 'LAB-SERIAL-EXAMPLE']
        : ['LAB-ICCID-EXAMPLE', defaults.sim, 'LAB-A', ''];
      writeCsv(res, template + '-lab-template.csv', csvHeader.split(','), [example]);
    } else if (req.method === 'GET' && path === root + '/resources/export') {
      const kind = new URL(req.url, 'http://localhost').searchParams.get('kind');
      if (kind && !kinds.has(kind)) invalid('내보낼 시험 자원 유형을 확인하세요.');
      writeCsv(res, 'provisioning-lab-assets.csv', ['kind', 'value', 'modelId', 'site', 'serial', 'status', 'occupancy'], listAssets()
        .filter(asset => !kind || asset.kind === kind)
        .map(asset => [asset.kind, asset.value, asset.modelId, asset.site, asset.serial, asset.status, asset.occupancy]));
    } else if (req.method === 'POST' && path === root + '/manufacturing') {
      sendJson(res, 201, { item: manufacture(await readJson(req)) });
    } else if (req.method === 'POST' && transition) {
      sendJson(res, 200, { item: transitionManufacturing(transition, await readJson(req)) });
    } else if (req.method === 'GET' && inputFile) {
      const item = getManufacturing.get(inputFile);
      if (!item) notFound('시험 SIM 제작 요청을 찾을 수 없습니다.');
      if (item.status !== 'submitted' && item.status !== 'completed') conflict('확정된 시험 제작 요청의 Input만 내보낼 수 있습니다.');
      writeManufacturingCsv(res, item.id, item.modelId, item.site, generatedSimValues(item));
    } else if (req.method === 'GET' && path === root + '/manufacturing/template') {
      writeManufacturingCsv(res, 'LAB-EXAMPLE', defaults.sim, 'LAB-A', ['LAB-ICCID-EXAMPLE']);
    } else {
      return false;
    }
    return true;
  }

  return { handle, listResources };
}

function writeManufacturingCsv(res, id, modelId, siteId, values) {
  writeCsv(res, 'sim-lab-input.csv', ['contract_version', 'dataset', 'manufacturing_id', 'model_id', 'site', 'lab_iccid'],
    values.map(value => ['1', 'lab', id, modelId, siteId, value]));
}
