import { randomBytes, randomUUID } from 'node:crypto';
import { createServer, request } from 'node:https';
import { getLabTls } from './lab-tls.mjs';

const loopback = '127.0.0.1';
const samplePath = '/v1/telemetry';
const credentialRef = 'lab-host-agent-token';
const bodyLimit = 4096;
const states = new Set(['normal', 'warning', 'critical', 'unknown']);
const percentMetrics = ['cpu', 'memory', 'disk'];
const rateMetrics = ['rxMbps', 'txMbps'];

class AgentError extends Error {
  constructor(code, message) {
    super(message);
    this.code = code;
    this.publicMessage = message;
  }
}

function validMetrics(sample) {
  return sample && states.has(sample.state) &&
    percentMetrics.every(metric => Number.isFinite(sample[metric]) && sample[metric] >= 0 && sample[metric] <= 100) &&
    rateMetrics.every(metric => Number.isFinite(sample[metric]) && sample[metric] >= 0);
}

function sendJson(response, status, body) {
  response.writeHead(status, {
    'Content-Type': 'application/json; charset=utf-8',
    'Cache-Control': 'no-store',
    'X-Content-Type-Options': 'nosniff',
  }).end(JSON.stringify(body));
}

async function readPayload(message) {
  const chunks = [];
  let size = 0;
  if (Number(message.headers['content-length']) > bodyLimit) {
    throw new AgentError('body-limit', '시험 Agent 메시지가 너무 큽니다.');
  }
  for await (const chunk of message.iterator({ destroyOnReturn: false })) {
    size += chunk.length;
    if (size > bodyLimit) throw new AgentError('body-limit', '시험 Agent 메시지가 너무 큽니다.');
    chunks.push(chunk);
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8'));
}

export async function startHostAgentLab({ port = 3445, getAssets }) {
  const { key, cert, ca } = await getLabTls('host-agent');
  const registrations = new Map();
  const pending = new Map();
  const receiver = createServer({ key, cert, handshakeTimeout: 5000, requestTimeout: 5000 }, async (req, res) => {
    if (req.url !== samplePath) {
      req.resume();
      sendJson(res, 404, { error: 'route' });
      return;
    }
    if (req.method !== 'POST') {
      req.resume();
      res.setHeader('Allow', 'POST');
      sendJson(res, 405, { error: 'method' });
      return;
    }
    const serverId = registrations.get(req.headers.authorization);
    if (!serverId) {
      req.resume();
      sendJson(res, 401, { error: 'agent-credential' });
      return;
    }
    if (req.headers['content-type'] !== 'application/json') {
      req.resume();
      sendJson(res, 415, { error: 'content-type' });
      return;
    }
    try {
      const sample = await readPayload(req);
      const expected = sample && pending.get(sample.sampleId);
      if (!expected || expected.serverId !== serverId || sample.serverId !== serverId || expected.received) {
        sendJson(res, 409, { error: 'sample-identity' });
        return;
      }
      if (!validMetrics(sample) || !Number.isFinite(Date.parse(sample.observedAt))) {
        sendJson(res, 422, { error: 'invalid-sample' });
        return;
      }
      const { sampleId, observedAt, state, cpu, memory, disk, rxMbps, txMbps } = sample;
      const acceptedAt = new Date().toISOString();
      expected.received = { serverId, sampleId, observedAt, acceptedAt, state, cpu, memory, disk, rxMbps, txMbps };
      sendJson(res, 202, { sampleId, acceptedAt });
    } catch (error) {
      req.resume();
      sendJson(res, error.code === 'body-limit' ? 413 : 400, { error: 'sample-message' });
    }
  });
  await new Promise((resolve, reject) => {
    receiver.once('error', reject);
    receiver.listen(port, loopback, () => {
      receiver.removeListener('error', reject);
      resolve();
    });
  });
  const receiverPort = receiver.address().port;
  const senderCredentials = new Map();

  async function collect(profile, serverId, signal) {
    if (profile.host !== loopback || profile.port !== receiverPort || profile.path !== samplePath) {
      throw new AgentError('profile-endpoint', '시험 Agent에는 지정된 로컬 HTTPS 수신기를 사용하세요.');
    }
    if (!Number.isInteger(profile.timeoutMs) || profile.timeoutMs < 100 || profile.timeoutMs > 60000) {
      throw new AgentError('invalid-timeout', '시험 Agent 전송 시간 제한은 100–60000ms여야 합니다.');
    }
    if (profile.credentialRef !== credentialRef) {
      throw new AgentError('auth-reference', '시험 Agent 인증 참조명을 확인하세요.');
    }
    const asset = getAssets().find(candidate => candidate.id === serverId && /^SRV-\d{2,}$/.test(serverId));
    if (!asset) throw new AgentError('unknown-server', '시험 인벤토리의 서버를 찾을 수 없습니다.');
    if (!validMetrics(asset)) throw new AgentError('invalid-sample', '시험 서버에 유효한 OS 자원 값이 없습니다.');
    if (!senderCredentials.has(serverId)) {
      const secret = 'Bearer ' + randomBytes(32).toString('base64url');
      senderCredentials.set(serverId, secret);
      registrations.set(secret, serverId);
    }
    const observedAt = new Date().toISOString();
    const sampleId = randomUUID();
    const { state, cpu, memory, disk, rxMbps, txMbps } = asset;
    const sample = { serverId, observedAt, sampleId, state, cpu, memory, disk, rxMbps, txMbps };
    const payload = JSON.stringify(sample);
    const receipt = { serverId, received: null };
    pending.set(sampleId, receipt);
    const deadline = AbortSignal.timeout(profile.timeoutMs);
    const senderSignal = signal ? AbortSignal.any([deadline, signal]) : deadline;

    try {
      const acknowledgment = await new Promise((resolve, reject) => {
        const sender = request({
          hostname: loopback,
          port: receiverPort,
          path: samplePath,
          method: 'POST',
          ca,
          rejectUnauthorized: true,
          agent: false,
          signal: senderSignal,
          headers: {
            Authorization: senderCredentials.get(serverId),
            'Content-Type': 'application/json',
            'Content-Length': Buffer.byteLength(payload),
          },
        }, async response => {
          try {
            if (response.statusCode !== 202) {
              response.resume();
              const code = response.statusCode >= 500 ? 'upstream-status' : 'rejected-sample';
              reject(new AgentError(code, '시험 HTTPS 수신기가 표본을 수락하지 않았습니다.'));
              return;
            }
            const confirmation = await readPayload(response);
            resolve(confirmation);
          } catch {
            reject(new AgentError('invalid-response', '시험 수신기 응답을 해석할 수 없습니다.'));
          }
        });
        sender.once('error', reject);
        sender.end(payload);
      });
      if (!receipt.received || acknowledgment?.sampleId !== sampleId || acknowledgment.acceptedAt !== receipt.received.acceptedAt) {
        throw new AgentError('invalid-response', '시험 수신기 확인 정보가 표본과 일치하지 않습니다.');
      }
      return {
        ...receipt.received,
        collectedAt: receipt.received.observedAt,
        transport: 'HTTPS',
        authentication: 'bearer',
        direction: 'push',
      };
    } catch (error) {
      if (deadline.aborted) throw new AgentError('timeout', '시험 Agent HTTPS 전송 시간이 초과됐습니다.');
      if (signal?.aborted) throw new AgentError('aborted', '시험 Agent HTTPS 전송이 중단됐습니다.');
      if (error instanceof AgentError) throw error;
      throw new AgentError('transport-error', '시험 Agent와 HTTPS 수신기 사이에 전송 오류가 발생했습니다.');
    } finally {
      pending.delete(sampleId);
    }
  }

  return {
    port: receiverPort,
    collect,
    close: () => new Promise((resolve, reject) => {
      receiver.close(error => error ? reject(error) : resolve());
      receiver.closeAllConnections();
    }),
  };
}
