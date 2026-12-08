import { isIP } from 'node:net';

const protocolTemplates = [
  ['emulator-http', '시험 에뮬레이터 (HTTP / JSON)', 'Collector → 시험 데이터', '불필요', 3001, '/snapshot', '시험 수집 구현', '클라우드 내부의 고정 HTTP 시험 엔드포인트'],
  ['rest-https', 'REST / HTTPS', 'Collector → 장비 또는 EMS', '대상 API 제공 시 불필요', 443, '', '설정만 저장', 'OpenAPI 또는 버전별 API 명세, 읽기 계정, CA, 오류 및 페이지 처리 규칙'],
  ['redfish', 'Redfish / HTTPS', 'Collector → 서버 BMC', '운영체제 에이전트 불필요', 443, '/redfish/v1/', '설정만 저장', 'BMC 주소, 지원 스키마/버전, 읽기 전용 계정 및 인증서. 온도, 팬, 전원, 하드웨어 상태'],
  ['agent-https', 'Host Agent / HTTPS', '호스트 Agent → 수신기', '서버 OS에 설치 필요', 443, '/v1/telemetry', '설정만 저장', '승인된 호스트, 지원 OS·권한, 개별 등록/폐기, mTLS, 데이터 형식 및 전송 재시도'],
  ['snmp-v3', 'SNMPv3 authPriv', 'Collector → 장비', '장비 SNMP 기능 사용', 161, '', '설정만 저장', '벤더 MIB/OID, 읽기 범위, 인증/암호 방식, counter discontinuity와 trap 정의'],
  ['syslog-tls', 'Syslog / TLS', '장비 또는 서버 → 수신기', 'Syslog 송신 기능 사용', 6514, '', '설정만 저장', '송신 설정, 인증서, RFC 5424 또는 제조사 원문 예제, 등급·발생·해제 매핑'],
  ['sftp', 'SFTP / 파일', 'Collector → 파일 서버', '파일 생성 서비스 필요', 22, '/', '설정만 저장', '서버 공개키, 승인된 폴더, CSV/JSON/XML 스키마, 파일 완료 및 중복 처리 규칙'],
  ['virtualization-api', '가상화 API / HTTPS', 'Collector → 가상화 관리 서버', '게스트 Agent 선택', 443, '', '설정만 저장', '제품/버전과 관리 API, 읽기 범위, 호스트·VM 식별자 및 이동 이벤트'],
  ['probe-https', 'HTTPS 품질 Probe', 'Probe → 허용된 서비스', '승인된 측정 지점에 Probe 필요', 443, '', '설정만 저장', '측정 위치·목표 URL, 허용 시간대, RTT/손실 정의, 측정 간격 및 부하 상한'],
];

const bodyLimit = 4096;
const profileKeys = new Set(['protocol', 'host', 'port', 'path', 'intervalSeconds', 'timeoutMs', 'credentialRef', 'enabled', 'revision']);
const catalog = labProtocols => protocolTemplates.map(([id, label, direction, agent, defaultPort, defaultPath, implementation, requirements]) => ({
  id, label, direction, agent,
  defaultPort: labProtocols[id]?.port ?? defaultPort,
  defaultPath: labProtocols[id]?.path ?? defaultPath,
  defaultHost: labProtocols[id] ? '127.0.0.1' : '',
  defaultCredentialRef: labProtocols[id]?.credentialRef ?? '',
  labActive: Boolean(labProtocols[id]),
  implementation: labProtocols[id] ? '시험 수집 구현' : implementation,
  requirements,
  hostRequired: true,
  pathRequired: !['snmp-v3', 'syslog-tls'].includes(id),
}));

class RequestError extends Error {
  constructor(status, message) {
    super(message);
    this.status = status;
  }
}

function profileFrom(value, protocols, emulatorPort) {
  if (!value || typeof value !== 'object' || Array.isArray(value) || Object.keys(value).some(key => !profileKeys.has(key))) {
    throw new RequestError(400, '지원하는 프로필 필드만 JSON 객체로 보내주세요.');
  }
  const { protocol, host, port, path, intervalSeconds, timeoutMs, enabled, revision } = value;
  const credentialRef = value.credentialRef ?? '';
  const schema = protocols.find(item => item.id === protocol);
  if (!schema) throw new RequestError(400, '지원하는 프로토콜을 선택하세요.');
  if (typeof host !== 'string' || !host.length || host.length > 253 || !validHost(host)) {
    throw new RequestError(400, '호스트에는 DNS 이름 또는 IP 주소를 입력하세요.');
  }
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new RequestError(400, '포트는 1–65535 범위의 정수여야 합니다.');
  }
  if (typeof path !== 'string' || path.length > 250 ||
      (schema.pathRequired && !path) ||
      (path && (!/^\/(?!\/)[A-Za-z0-9_./~-]*$/.test(path) || path.split('/').some(segment => segment === '..' || segment === '.'))) ||
      (!schema.pathRequired && path)) {
    throw new RequestError(400, '경로가 필요한 프로토콜에는 /로 시작하는 경로를 입력하세요. 쿼리·조각·상대 경로는 사용할 수 없습니다.');
  }
  if (!Number.isInteger(intervalSeconds) || intervalSeconds < 5 || intervalSeconds > 86400) {
    throw new RequestError(400, '주기는 5–86400초 범위의 정수여야 합니다.');
  }
  if (!Number.isInteger(timeoutMs) || timeoutMs < 100 || timeoutMs > 60000 || timeoutMs >= intervalSeconds * 1000) {
    throw new RequestError(400, '타임아웃은 100–60000ms 범위이며 수집 주기보다 짧아야 합니다.');
  }
  if (typeof credentialRef !== 'string' || !/^[A-Za-z0-9._:/-]{0,96}$/.test(credentialRef)) {
    throw new RequestError(400, '자격증명은 96자 이내의 참조명으로 지정하세요.');
  }
  if (typeof enabled !== 'boolean' || !Number.isSafeInteger(revision) || revision < 0) {
    throw new RequestError(400, '활성 상태와 프로필 버전을 확인하세요.');
  }
  if (protocol === 'emulator-http' && (host !== '127.0.0.1' || port !== emulatorPort || path !== '/snapshot' || credentialRef)) {
    throw new RequestError(400, '시험 에뮬레이터에는 기본 호스트, 포트와 경로를 사용하세요. 자격증명은 필요하지 않습니다.');
  }
  return { protocol, host, port, path, intervalSeconds, timeoutMs, credentialRef, enabled, revision };
}

function validHost(host) {
  if (isIP(host)) return true;
  return host.replace(/\.$/, '').split('.').every(label => /^[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?$/i.test(label));
}

function isSameOrigin(req) {
  const site = req.headers['sec-fetch-site'];
  const origin = req.headers.origin;
  if (site && site !== 'same-origin') return false;
  if (!origin) return !site;
  try {
    const url = new URL(origin);
    if (url.origin !== origin || !['http:', 'https:'].includes(url.protocol)) return false;
    return url.host === req.headers.host || site === 'same-origin';
  } catch {
    return false;
  }
}

async function readJson(req) {
  if (!/^application\/json(?:\s*;\s*charset\s*=\s*utf-8)?$/i.test(req.headers['content-type'] ?? '')) {
    throw new RequestError(415, 'Content-Type을 application/json으로 지정하세요.');
  }
  if (Number(req.headers['content-length']) > bodyLimit) throw new RequestError(413, '프로필 JSON의 크기 제한을 초과했습니다.');
  const chunks = [];
  let size = 0;
  for await (const chunk of req.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > bodyLimit) throw new RequestError(413, '프로필 JSON의 크기 제한을 초과했습니다.');
    chunks.push(chunk);
  }
  try {
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    throw new RequestError(400, '유효한 JSON을 입력하세요.');
  }
}

function sendJson(res, status, data, headers = {}) {
  res.writeHead(status, {
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
    'Cross-Origin-Resource-Policy': 'same-origin',
    'Content-Type': 'application/json; charset=utf-8',
    ...headers,
  }).end(JSON.stringify(data, null, 2));
}

export function createConnectionAdmin(database, labProtocols, runCollection) {
  const emulatorPort = labProtocols['emulator-http'].port;
  const protocols = catalog(labProtocols);
  const pendingTests = new Set();
  database.exec(`
    CREATE TABLE IF NOT EXISTS connection_profiles (
      server_id TEXT PRIMARY KEY,
      revision INTEGER NOT NULL CHECK (revision > 0),
      body TEXT NOT NULL CHECK (json_valid(body)),
      updated_at TEXT NOT NULL
    );
    CREATE TABLE IF NOT EXISTS connection_results (
      server_id TEXT NOT NULL,
      kind TEXT NOT NULL CHECK (kind IN ('collection', 'test')),
      revision INTEGER NOT NULL,
      body TEXT NOT NULL CHECK (json_valid(body)),
      PRIMARY KEY (server_id, kind)
    );
  `);
  const results = database.prepare('SELECT * FROM connection_results');
  const saveResult = database.prepare(`
    INSERT INTO connection_results (server_id, kind, revision, body) VALUES (?, ?, ?, ?)
    ON CONFLICT(server_id, kind) DO UPDATE SET revision = excluded.revision, body = excluded.body
    WHERE excluded.revision >= connection_results.revision
  `);
  const readRevision = database.prepare('SELECT revision FROM connection_profiles WHERE server_id = ?');
  const rows = database.prepare('SELECT * FROM connection_profiles');
  const update = database.prepare(`
    UPDATE connection_profiles SET revision = revision + 1, body = ?, updated_at = ?
    WHERE server_id = ? AND revision = ?
  `);
  const insert = database.prepare(`
    INSERT INTO connection_profiles (server_id, revision, body, updated_at) VALUES (?, 1, ?, ?)
    ON CONFLICT(server_id) DO NOTHING
  `);

  function profilesFor(assets) {
    const saved = new Map(rows.all().map(row => [row.server_id, row]));
    const checks = new Map(results.all().map(row => [row.server_id + '/' + row.kind, row]));
    function check(serverId, revision, kind) {
      const row = checks.get(serverId + '/' + kind);
      return row?.revision === revision ? JSON.parse(row.body) : null;
    }
    return assets.filter(asset => /^SRV-\d{2,}$/.test(asset.id) && asset.rack !== null).map(asset => {
      const row = saved.get(asset.id);
      const config = row ? JSON.parse(row.body) : {
        protocol: 'emulator-http',
        host: '127.0.0.1',
        port: emulatorPort,
        path: '/snapshot',
        intervalSeconds: 15,
        timeoutMs: 3000,
        credentialRef: '',
        enabled: true,
      };
      if (config.protocol === 'emulator-http') config.port = emulatorPort;
      const revision = row?.revision ?? 0;
      return {
        serverId: asset.id, rack: asset.rack, ...config, revision,
        updatedAt: row?.updated_at ?? null,
        status: !config.enabled ? 'disabled' : labProtocols[config.protocol] ? 'lab-active' : 'configured',
        collection: check(asset.id, revision, 'collection'),
        test: check(asset.id, revision, 'test'),
      };
    });
  }

  function recordResult(profile, kind, result) {
    if ((readRevision.get(profile.serverId)?.revision ?? 0) !== profile.revision) return false;
    saveResult.run(profile.serverId, kind, profile.revision, JSON.stringify(result));
    return true;
  }

  async function handle(req, res, path, getAssets) {
    const base = '/api/admin/profiles';
    const match = /^\/api\/admin\/profiles\/(SRV-\d{2,})(\/test)?$/.exec(path);
    const target = match?.[1];
    const isTest = Boolean(match?.[2]);
    if (path !== base && path !== base + '/export' && !target) return false;
    try {
      if (req.method === 'GET' && path === base) {
        sendJson(res, 200, { protocols, profiles: profilesFor(getAssets()) });
      } else if (req.method === 'GET' && path === base + '/export') {
        const profiles = profilesFor(getAssets()).map(({ rack, status, collection, test, ...profile }) => profile);
        sendJson(res, 200, { schemaVersion: 1, dataset: 'lab', profiles }, {
          'Content-Disposition': 'attachment; filename="smartship-connection-profiles.json"',
        });
      } else if (req.method === 'POST' && isTest) {
        if (!isSameOrigin(req)) throw new RequestError(403, '같은 출처의 관리자 화면에서 테스트하세요.');
        const profile = profilesFor(getAssets()).find(item => item.serverId === target);
        if (!profile) throw new RequestError(404, '서버 인벤토리에서 대상 장비를 찾을 수 없습니다.');
        const payload = await readJson(req);
        if (!payload || Object.keys(payload).length !== 1 || !Number.isSafeInteger(payload.revision)) {
          throw new RequestError(400, '테스트할 저장 프로필 버전을 지정하세요.');
        }
        if (payload.revision !== profile.revision || (readRevision.get(target)?.revision ?? 0) !== profile.revision) {
          throw new RequestError(409, '프로필이 변경됐습니다. 최신 설정을 불러와 다시 테스트하세요.');
        }
        if (profile.status !== 'lab-active') throw new RequestError(422, '활성화된 시험 연동 프로필만 테스트할 수 있습니다.');
        if (pendingTests.has(target)) throw new RequestError(409, '이 서버의 연결 테스트가 진행 중입니다.');
        pendingTests.add(target);
        try {
          const { result: test } = await runCollection(profile);
          if (!recordResult(profile, 'test', test)) {
            throw new RequestError(409, '테스트 중 프로필이 변경됐습니다. 최신 설정으로 다시 테스트하세요.');
          }
          sendJson(res, 200, { test, profile: profilesFor(getAssets()).find(item => item.serverId === target) });
        } finally {
          pendingTests.delete(target);
        }
      } else if (req.method === 'PUT' && target && !isTest) {
        if (!isSameOrigin(req)) throw new RequestError(403, '같은 출처의 관리자 화면에서 저장하세요.');
        if (!profilesFor(getAssets()).some(profile => profile.serverId === target)) {
          throw new RequestError(404, '서버 인벤토리에서 대상 장비를 찾을 수 없습니다.');
        }
        const { revision, ...config } = profileFrom(await readJson(req), protocols, emulatorPort);
        const body = JSON.stringify(config);
        const now = new Date().toISOString();
        const result = revision ? update.run(body, now, target, revision) : insert.run(target, body, now);
        if (!result.changes) throw new RequestError(409, '다른 곳에서 프로필이 변경됐습니다. 새로고침 후 다시 저장하세요.');
        sendJson(res, 200, { profile: profilesFor(getAssets()).find(profile => profile.serverId === target) });
      } else {
        sendJson(res, 405, { error: '지원하지 않는 요청 방식입니다.' }, { Allow: isTest ? 'POST' : target ? 'PUT' : 'GET' });
      }
    } catch (error) {
      req.resume();
      if (error instanceof RequestError) sendJson(res, error.status, { error: error.message });
      else {
        console.error('Connection profile request failed:', error.message);
        sendJson(res, 500, { error: '프로필 처리 중 오류가 발생했습니다.' });
      }
    }
    return true;
  }
  return { handle, profilesFor, recordResult };
}
