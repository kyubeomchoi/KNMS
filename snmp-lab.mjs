import { randomBytes } from 'node:crypto';
import { once } from 'node:events';
import snmp from 'net-snmp';

const HOST = '127.0.0.1';
const CREDENTIAL_REF = 'lab/snmpv3';
const SERVERS = ['SRV-01', 'SRV-02', 'SRV-03', 'SRV-04', 'SRV-05'];
const ROOT = '1.3.6.1.4.1.32473'; // RFC 5612 documentation-only enterprise number
const ENTRY = ROOT + '.1.1.1';
const READ_ONLY = snmp.MaxAccess['read-only'];
const STATE_NAMES = ['unknown', 'normal', 'warning', 'critical'];
const FIELDS = ['state', 'cpu', 'memory', 'disk', 'rxMbps', 'txMbps'];

function labError(code, message) {
  return Object.assign(new Error(message), { code });
}

function portBound(agent) {
  // net-snmp 3.29 exposes no listening event on Agent; its listener owns the socket.
  const [socket] = Object.values(agent.listener.sockets);
  return once(socket, 'listening');
}

function fieldValue(asset, field) {
  if (field === 'state') return Math.max(0, STATE_NAMES.indexOf(asset?.state));
  if (!asset || asset.state === 'unknown' || !Number.isFinite(asset[field]) || asset[field] < 0) return -1;
  const rate = field === 'rxMbps' || field === 'txMbps';
  const value = Math.round(asset[field] * (rate ? 1000 : 1));
  return value <= (rate ? 2147483647 : 100) ? value : -1;
}

function createLabMib(getAssets) {
  const mib = snmp.createMib();
  mib.registerProvider({
    name: 'sysDescr',
    type: snmp.MibProviderType.Scalar,
    oid: '1.3.6.1.2.1.1.1',
    scalarType: snmp.ObjectType.OctetString,
    maxAccess: READ_ONLY,
  });
  mib.setScalarValue('sysDescr', 'IN-NetDeck NMS synthetic server MIB');
  mib.registerProvider({
    name: 'smartshipLabServerEntry',
    type: snmp.MibProviderType.Table,
    oid: ENTRY,
    maxAccess: snmp.MaxAccess['not-accessible'],
    tableColumns: [
      { number: 1, name: 'serverIndex', type: snmp.ObjectType.Integer, maxAccess: READ_ONLY },
      ...FIELDS.map((field, i) => ({
        number: i + 2,
        name: field === 'rxMbps' || field === 'txMbps' ? field.replace('Mbps', 'Kbps') : field,
        type: snmp.ObjectType.Integer,
        maxAccess: READ_ONLY,
      })),
    ],
    tableIndex: [{ columnName: 'serverIndex' }],
    handler(request) {
      const [column, index] = request.oid.slice(ENTRY.length + 1).split('.').map(Number);
      if (column > 1 && index >= 1 && index <= SERVERS.length) {
        try {
          const asset = getAssets().find(item => item.id === SERVERS[index - 1]);
          request.instanceNode.value = fieldValue(asset, FIELDS[column - 2]);
        } catch {
          request.done({ errorStatus: snmp.ErrorStatus.GeneralError });
          return;
        }
      }
      request.done();
    },
  });
  SERVERS.forEach((_, i) => {
    mib.addTableRow('smartshipLabServerEntry', [i + 1, 0, -1, -1, -1, -1, -1]);
  });
  return mib;
}

function sanitizedError(error) {
  if (error instanceof snmp.RequestTimedOutError) return labError('timeout', 'SNMPv3 응답 대기 시간이 초과됐습니다.');
  if ([snmp.ResponseInvalidCode.EAuthFailure, snmp.ResponseInvalidCode.ECouldNotDecrypt].includes(error.code)) {
    return labError('auth', 'SNMPv3 인증 또는 암호화 검증에 실패했습니다.');
  }
  return labError('protocol', 'SNMPv3 응답을 처리하지 못했습니다.');
}

async function readMib(port, user, timeout, oids, signal) {
  const requestSignal = signal
    ? AbortSignal.any([signal, AbortSignal.timeout(timeout)])
    : AbortSignal.timeout(timeout);
  if (requestSignal.aborted) throw labError('timeout', 'SNMPv3 요청이 취소됐습니다.');
  const session = snmp.createV3Session(HOST, user, {
    port, retries: 0, timeout, transport: 'udp4', reportOidMismatchErrors: true,
  });
  let abort;
  try {
    return await new Promise((resolve, reject) => {
      abort = () => reject(labError('timeout', 'SNMPv3 응답 대기 시간이 초과됐습니다.'));
      requestSignal.addEventListener('abort', abort, { once: true });
      session.once('error', error => reject(sanitizedError(error)));
      session.get(oids, (error, varbinds) => {
        if (error) reject(sanitizedError(error));
        else resolve(varbinds);
      });
    });
  } finally {
    requestSignal.removeEventListener('abort', abort);
    session.close();
  }
}

export async function startSnmpLab({ port = 3161, getAssets }) {
  if (!Number.isInteger(port) || port < 1024 || port > 65535 || typeof getAssets !== 'function') {
    throw labError('config', 'SNMP 시험 수집에 유효한 포트와 시험 인벤토리가 필요합니다.');
  }
  const user = {
    name: 'smartship-lab-reader',
    level: snmp.SecurityLevel.authPriv,
    authProtocol: snmp.AuthProtocols.sha256,
    authKey: randomBytes(24).toString('hex'),
    privProtocol: snmp.PrivProtocols.aes,
    privKey: randomBytes(24).toString('hex'),
  };
  const agent = snmp.createAgent({
    port, address: HOST, transport: 'udp4',
    accessControlModelType: snmp.AccessControlModelType.Simple,
  }, () => {}, createLabMib(getAssets));
  agent.getAuthorizer().addUser(user);
  try {
    await portBound(agent);
  } catch {
    throw labError('config', 'SNMP 시험 에뮬레이터의 UDP 포트를 열 수 없습니다.');
  }
  let closePromise;

  async function collect(profile, serverId, signal) {
    const index = SERVERS.indexOf(serverId) + 1;
    if (!index || profile.protocol !== 'snmp-v3' || ![HOST, 'localhost'].includes(profile.host) || profile.port !== port || profile.path ||
        !Number.isInteger(profile.timeoutMs) || profile.timeoutMs < 100 || profile.timeoutMs > 60000) {
      throw labError('config', '고정 시험 SNMPv3 주소, 포트와 수집 설정을 확인하세요.');
    }
    if (profile.credentialRef !== CREDENTIAL_REF) throw labError('auth', '시험 SNMPv3 자격증명 참조를 확인하세요.');
    const oids = FIELDS.map((_, i) => `${ENTRY}.${i + 2}.${index}`);
    const varbinds = await readMib(port, user, profile.timeoutMs, oids, signal);
    if (varbinds.length !== oids.length ||
        varbinds.some((item, i) => item.oid !== oids[i] || item.type !== snmp.ObjectType.Integer || !Number.isInteger(item.value))) {
      throw labError('protocol', '시험 서버 MIB 응답에 필요한 지표가 없습니다.');
    }
    const [state, cpu, memory, disk, rx, tx] = varbinds.map(item => item.value);
    if (!STATE_NAMES[state] || [cpu, memory, disk].some(value => value < -1 || value > 100) || rx < -1 || tx < -1) {
      throw labError('protocol', '시험 서버 MIB 값이 유효한 범위를 벗어났습니다.');
    }
    return {
      state: STATE_NAMES[state],
      cpu: cpu < 0 ? null : cpu,
      memory: memory < 0 ? null : memory,
      disk: disk < 0 ? null : disk,
      rxMbps: rx < 0 ? null : rx / 1000,
      txMbps: tx < 0 ? null : tx / 1000,
      collectedAt: new Date().toISOString(),
      managementSource: 'snmp-v3',
    };
  }

  function close() {
    return closePromise ??= new Promise(resolve => agent.close(resolve));
  }

  return { host: HOST, port, credentialRef: CREDENTIAL_REF, collect, close };
}
