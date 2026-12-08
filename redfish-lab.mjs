import { randomBytes, timingSafeEqual } from 'node:crypto';
import { createServer, request } from 'node:https';
import { getLabTls } from './lab-tls.mjs';

export const REDFISH_DEFAULT_PORT = 3002;
export const REDFISH_SYSTEMS_PATH = '/redfish/v1/Systems';
export const REDFISH_CREDENTIAL_REF = 'lab/redfish';

const systemIdPattern = /^SRV-\d{2,}$/;
const memberPattern = /^\/redfish\/v1\/Systems\/(SRV-\d{2,})$/;
const labHosts = new Set(['127.0.0.1', 'localhost']);
const bodyLimit = 16384;
const redfishHealth = { normal: 'OK', warning: 'Warning', critical: 'Critical' };

export class RedfishCollectionError extends Error {
  constructor(code, message, status) {
    super(message);
    this.name = 'RedfishCollectionError';
    this.code = code;
    this.status = status;
  }
}

function respond(response, status, value, headers = {}) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'OData-Version': '4.0',
    ...headers,
  }).end(JSON.stringify(value));
}

function errorBody(code, message) {
  return { error: { code: 'Base.1.0.' + code, message } };
}

function createSystem(asset) {
  const path = REDFISH_SYSTEMS_PATH + '/' + asset.id;
  const number = Number(asset.id.slice(4));
  const health = redfishHealth[asset.state];
  return {
    '@odata.type': '#ComputerSystem.v1_20_0.ComputerSystem',
    '@odata.id': path,
    Id: asset.id,
    Name: 'IN-NetDeck Lab Computer System ' + asset.id,
    SystemType: 'Physical',
    Manufacturer: 'IN-NetDeck Lab Emulator',
    Model: 'Lab-Rack-2U',
    PowerState: health ? 'On' : undefined,
    Status: { State: health ? 'Enabled' : 'UnavailableOffline', Health: health },
    ProcessorSummary: { Count: number % 2 === 0 ? 2 : 1 },
    MemorySummary: { TotalSystemMemoryGiB: number % 2 === 0 ? 128 : 64 },
  };
}

function hasValidAuthorization(incoming, expected) {
  const actual = Buffer.from(incoming ?? '');
  return actual.length === expected.length && timingSafeEqual(actual, expected);
}

function responseError(status) {
  if (status === 401 || status === 403) {
    return new RedfishCollectionError('auth-error', 'Redfish 자격증명 인증 실패', status);
  }
  if (status === 404) {
    return new RedfishCollectionError('not-found', 'Redfish 시스템 리소스 없음', status);
  }
  return new RedfishCollectionError('http-error', 'Redfish 응답 오류 (HTTP ' + status + ')', status);
}

function getComputerSystem({ port, path, ca, authorization, signal }) {
  return new Promise((resolve, reject) => {
    const operation = request({
      hostname: '127.0.0.1',
      port,
      path,
      method: 'GET',
      agent: false,
      ca,
      rejectUnauthorized: true,
      signal,
      headers: {
        Accept: 'application/json',
        ...(authorization ? { Authorization: authorization } : {}),
      },
    }, response => {
      response.on('error', reject);
      if (response.statusCode !== 200) {
        response.resume();
        reject(responseError(response.statusCode));
        return;
      }
      if (!/^application\/json\b/i.test(response.headers['content-type'] ?? '')) {
        response.resume();
        reject(new RedfishCollectionError('invalid-response', 'Redfish JSON 응답 형식 오류'));
        return;
      }
      const chunks = [];
      let size = 0;
      response.on('data', chunk => {
        size += chunk.length;
        if (size > bodyLimit) {
          const error = new RedfishCollectionError('invalid-response', 'Redfish 응답 크기 제한 초과');
          reject(error);
          operation.destroy(error);
          return;
        }
        chunks.push(chunk);
      });
      response.on('end', () => {
        try {
          resolve(JSON.parse(Buffer.concat(chunks).toString('utf8')));
        } catch {
          reject(new RedfishCollectionError('invalid-response', 'Redfish JSON 파싱 오류'));
        }
      });
    });
    operation.on('error', reject);
    operation.end();
  });
}

function normalize(system, serverId, path) {
  if (system?.Id !== serverId || system['@odata.id'] !== path ||
    typeof system['@odata.type'] !== 'string' || !system['@odata.type'].startsWith('#ComputerSystem.') ||
    typeof system.Status !== 'object' || system.Status === null) {
    throw new RedfishCollectionError('invalid-response', 'Redfish 시스템 식별자 또는 스키마 오류');
  }
  const { Health: health } = system.Status;
  const { PowerState: powerState } = system;
  const state = powerState === 'Off' ? 'critical'
    : health === 'OK' ? 'normal'
    : health === 'Warning' ? 'warning'
    : health === 'Critical' ? 'critical'
    : 'unknown';
  const memoryGiB = system.MemorySummary?.TotalSystemMemoryGiB;
  const processorCount = system.ProcessorSummary?.Count;
  return {
    state,
    hardware: {
      health: typeof health === 'string' ? health : null,
      powerState: typeof powerState === 'string' ? powerState : null,
      memoryGiB: Number.isFinite(memoryGiB) && memoryGiB >= 0 ? memoryGiB : null,
      processorCount: Number.isInteger(processorCount) && processorCount >= 0 ? processorCount : null,
      model: typeof system.Model === 'string' ? system.Model : null,
    },
  };
}

export async function startRedfishLab({ port = REDFISH_DEFAULT_PORT, getAssets }) {
  if (typeof getAssets !== 'function') throw new Error('A Redfish lab asset source is required');
  const { key, cert, ca } = await getLabTls('redfish');
  const authorization = 'Basic ' + Buffer.from('lab-collector:' + randomBytes(24).toString('hex')).toString('base64');
  const expected = Buffer.from(authorization);
  const server = createServer({ key, cert, minVersion: 'TLSv1.2' }, async (req, res) => {
    try {
      if (!hasValidAuthorization(req.headers.authorization, expected)) {
        respond(res, 401, errorBody('NoValidSession', 'Authentication required.'), {
          'WWW-Authenticate': 'Basic realm="IN-NetDeck Redfish Lab"',
        });
      } else if (req.method !== 'GET') {
        respond(res, 405, errorBody('ActionNotSupported', 'Read-only lab service.'), { Allow: 'GET' });
      } else if (req.url === '/redfish/v1/') {
        respond(res, 200, {
          '@odata.type': '#ServiceRoot.v1_15_0.ServiceRoot',
          '@odata.id': '/redfish/v1/',
          Id: 'RootService',
          Name: 'IN-NetDeck Lab Redfish',
          RedfishVersion: '1.15.0',
          Systems: { '@odata.id': REDFISH_SYSTEMS_PATH },
        });
      } else {
        const assets = (await getAssets()).filter(asset => systemIdPattern.test(asset.id));
        if (req.url === REDFISH_SYSTEMS_PATH) {
          respond(res, 200, {
            '@odata.type': '#ComputerSystemCollection.ComputerSystemCollection',
            '@odata.id': REDFISH_SYSTEMS_PATH,
            Name: 'IN-NetDeck Lab Computer System Collection',
            'Members@odata.count': assets.length,
            Members: assets.map(asset => ({ '@odata.id': REDFISH_SYSTEMS_PATH + '/' + asset.id })),
          });
          return;
        }
        const id = memberPattern.exec(req.url)?.[1];
        const asset = id ? assets.find(item => item.id === id) : null;
        if (asset) respond(res, 200, createSystem(asset));
        else respond(res, 404, errorBody('ResourceMissingAtURI', 'Computer System is not available.'));
      }
    } catch {
      respond(res, 503, errorBody('ServiceTemporarilyUnavailable', 'Lab source is temporarily unavailable.'));
    }
  });

  await new Promise((resolve, reject) => {
    server.once('error', reject);
    server.listen(port, '127.0.0.1', () => {
      server.off('error', reject);
      resolve();
    });
  });
  const listeningPort = server.address().port;

  return {
    port: listeningPort,
    async collect(profile, serverId, signal) {
      const target = REDFISH_SYSTEMS_PATH + '/' + serverId;
      if (profile.protocol !== 'redfish' || !systemIdPattern.test(serverId) ||
          !labHosts.has(profile.host) || profile.port !== listeningPort ||
          (profile.path !== REDFISH_SYSTEMS_PATH && profile.path !== target)) {
        throw new RedfishCollectionError('invalid-config', 'Redfish 시험 프로필의 주소·포트·경로가 일치하지 않습니다.');
      }
      const timeout = AbortSignal.timeout(profile.timeoutMs ?? 3000);
      try {
        const body = await getComputerSystem({
          port: listeningPort,
          path: target,
          ca,
          authorization: profile.credentialRef === REDFISH_CREDENTIAL_REF ? authorization : null,
          signal: signal ? AbortSignal.any([signal, timeout]) : timeout,
        });
        return normalize(body, serverId, target);
      } catch (error) {
        if (error instanceof RedfishCollectionError) throw error;
        if (timeout.aborted || (signal?.aborted && signal.reason?.name === 'TimeoutError')) {
          throw new RedfishCollectionError('timeout', 'Redfish 응답 시간 초과');
        }
        if (signal?.aborted) throw signal.reason;
        if (typeof error.code === 'string' &&
            /CERT|TLS|SSL|SELF_SIGNED|UNABLE_TO_VERIFY_LEAF_SIGNATURE|UNABLE_TO_GET_ISSUER|INVALID_CA/.test(error.code)) {
          throw new RedfishCollectionError('tls-error', 'Redfish 인증서 검증 실패');
        }
        throw new RedfishCollectionError('connection-error', 'Redfish 연결 오류');
      }
    },
    close() {
      return new Promise((resolve, reject) => server.close(error => {
        if (error && error.code !== 'ERR_SERVER_NOT_RUNNING') reject(error);
        else resolve();
      }));
    },
  };
}
