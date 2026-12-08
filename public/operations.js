const date = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'medium',
});
const filenameDate = new Intl.DateTimeFormat('sv-SE', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit',
});
const savedStatuses = {
  SUBMITTED: '승인 대기', APPROVED: '승인 완료', QUEUED: '대기열', SENT: '전송 중',
  UNKNOWN: '대조 필요', FAILED: '처리 실패', SUCCEEDED: '처리 완료', REJECTED: '반려',
};
const statusLabels = {
  success: '정상', error: '실패', stale: '갱신 지연', waiting: '대기', disabled: '비활성',
  configured: '설정만 저장', unavailable: '조회 실패', unknown: '미확인',
};
const severityFor = {
  success: 'normal', error: 'critical', stale: 'warning', waiting: 'unknown',
  disabled: 'unknown', configured: 'unknown', unavailable: 'warning', unknown: 'unknown',
};
const profileGuidance = {
  ok: '다음 정기 수집에서 갱신 시각을 확인합니다.',
  'auth-reference': '관리자 설정에서 자격증명 참조와 조회 권한을 확인합니다.',
  'profile-endpoint': '프로필의 호스트·포트·경로를 기본 연결값과 대조합니다.',
  'unknown-server': '인벤토리의 서버 ID와 원천 장비 ID 매핑을 확인합니다.',
  'invalid-sample': '수신기의 지표 타입·범위와 표본 형식 계약을 확인합니다.',
  'rejected-sample': 'Agent 등록 상태와 수신기의 서버 ID 매핑을 확인합니다.',
  'upstream-status': '원천 서비스가 응답하는지 확인하고 저장 프로필로 연결 시험을 실행합니다.',
  'invalid-response': '선택한 프로토콜과 원천 응답의 스키마·버전을 대조합니다.',
  'transport-error': '관리망 경로와 대상 서비스 리스너 상태를 확인합니다.',
  'tls-error': '유효한 서버 인증서와 신뢰 CA, 운영 시각 동기화를 확인합니다.',
  'host-key-error': '등록된 SSH 호스트 키의 지문과 수집 대상의 키 변경 이력을 확인합니다.',
  'invalid-timeout': '프로필의 타임아웃과 수집 주기를 확인합니다.',
  timeout: '대상 응답 지연과 관리망 상태를 확인한 뒤 수집 시간 제한을 점검합니다.',
};
const pveGuidance = {
  config: '승인된 Proxmox 설정 파일, CA 파일과 서비스 읽기 권한을 확인합니다.',
  auth: '조회 토큰의 유효 기간, PVEAuditor 범위와 권한 분리 상태를 확인합니다.',
  tls: '서버 인증서의 호스트명·유효 기간과 등록한 CA를 확인합니다.',
  timeout: '승인된 관리망 경로와 Proxmox API 응답 시간을 확인합니다.',
  connection: '승인된 관리망 연결과 Proxmox API 서비스 상태를 확인합니다.',
  upstream: 'Proxmox API 상태와 원천의 최근 오류를 조회합니다.',
  response: 'Proxmox 지원 버전, 응답 형식과 수집 대상 범위를 확인합니다.',
};
const protocols = [
  'emulator-http', 'rest-https', 'redfish', 'agent-https', 'snmp-v3',
  'syslog-tls', 'sftp', 'virtualization-api', 'probe-https',
];
const html = value => String(value ?? '—').replace(/[&<>"']/g,
  character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const integer = value => Number.isSafeInteger(value) && value >= 0 ? value : null;
const known = (dictionary, value) => typeof value === 'string' && Object.hasOwn(dictionary, value) ? value : null;

function timestamp(value) {
  if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/.test(value)) return null;
  const instant = Date.parse(value);
  return Number.isFinite(instant) ? new Date(instant).toISOString() : null;
}

const time = value => value ? date.format(new Date(value)) : '—';
const statusPill = (label, severity) => `<span class="badge ${severity}"><i></i>${html(label)}</span>`;
const statusBadge = status => statusPill(statusLabels[status], severityFor[status]);
const ageMinutes = seconds => seconds === null ? '—' : Math.floor(seconds / 60) + '분';
const cases = count => count === null ? '—' : count + '건';

export function buildOperationsDiagnosis(operations, virtualization, {
  now = new Date(), operationsReachable = Boolean(operations), virtualizationReachable = Boolean(virtualization),
} = {}) {
  const collector = {
    status: operationsReachable ? known(statusLabels, operations?.collector?.status) ?? 'unknown' : 'unavailable',
    lastSuccessAt: timestamp(operations?.collector?.lastSnapshotAt),
  };
  const profiles = (Array.isArray(operations?.collector?.profiles) ? operations.collector.profiles : []).map(profile => {
    const status = known(statusLabels, profile?.status) ?? 'unknown';
    const checkedAt = timestamp(profile?.checkedAt);
    return {
      server: typeof profile?.serverId === 'string' && /^SRV-\d{2,6}$/.test(profile.serverId) ? profile.serverId : null,
      protocol: protocols.includes(profile?.protocol) ? profile.protocol : null,
      status,
      code: known(profileGuidance, profile?.code),
      checkedAt,
      lastSuccessAt: timestamp(profile?.lastSuccessAt) ?? (status === 'success' ? checkedAt : null),
    };
  });
  const storageReady = typeof operations?.storage?.ready === 'boolean' ? operations.storage.ready : null;
  const storage = { status: !operationsReachable ? 'unavailable' : storageReady === null ? 'unknown' : storageReady ? 'success' : 'error' };
  const pve = {
    source: ['lab', 'proxmox'].includes(virtualization?.source) ? virtualization.source : null,
    status: !virtualizationReachable ? 'unavailable'
      : virtualization?.status === 'error' ? 'error'
        : virtualization?.stale === true ? 'stale'
          : virtualization?.status === 'ok' ? 'success'
            : virtualization?.status === 'loading' ? 'waiting' : 'unknown',
    code: known(pveGuidance, virtualization?.error?.code),
    checkedAt: timestamp(virtualization?.attemptedAt),
    lastSuccessAt: timestamp(virtualization?.collectedAt),
    stale: virtualization?.stale === true,
  };
  const stats = Object.fromEntries(Object.keys(savedStatuses).map(status => [status, integer(operations?.provisioning?.stats?.[status])]));
  const incidents = {
    critical: storageReady === false ? null : integer(operations?.incidents?.critical),
    warning: storageReady === false ? null : integer(operations?.incidents?.warning),
  };
  const jobs = {
    stats, activeSubscriptions: integer(operations?.provisioning?.activeSubscriptions),
    reservedResources: integer(operations?.provisioning?.reservedResources),
  };
  const lookup = { operations: operationsReachable, virtualization: virtualizationReachable };
  const diagnosis = {
    collectedAt: now.toISOString(),
    uptimeSeconds: integer(operations?.uptimeSeconds),
    lookup,
    collector,
    profiles,
    storage,
    virtualization: pve,
    jobs,
    incidents,
  };
  return { ...diagnosis, priorities: triage(diagnosis) };
}

function triage({ lookup, collector, profiles, storage, virtualization, jobs, incidents }) {
  const priorities = [];
  function add(code, level, title, steps, href = null, label = null) {
    priorities.push({ code, level, title, steps, href, label });
  }
  if (!lookup.operations) {
    add('operations-unavailable', 1, '운용 상태 API 조회 실패', [
      '관제 서비스 연결을 확인하고 최근 점검을 다시 조회합니다.',
      '반복되면 API 프로세스와 저장소 조회 상태를 확인합니다. 다음 응답을 받은 시점의 상태로 판단합니다.',
    ]);
  } else {
    if (storage.status === 'error') {
      add('storage-failed', 1, 'SQLite 조회 실패', [
        '서비스 로그의 저장소 오류와 데이터 디렉터리의 읽기·쓰기 권한, 디스크 여유 공간을 확인합니다.',
        '원본 DB를 보존한 상태에서 운영 절차에 따라 승인된 복구본을 확인합니다.',
      ]);
    }
    if (collector.status === 'error' || collector.status === 'stale') {
      add('snapshot-collector', collector.status === 'error' ? 1 : 2, '스냅샷 수집 ' + statusLabels[collector.status], [
        '마지막 성공 시각과 자동 수집 로그를 비교하고 장비 인터페이스·수집기·저장소 순서로 응답을 확인합니다.',
        '새 표본이 나타난 뒤 장애 발생 및 해제를 다시 확인합니다.',
      ], '#admin', '서버 연결 설정');
    } else if (collector.status === 'waiting' || collector.status === 'unknown') {
      add('snapshot-pending', 3, '첫 스냅샷 수집 확인', ['한 수집 주기 뒤에 다시 확인하고, 계속 비어 있으면 수집기를 점검합니다.']);
    }

    if (jobs.stats.UNKNOWN > 0) {
      add('provisioning-unknown', 1, '개통 결과 대조 필요 · ' + cases(jobs.stats.UNKNOWN), [
        '요청 관리에서 해당 작업의 결과 대조를 실행하고 Core에 반영된 상태를 확인합니다.',
        '결과가 확인될 때까지 예약 자원을 유지하고 요청 재전송을 보류합니다.',
      ], '#provisioning-requests', '개통 요청');
    }
    if (incidents.critical > 0 || incidents.warning > 0) {
      add('active-incidents', incidents.critical > 0 ? 1 : 2, '활성 장애 · 장애 ' + cases(incidents.critical) + ' / 주의 ' + cases(incidents.warning), [
        '장애 현황에서 대상과 발생 시각을 확인하고 랙·토폴로지에서 공통 전원 및 네트워크 경로를 점검합니다.',
        '장애 조치 이후 동일 원천에서 정상 표본과 해제 이력이 갱신되는지 확인합니다.',
      ], '#alarms', '장애 현황');
    }
    const failedProfiles = profiles.filter(profile => profile.status === 'error').length;
    const delayedProfiles = profiles.filter(profile => profile.status === 'stale').length;
    if (failedProfiles || delayedProfiles) {
      add('server-profiles', 2, '서버별 수집 · 실패 ' + cases(failedProfiles) + ' / 지연 ' + cases(delayedProfiles), [
        '아래 표에서 최근 시도와 마지막 성공 시각, 프로토콜별 점검 항목을 비교합니다.',
        '저장 프로필을 연결 시험한 뒤 다음 자동 수집의 상태와 시각을 확인합니다.',
      ], '#admin', '서버 연결 설정');
    }
    if (jobs.stats.FAILED > 0) {
      add('provisioning-failed', 2, '개통 처리 실패 · ' + cases(jobs.stats.FAILED), [
        '작업 상세에서 실패 원인과 승인 이력, 자원 점유 상태를 검토합니다.',
        'Core 상태를 확인하고 원인 조치 후 승인 절차에 맞춰 새 작업을 등록합니다.',
      ], '#provisioning-status', '개통 작업 현황');
    }
  }
  if (['error', 'stale', 'unavailable'].includes(virtualization.status)) {
    const instruction = virtualization.status === 'unavailable'
      ? '가상화 화면을 다시 조회하여 API와 최근 점검 시각을 확인합니다.'
      : pveGuidance[virtualization.code] ?? '승인된 관리망과 Proxmox 수집 주기, 토큰의 조회 범위를 확인합니다.';
    add('virtualization', 2, 'Proxmox ' + statusLabels[virtualization.status], [
      instruction,
      '마지막 성공 시각과 최근 시도를 비교합니다. 호스트 장애 여부는 장비 상태와 별도 경로에서 확인합니다.',
    ], '#virtualization', 'Proxmox');
  }
  return priorities.sort((left, right) => left.level - right.level);
}

export function createDiagnosticExport(diagnosis) {
  const { collectedAt, uptimeSeconds, lookup, collector, storage, virtualization, jobs, incidents } = diagnosis;
  return {
    schemaVersion: 1,
    collectedAt,
    uptimeSeconds,
    lookup,
    collector: {
      ...collector,
      profiles: diagnosis.profiles.map(({ protocol, status, code, checkedAt, lastSuccessAt }) => ({
        protocol, status, code, checkedAt, lastSuccessAt,
      })),
    },
    storage,
    virtualization,
    jobs,
    incidents,
    priorities: diagnosis.priorities.map(({ code, level }) => ({ code, level })),
  };
}

function profileHint(profile) {
  if (profile.status === 'stale') return '수집 주기, Collector 가동 상태와 마지막 시도 시각을 확인합니다.';
  if (profile.status === 'waiting') return '프로필 활성화 후 다음 수집 주기까지 기다립니다.';
  if (profile.status === 'configured' || profile.status === 'disabled') return '이 프로필은 현재 수집 대상에서 제외됩니다.';
  return profileGuidance[profile.code] ?? '상세 결과는 관리자 설정에서 확인합니다.';
}

function metric(title, state, foot) {
  return `<article class="metric"><span class="metric-label">${title}<i class="${severityFor[state]}" aria-hidden="true">●</i></span>
    <strong>${statusLabels[state]}</strong><small>${html(foot)}</small></article>`;
}

function priorityList(priorities) {
  return priorities.length ? `<div>${priorities.map(item => `<article class="panel-head" style="border-top:1px solid var(--border);align-items:flex-start">
    <div><h3 style="margin:0">${statusPill(item.level === 1 ? '즉시' : item.level === 2 ? '확인' : '관찰',
      item.level === 1 ? 'critical' : item.level === 2 ? 'warning' : 'unknown')} ${html(item.title)}</h3>
    <ol style="margin:6px 0 0;padding-inline-start:20px;color:var(--muted);font-size:12px">${item.steps.map(step => `<li>${html(step)}</li>`).join('')}</ol>
    ${item.href ? `<p><a class="link" href="${item.href}">${item.label} ↗</a></p>` : ''}</div>
  </article>`).join('')}</div>` : '<p class="empty">현재 조치가 필요한 신호가 없습니다. 다음 정기 수집 시각을 확인하세요.</p>';
}

function renderBody(data) {
  const { collector, storage, virtualization, jobs, incidents, priorities, lookup, profiles, uptimeSeconds } = data;
  const scope = virtualization.source === 'lab' ? 'Proxmox API'
    : virtualization.source === 'proxmox' ? '실장비 API' : '출처 미확인';
  const hasJobStats = Object.values(jobs.stats).some(count => count !== null);
  return `<section class="metrics" aria-label="운용 상태 요약">
    ${metric('스냅샷 수집', collector.status, '마지막 성공 ' + time(collector.lastSuccessAt))}
    ${metric('SQLite 조회', storage.status, '웹 가동 ' + ageMinutes(uptimeSeconds))}
    ${metric('Proxmox 수집', virtualization.status, scope + ' · 마지막 성공 ' + time(virtualization.lastSuccessAt))}
    <article class="metric"><span class="metric-label">활성 장애 <i class="${incidents.critical > 0 ? 'critical' : incidents.warning > 0 ? 'warning' : 'unknown'}" aria-hidden="true">●</i></span>
      <strong>${cases(incidents.critical === null || incidents.warning === null ? null : incidents.critical + incidents.warning)}</strong>
      <small>장애 ${cases(incidents.critical)} · 주의 ${cases(incidents.warning)}</small></article>
  </section>
  <section class="lower">
    <article class="panel"><div class="panel-head"><div><h2>우선순위·점검 절차</h2><p>조회한 신호별로 점검할 항목을 모았습니다.</p></div></div>${priorityList(priorities)}</article>
    <article class="panel"><div class="panel-head"><div><h2>개통 작업 점검</h2><p>처리 단계와 수동 대조 상태</p></div><a class="link" href="#provisioning-status">작업 현황 ↗</a></div>
      ${hasJobStats ? `<div class="scroll"><table><thead><tr><th scope="col">작업 상태</th><th scope="col">건수</th></tr></thead><tbody>
        ${Object.entries(jobs.stats).map(([status, count]) => `<tr><th scope="row">${savedStatuses[status]}</th><td>${cases(count)}</td></tr>`).join('')}
        </tbody></table></div>` : '<p class="empty">개통 작업 건수를 확인할 수 없습니다.</p>'}
    </article>
  </section>
  <section class="panel"><div class="panel-head"><div><h2>서버별 수집 점검</h2><p>${lookup.operations ? '최신 자동 수집 시도와 마지막 성공 · KST' : '운용 API 조회 실패 · 마지막으로 수신한 결과 · KST'}</p></div><a class="link" href="#admin">서버 연결 설정 ↗</a></div>
    ${profiles.length ? `<div class="scroll" tabindex="0" aria-label="서버별 수집 점검 표"><table><thead>
      <tr><th scope="col">서버</th><th scope="col">프로토콜</th><th scope="col">상태</th><th scope="col">최근 시도</th><th scope="col">마지막 성공</th><th scope="col">점검 항목</th></tr>
      </thead><tbody>${profiles.map(profile => `<tr><th scope="row">${html(profile.server)}</th><td>${html(profile.protocol)}</td>
        <td>${statusBadge(profile.status)}</td><td>${time(profile.checkedAt)}</td><td>${time(profile.lastSuccessAt)}</td>
        <td style="white-space:normal;min-width:185px">${html(profileHint(profile))}</td></tr>`).join('')}
      </tbody></table></div>` : '<p class="empty">확인된 서버별 수집 기록이 없습니다.</p>'}
  </section>
  <section class="panel-head"><p>Proxmox 최근 시도 ${time(virtualization.checkedAt)} · 마지막 성공 ${time(virtualization.lastSuccessAt)}
    ${virtualization.stale ? ' · 이전 성공 표본을 표시 중' : ''}${!lookup.operations || !lookup.virtualization ? ' · 조회 실패 항목에 이전 응답이 남아 있을 수 있습니다.' : ''}</p></section>`;
}

async function fetchData(path, allowUnavailable = false) {
  const response = await fetch(path, { signal: AbortSignal.timeout(5000) });
  if (!response.ok && !(allowUnavailable && response.status === 503)) throw new Error('조회 실패');
  const data = await response.json();
  if (!data || typeof data !== 'object' || Array.isArray(data)) throw new Error('응답 오류');
  return data;
}

export function mountOperations(container, { captureMode = false, readOnly = false } = {}) {
  const root = document.createElement('section');
  root.className = 'operations-view';
  root.innerHTML = `<div class="page-title"><div><h1>운용 점검</h1><p>수집기, 저장소, 가상화와 개통 작업의 상태를 확인합니다.</p></div><span class="label">운용 진단</span></div>
    <div class="panel-head" style="padding-top:0;padding-inline:0;flex-wrap:wrap">
      <p data-ops-message role="status">최근 상태를 확인 중입니다.</p>
      <div>${captureMode ? '' : '<button type="button" class="link" data-ops-refresh>새로고침</button>'}
      <button type="button" class="link" data-ops-export disabled>진단 JSON 내려받기</button></div>
    </div><section class="panel sim-scenario" aria-labelledby="sim-scenario-title"><div class="panel-head"><div><h2 id="sim-scenario-title">운영 시나리오</h2><p data-scenario-message role="status">현재 시나리오를 조회하는 중입니다.</p></div>
      <div class="data-mode-switch" role="group" aria-label="운영 시나리오">
        <button type="button" data-scenario="normal" aria-pressed="false" disabled>정상 운영</button>
        <button type="button" data-scenario="incident" aria-pressed="false" disabled>장애 상황</button>
      </div></div></section><div data-ops-body></div>`;
  container.replaceChildren(root);
  const body = root.querySelector('[data-ops-body]');
  const message = root.querySelector('[data-ops-message]');
  const exportButton = root.querySelector('[data-ops-export]');
  const refreshButton = root.querySelector('[data-ops-refresh]');
  const scenarioMessage = root.querySelector('[data-scenario-message]');
  const scenarioButtons = [...root.querySelectorAll('[data-scenario]')];
  const scenarioApi = '/api/sim/scenario?mode=SIMUL';
  const scenarioLocked = captureMode || readOnly;
  let selectedScenario;
  let operations;
  let virtualization;
  let latest;
  let timer;
  let pending = false;

  function renderScenario(message) {
    scenarioMessage.textContent = message;
    for (const button of scenarioButtons) {
      button.disabled = scenarioLocked || !selectedScenario;
      button.setAttribute('aria-pressed', String(button.dataset.scenario === selectedScenario));
    }
  }

  async function loadScenario() {
    try {
      const result = await fetchData(scenarioApi);
      if (!['normal', 'incident'].includes(result.scenario)) throw new Error('응답 오류');
      selectedScenario = result.scenario;
      renderScenario(scenarioLocked ? '현재 시나리오를 조회합니다.' : '변경한 시나리오는 다음 수집에 반영됩니다.');
    } catch {
      renderScenario('시나리오를 조회하지 못했습니다.');
    }
  }

  for (const button of scenarioButtons) {
    button.addEventListener('click', async () => {
      const scenario = button.dataset.scenario;
      if (button.disabled || scenarioLocked || scenario === selectedScenario) return;
      scenarioButtons.forEach(control => { control.disabled = true; });
      scenarioMessage.textContent = '시나리오를 변경하는 중입니다.';
      try {
        const response = await fetch(scenarioApi, { method: 'PUT', headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ scenario }), signal: AbortSignal.timeout(5000) });
        const result = await response.json();
        if (!response.ok || result.scenario !== scenario) throw new Error(typeof result.error === 'string' ? result.error : '시나리오를 변경하지 못했습니다.');
        selectedScenario = result.scenario;
        renderScenario('시나리오를 저장했습니다. 다음 수집에 반영됩니다.');
      } catch (error) {
        renderScenario(error.message);
      }
    });
  }

  async function refresh() {
    if (pending || !root.isConnected) return;
    clearTimeout(timer);
    pending = true;
    if (refreshButton) refreshButton.disabled = true;
    try {
      const [ops, pve] = await Promise.allSettled([
        fetchData('/api/operations?mode=SIMUL', true), fetchData('/api/virtualization?mode=SIMUL'),
      ]);
      if (!root.isConnected) return;
      if (ops.status === 'fulfilled') operations = ops.value;
      if (pve.status === 'fulfilled') virtualization = pve.value;
      latest = buildOperationsDiagnosis(operations, virtualization, {
        operationsReachable: ops.status === 'fulfilled',
        virtualizationReachable: pve.status === 'fulfilled',
      });
      body.innerHTML = renderBody(latest);
      root.dataset.ready = 'true';
      message.textContent = '최근 조회 ' + time(latest.collectedAt) + ' KST · 진단 파일에 상태·건수·시각·진단 코드를 기록합니다.';
      exportButton.disabled = false;
    } finally {
      pending = false;
      if (refreshButton) refreshButton.disabled = false;
      if (!captureMode && root.isConnected) timer = setTimeout(refresh, 10000);
    }
  }
  refreshButton?.addEventListener('click', refresh);
  exportButton.addEventListener('click', () => {
    if (!latest) return;
    const payload = JSON.stringify(createDiagnosticExport(latest), null, 2) + '\n';
    const url = URL.createObjectURL(new Blob([payload], { type: 'application/json;charset=utf-8' }));
    const anchor = Object.assign(document.createElement('a'), {
      href: url, download: 'in-netdeck-diagnostics-' + filenameDate.format(new Date(latest.collectedAt)) + '.json',
    });
    anchor.click();
    setTimeout(() => URL.revokeObjectURL(url), 1000);
  });
  void loadScenario();
  refresh();
}
