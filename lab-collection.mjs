const successMessages = {
  'emulator-http': '시험 HTTP 스냅샷 수신 및 서버 식별 확인',
  redfish: 'HTTPS 인증 후 Redfish ComputerSystem 상태 수신',
  'snmp-v3': 'SNMPv3 authPriv GET 응답 및 시험 MIB 값 확인',
  'agent-https': 'Host Agent의 인증된 HTTPS 푸시 수신 및 표본 검증',
};

const errorMessages = {
  'profile-endpoint': '저장된 호스트·포트 또는 경로가 이 프로토콜의 시험 엔드포인트와 일치하지 않습니다.',
  'auth-reference': '시험 자격증명 참조명이 등록된 값과 일치하지 않습니다.',
  'unknown-server': '시험 응답에서 해당 서버를 찾지 못했습니다.',
  'invalid-sample': '수신한 시험 표본의 형식 또는 범위가 유효하지 않습니다.',
  'rejected-sample': '수신기가 서버 식별 또는 표본을 검증하지 못했습니다.',
  'upstream-status': '시험 장비가 성공이 아닌 응답을 반환했습니다.',
  'invalid-response': '프로토콜 응답의 형식이 예상과 다릅니다.',
  'transport-error': '시험 서비스에 연결하지 못했습니다. 시험 엔드포인트 상태를 확인하세요.',
  'tls-error': '시험 서비스의 TLS 인증서 검증에 실패했습니다.',
  'invalid-timeout': '시험 프로필의 응답 시간 제한을 확인하세요.',
  timeout: '설정된 응답 시간 안에 수집이 완료되지 않았습니다.',
};

const adapterCodes = {
  config: 'profile-endpoint',
  'invalid-config': 'profile-endpoint',
  auth: 'auth-reference',
  'auth-error': 'auth-reference',
  'not-found': 'unknown-server',
  'http-error': 'upstream-status',
  protocol: 'invalid-response',
  'connection-error': 'transport-error',
};

export function labError(code, publicMessage) {
  return Object.assign(new Error(publicMessage ?? errorMessages[code] ?? code), { code, publicMessage });
}

export function createLabCollection(adapters) {
  return async function runCollection(profile, sharedHttp) {
    const started = performance.now();
    const signal = AbortSignal.timeout(profile.timeoutMs);
    let sample = null;
    let status = 'success';
    let code = 'ok';
    let message = successMessages[profile.protocol];
    try {
      const result = await adapters[profile.protocol].collect(profile, profile.serverId, signal, sharedHttp);
      if (signal.aborted) throw signal.reason;
      if (!result || !['normal', 'warning', 'critical', 'unknown'].includes(result.state)) {
        throw labError('invalid-response');
      }
      sample = {
        state: result.state,
        cpu: result.cpu ?? null,
        memory: result.memory ?? null,
        disk: result.disk ?? null,
        rxMbps: result.rxMbps ?? null,
        txMbps: result.txMbps ?? null,
        hardware: result.hardware ?? null,
        collectedAt: result.collectedAt ?? new Date().toISOString(),
        managementSource: profile.protocol,
      };
    } catch (error) {
      status = 'error';
      const timedOut = signal.aborted || error.name === 'TimeoutError';
      const candidate = adapterCodes[error.code] ?? error.code;
      code = timedOut ? 'timeout' : Object.hasOwn(errorMessages, candidate) ? candidate : 'transport-error';
      message = errorMessages[code];
    }
    return {
      sample,
      result: { status, code, message, at: new Date().toISOString(), durationMs: Math.round(performance.now() - started) },
    };
  };
}
