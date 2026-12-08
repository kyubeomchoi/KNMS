import { randomBytes, timingSafeEqual } from 'node:crypto';
import { once } from 'node:events';
import { createServer, request } from 'node:https';
import { setTimeout as delay } from 'node:timers/promises';
import { getLabTls } from './lab-tls.mjs';

const loopback = '127.0.0.1';
const hosts = new Set([loopback, 'localhost']);
const serverIdFormat = /^SRV-\d{2,6}$/;
const states = new Set(['normal', 'warning', 'critical', 'unknown']);
const maxBodyBytes = 16384;
const fieldLimits = { cpu: 100, memory: 100, disk: 100, rxMbps: 1000000, txMbps: 1000000 };

const templates = {
  'rest-https': { path: '/sim/v1/servers', credentialRef: 'sim/rest-https', method: 'GET' },
  'virtualization-api': { path: '/sim/v1/virtualization/hosts', credentialRef: 'sim/virtualization-api', method: 'GET' },
  'probe-https': { path: '/sim/v1/probe', credentialRef: 'sim/probe-https', method: 'HEAD' },
};

function adapterError(code, message) {
  return Object.assign(new Error(message), { code });
}

function sendJson(res, status, body) {
  res.writeHead(status, {
    'Cache-Control': 'no-store',
    'Content-Type': 'application/json; charset=utf-8',
    'X-Content-Type-Options': 'nosniff',
  }).end(JSON.stringify(body));
}

function guestFixtures(asset) {
  if (asset.state === 'unknown') return null;
  const index = Number(asset.id.slice(4));
  const count = index % 3 + 1;
  return Array.from({ length: count }, (_, i) => ({
    id: 'LAB-VM-' + index + '-' + (i + 1),
    state: asset.state === 'critical' || (asset.state === 'warning' && i === 0) ? 'stopped' : 'running',
  }));
}

function createLabService({ key, cert, getAssets, interfaces }) {
  return createServer({ key, cert, minVersion: 'TLSv1.2', requestTimeout: 5000, headersTimeout: 5000 }, async (req, res) => {
    try {
      const entry = interfaces.find(config => req.url.startsWith(config.path + '/'));
      const id = entry ? req.url.slice(entry.path.length + 1) : '';
      if (!entry || !serverIdFormat.test(id)) {
        sendJson(res, 404, { error: 'sim-path' });
        return;
      }
      const supplied = Buffer.from(req.headers.authorization ?? '');
      if (supplied.length !== entry.token.length || !timingSafeEqual(supplied, entry.token)) {
        res.setHeader('WWW-Authenticate', 'Bearer realm="IN-NetDeck SIMUL"');
        sendJson(res, 401, { error: 'sim-auth' });
        return;
      }
      if (req.method !== entry.method) {
        res.setHeader('Allow', entry.method);
        sendJson(res, 405, { error: 'sim-method' });
        return;
      }
      const asset = getAssets().find(item => item.id === id);
      if (!asset) {
        sendJson(res, 404, { error: 'sim-asset' });
        return;
      }
      if (Number.isInteger(asset.simHttpsDelayMs) && asset.simHttpsDelayMs > 0 && asset.simHttpsDelayMs <= 5000) {
        await delay(asset.simHttpsDelayMs, undefined, { ref: false });
        if (res.destroyed) return;
      }

      const observedAt = new Date().toISOString();
      if (entry.protocol === 'probe-https') {
        const available = asset.simProbeAvailable ?? (asset.state !== 'critical');
        if (typeof available !== 'boolean') {
          sendJson(res, 502, { error: 'sim-probe-fixture' });
          return;
        }
        res.writeHead(available ? 204 : 503, {
          'Cache-Control': 'no-store',
          'X-Netdeck-Probe-Target': id,
        }).end();
      } else if (entry.protocol === 'virtualization-api') {
        sendJson(res, 200, {
          schemaVersion: 1, hostId: id, platform: 'SIMUL', state: asset.state, observedAt,
          guests: asset.simVirtualizationGuests ?? guestFixtures(asset),
        });
      } else {
        const telemetry = Object.fromEntries(Object.keys(fieldLimits).map(field => [field, asset[field] ?? null]));
        sendJson(res, 200, { schemaVersion: 1, serverId: id, state: asset.state, observedAt, telemetry });
      }
    } catch {
      if (!res.destroyed && !res.headersSent) sendJson(res, 500, { error: 'sim-fixture' });
    }
  });
}

function callService({ port, path, method, ca, authorization, signal }) {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    const operation = request({
      hostname: loopback, port, path, method, ca, signal, agent: false, rejectUnauthorized: true,
      headers: {
        Accept: 'application/json',
        ...(authorization ? { Authorization: authorization } : {}),
      },
    }, res => {
      const elapsedMs = Math.round(performance.now() - started);
      const { statusCode, headers } = res;
      res.once('error', reject);
      if (method === 'HEAD' || statusCode !== 200) {
        res.resume();
        resolve({ statusCode, headers, elapsedMs });
        return;
      }
      if (!/^application\/json(?:\s*;|$)/i.test(headers['content-type'] ?? '')) {
        res.resume();
        reject(adapterError('invalid-response', 'SIMUL API가 JSON 응답을 보내지 않았습니다.'));
        return;
      }
      const chunks = [];
      let bytes = 0;
      res.on('data', chunk => {
        bytes += chunk.length;
        if (bytes > maxBodyBytes) {
          const error = adapterError('invalid-response', 'SIMUL 응답 본문이 허용 크기를 초과했습니다.');
          reject(error);
          operation.destroy(error);
        } else chunks.push(chunk);
      });
      res.once('end', () => {
        try {
          resolve({ statusCode, headers, elapsedMs, body: JSON.parse(Buffer.concat(chunks).toString('utf8')) });
        } catch {
          reject(adapterError('invalid-response', 'SIMUL API JSON을 해석할 수 없습니다.'));
        }
      });
    });
    operation.once('error', reject);
    operation.end();
  });
}

function normalizeTelemetry(body, serverId) {
  const { telemetry } = body;
  if (body.serverId !== serverId || !telemetry || typeof telemetry !== 'object' || Array.isArray(telemetry) ||
      Object.keys(telemetry).some(field => !Object.hasOwn(fieldLimits, field))) {
    throw adapterError('invalid-response', 'REST 시험 서버 식별자 또는 지표 스키마가 올바르지 않습니다.');
  }
  for (const [field, value] of Object.entries(telemetry)) {
    if (value !== null && (!Number.isFinite(value) || value < 0 || value > fieldLimits[field])) {
      throw adapterError('invalid-response', 'REST 시험 서버 지표 값이 유효 범위를 벗어났습니다.');
    }
  }
  return { state: body.state, collectedAt: body.observedAt, ...telemetry };
}

function normalizeVirtualization(body, serverId) {
  const { guests } = body;
  if (body.hostId !== serverId || body.platform !== 'SIMUL') {
    throw adapterError('invalid-response', '가상화 시험 호스트 식별 정보가 올바르지 않습니다.');
  }
  if (guests === null && body.state === 'unknown') return { state: body.state, collectedAt: body.observedAt };
  if (!Array.isArray(guests) || guests.length > 50 ||
      guests.some(guest => !guest || typeof guest.id !== 'string' || !/^LAB-VM-\d+-\d+$/.test(guest.id) ||
        (guest.state !== 'running' && guest.state !== 'stopped')) ||
      new Set(guests.map(guest => guest.id)).size !== guests.length) {
    throw adapterError('invalid-response', '가상화 시험 게스트 목록이 올바르지 않습니다.');
  }
  const runningGuests = guests.filter(guest => guest.state === 'running').length;
  return {
    state: body.state, collectedAt: body.observedAt,
    virtualization: {
      hostId: serverId, platform: body.platform, guestCount: guests.length,
      runningGuests, stoppedGuests: guests.length - runningGuests,
    },
  };
}

function normalizeResponse(protocol, result, serverId) {
  const { statusCode, headers, elapsedMs, body } = result;
  if (statusCode === 401 || statusCode === 403) {
    throw adapterError('auth-reference', 'SIMUL HTTPS 서비스에서 인증을 거부했습니다.');
  }
  if (statusCode === 404) throw adapterError('unknown-server', 'SIMUL HTTPS 시험 서버를 찾을 수 없습니다.');
  if (protocol === 'probe-https') {
    if (![204, 503].includes(statusCode)) throw adapterError('upstream-status', 'HTTPS Probe 서비스 상태 코드를 해석할 수 없습니다.');
    if (headers['x-netdeck-probe-target'] !== serverId) throw adapterError('invalid-response', 'HTTPS Probe 대상 응답이 일치하지 않습니다.');
    const available = statusCode === 204;
    return {
      state: available ? 'normal' : 'critical', collectedAt: new Date().toISOString(),
      quality: { available, httpStatus: statusCode, elapsedMs },
    };
  }
  if (statusCode !== 200) throw adapterError('upstream-status', 'SIMUL API가 성공 응답을 반환하지 않았습니다.');
  if (body?.schemaVersion !== 1 || !states.has(body.state) ||
      typeof body.observedAt !== 'string' || !Number.isFinite(Date.parse(body.observedAt))) {
    throw adapterError('invalid-response', 'SIMUL API의 버전, 상태 또는 시각 형식이 올바르지 않습니다.');
  }
  return protocol === 'rest-https' ? normalizeTelemetry(body, serverId) : normalizeVirtualization(body, serverId);
}

export async function startSimHttpsAdapters({ getAssets, port = 3460 } = {}) {
  if (typeof getAssets !== 'function' || !Number.isInteger(port) || port < 0 || port > 65535) {
    throw new Error('SIMUL HTTPS 시험 인벤토리 및 수신 포트를 확인하세요.');
  }
  const { key, cert, ca } = await getLabTls('sim-https');
  const interfaces = Object.entries(templates).map(([protocol, options]) => ({
    ...options, protocol, token: Buffer.from('Bearer ' + randomBytes(32).toString('base64url')),
  }));
  const service = createLabService({ key, cert, getAssets, interfaces });
  service.listen(port, loopback);
  await once(service, 'listening');
  const boundPort = service.address().port;
  const bindings = {};
  const adapters = {};
  for (const { protocol, path, credentialRef, method, token } of interfaces) {
    bindings[protocol] = { port: boundPort, path, credentialRef };
    adapters[protocol] = {
      async collect(profile, serverId, signal) {
        if (!profile || profile.protocol !== protocol || !hosts.has(profile.host) ||
            profile.port !== boundPort || profile.path !== path || typeof serverId !== 'string' || !serverIdFormat.test(serverId)) {
          throw adapterError('profile-endpoint', '설정 주소와 경로가 지정된 SIMUL HTTPS 종단점과 일치하지 않습니다.');
        }
        if (!Number.isInteger(profile.timeoutMs) || profile.timeoutMs < 100 || profile.timeoutMs > 60000) {
          throw adapterError('invalid-timeout', 'SIMUL HTTPS 전송 시간 제한은 100–60000ms여야 합니다.');
        }
        const deadline = AbortSignal.timeout(profile.timeoutMs);
        let result;
        try {
          result = await callService({
            port: boundPort, path: path + '/' + serverId, method, ca,
            authorization: profile.credentialRef === credentialRef ? token.toString() : null,
            signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
          });
        } catch (error) {
          if (deadline.aborted || (signal?.aborted && signal.reason?.name === 'TimeoutError')) {
            throw adapterError('timeout', 'SIMUL HTTPS 응답 시간이 초과됐습니다.');
          }
          if (signal?.aborted) throw adapterError('aborted', 'SIMUL HTTPS 요청이 취소됐습니다.');
          if (error.code === 'invalid-response') throw error;
          if (typeof error.code === 'string' && /TLS|SSL|CERT|UNABLE_TO_VERIFY_LEAF_SIGNATURE/.test(error.code)) {
            throw adapterError('tls-error', 'SIMUL HTTPS 인증서 검증에 실패했습니다.');
          }
          throw adapterError('transport-error', 'SIMUL HTTPS 연결에 실패했습니다.');
        }
        return normalizeResponse(protocol, result, serverId);
      },
    };
  }
  let closing;
  return {
    bindings, adapters,
    close() {
      return closing ??= new Promise((resolve, reject) => {
        service.close(error => error ? reject(error) : resolve());
        service.closeAllConnections();
      });
    },
  };
}
