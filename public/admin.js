const standards = {
  pm: ['3GPP TS 28.552', 'https://www.3gpp.org/dynareport/28552.htm'],
  services: ['3GPP TS 28.532', 'https://www.3gpp.org/dynareport/28532.htm'],
  redfish: ['DMTF Redfish', 'https://www.dmtf.org/standards/redfish'],
  snmp: ['RFC 3414 · SNMPv3 USM', 'https://www.rfc-editor.org/rfc/rfc3414.html'],
  interfaces: ['RFC 2863 · IF-MIB', 'https://www.rfc-editor.org/rfc/rfc2863.html'],
  syslog: ['RFC 5425 · Syslog/TLS', 'https://www.rfc-editor.org/rfc/rfc5425.html'],
  topology: ['RFC 8345 · Network Topology Model', 'https://www.rfc-editor.org/rfc/rfc8345.html'],
  proxmox: ['Proxmox VE API Viewer', 'https://pve.proxmox.com/pve-docs/api-viewer/index.html'],
  proc: ['Linux procfs', 'https://docs.kernel.org/filesystems/proc.html'],
  twamp: ['RFC 5357 · TWAMP', 'https://www.rfc-editor.org/rfc/rfc5357.html'],
};

const sourceMatrix = [
  {
    view: '통합현황 · 설비 현황', metrics: '자산·DU/RU·Core/NF·개통 단말 수', reference: '시안 6, 9 · M03, M09',
    source: '등록 자산, EMS 인벤토리, 승인된 개통계 원장', protocol: 'EMS/개통계 읽기 전용 HTTPS API · 초기 승인 BOM 가져오기',
    agent: '불필요', need: '최종 BOM, EMS 장비 ID, 단말/USIM 집계 기준. 물리·논리 장비는 각각 집계합니다.',
    standards: ['services'],
  },
  {
    view: '사이트 토폴로지', metrics: '물리 연결 · 논리 의존 · 전원 경로', reference: '시안 3–4, 7–8 · M04–06, M26',
    source: '승인 배치도, 스위치 포트/이웃, EMS와 가상화 인벤토리', protocol: 'SNMPv3와 LLDP MIB 후보 · 공급사 HTTPS API',
    agent: '대부분 불필요', need: '상대 포트/장비 식별자, 전원 도면, 망·물리·논리 관계 분류. RFC 8345는 데이터 모델 참고입니다.',
    standards: ['topology', 'snmp'],
  },
  {
    view: '랙 실장도', metrics: '랙 2개 · 물리서버 5대 · 전원·온도·상태', reference: '시안 10–11 · M07',
    source: '랙/슬롯 인벤토리 및 BMC·UPS 상태', protocol: '배치 정보 등록 · Redfish HTTPS · UPS 관리카드 SNMPv3 후보',
    agent: '랙·BMC 불필요; OS 부하는 필요', need: '실장 높이, 시작 U, 전원 A/B, BMC 스키마, UPS MIB 및 자격증명 참조.',
    standards: ['redfish', 'snmp'],
  },
  {
    view: '트래픽 · 포트', metrics: 'Rx/Tx 속도 · 일/주간 누적 · Ethernet', reference: '시안 6, 12, 14 · M03, M08, M14',
    source: '스위치 인터페이스 64비트 octet counter', protocol: 'SNMPv3 GET/GETBULK · IF-MIB ifHCInOctets / ifHCOutOctets',
    agent: '네트워크 장비 불필요', need: '포트·방향·속도 기준, counter discontinuity, 재부팅 정보. 8 × octet 변화량 ÷ 경과초로 속도를 계산합니다.',
    standards: ['interfaces', 'snmp'],
  },
  {
    view: '데이터 호 설정 품질', metrics: 'RRC · DRB · NR HO · PDU Session · QoS Flow', reference: '시안 12–13 · M08, M13',
    source: 'RAN EMS PM 및 5G Core NF 성능 카운터', protocol: '공급사 EMS HTTPS API 또는 합의된 PM 파일 전달(SFTP 후보)',
    agent: 'NF에 임의 설치하지 않음', need: '장비·셀·NF 범위, 시도/성공 분모, 인터벌, reset. 같은 범위에서 성공 합계를 시도 합계로 나누고 시도 0은 산출하지 않습니다.',
    standards: ['pm', 'services'],
  },
  {
    view: '트래픽 처리 현황', metrics: 'DNN · GTP · PDCP · AIR · 등록 · 인증 · Paging', reference: '시안 14 · M14',
    source: 'UPF·RAN EMS PM 및 Core 제어평면 통계', protocol: '공급사 HTTPS API · PM 파일. Ethernet 계층은 별도 IF-MIB 후보',
    agent: '불필요', need: '트래픽 계층·방향·단위, 등록/인증/Paging 절차·분모. 서로 다른 계층의 동일 트래픽을 합산하지 않습니다.',
    standards: ['pm', 'services', 'interfaces'],
  },
  {
    view: '원문 지표 매핑', metrics: 'ERAB · S/Est · S/Mod · S/Rel · SR(POD) · REGI(DU) · Mir MAC', reference: '시안 12–14 · 문서 부록 B.2',
    source: '시안의 표기와 별도로 받아야 하는 공급사 지표 사전', protocol: '계약과 지표 정의 확인 후 매핑',
    agent: '미정', need: '세대·절차·측정 지점·산식을 확인한 뒤 활성화합니다. 의미가 확정될 때까지 원문 표기를 보존합니다.',
    standards: [],
  },
  {
    view: '설비별 장애', metrics: '원천 등급 · 발생/해제 · 유형 · 활성 장애', reference: '시안 15 · M10, M23–25',
    source: 'EMS 활성 목록·이벤트, 장비 trap/inform, Syslog', protocol: 'EMS HTTPS 증분 + 활성 스냅샷 · SNMPv3 · Syslog/TLS 후보',
    agent: '장비 불필요; OS 이벤트는 선택', need: '발생/해제 ID·시각·심각도 매핑, 유실·중복·역순 재동기화. Syslog 원문 분류 기준이 필요합니다.',
    standards: ['services', 'snmp', 'syslog'],
  },
  {
    view: '설비 가용성', metrics: '가용률 · 관측률 · MTBF · MTTR', reference: '시안 16 · M11, 문서 §5.3',
    source: '저장된 상태/장애 구간과 정비시간', protocol: 'NMS 내부 산출 · 원천 polling/heartbeat/장애 대조',
    agent: '원천에 따라 다름', need: '가용률 U/(U+D)와 관측률을 함께 표시합니다. 미관측·정비 구간과 표본 부족을 구분하며 MTTF 기준은 별도 확인합니다.',
    standards: [],
  },
  {
    view: '서버자원 Worst 5', metrics: 'CPU · 메모리 · 디스크 · NIC · 프로세스', reference: '시안 17 · M12, M31–35',
    source: '호스트/게스트 OS, 별도 BMC 하드웨어 상태', protocol: '최소권한 Host Agent → HTTPS 수신 · 기존 관리 API는 기능 대조 후 대체 후보',
    agent: 'OS별 설치 승인 필요', need: 'Rocky Linux 우선. OS/커널·mount 정책·NIC ID·프로세스 범위·인증서·heartbeat를 확인하고 지표별로 순위를 계산합니다.',
    standards: ['proc', 'redfish'],
  },
  {
    view: 'Proxmox 가상화', metrics: '호스트/VM·LXC 상태, CPU·메모리·네트워크',
    reference: '추가 요구 · 물리 호스트 5대',
    source: 'Proxmox VE 클러스터의 읽기 전용 인벤토리 API',
    protocol: 'HTTPS API 토큰 · GET /api2/json/cluster/resources',
    agent: 'API 집계 불필요; 게스트 OS 내부에는 별도 수집',
    need: '토큰 조회 권한과 CA 신뢰 설정. API 권한 범위의 게스트가 표시되며 VM 내부 프로세스·파일시스템은 별도 계측이 필요합니다.',
    standards: ['proxmox'],
  },
  {
    view: '단말 · 구간 품질', metrics: 'RTT · 손실 · 처리량 · RSRP/SINR', reference: 'M41–43 · 문서 §4.5',
    source: '승인 구간 Probe · 단말/CPE/EMS 무선 측정치', protocol: 'ICMP/TCP/HTTP 시험 · TWAMP는 지원되는 reflector 필요 · CPE/EMS 공급사 API',
    agent: '측정 지점 Probe, 무선 수집은 공급사에 따름', need: '출발/목적지와 시간·부하 제한, 무선 정보 권한, 위치·시각. 단방향 지연은 동기화 근거가 필요합니다.',
    standards: ['twamp', 'pm'],
  },
];

const statusLabels = {
  'lab-active': ['시험 수집 대상', 'active'],
  configured: ['설정 저장 · 연결 대기', 'pending'],
  disabled: ['비활성', 'inactive'],
};
const diagnosticTime = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});

function escapeHtml(value) {
  const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
  return String(value ?? '').replace(/[&<>"']/g, character => entities[character]);
}

function panel(title, description, body) {
  return `<section class="admin-panel"><div class="admin-panel-heading"><h2>${title}</h2><p>${description}</p></div>${body}</section>`;
}

function matrix() {
  return panel('화면별 지표 출처 및 연동 분석',
    '첨부 시안과 개발 명세 v1.0 부록 A/B/C를 대조했습니다. 표준은 지표와 인터페이스의 참고 근거이며, 실장비 지원은 모델·펌웨어·공급사 자료로 확인해야 합니다.',
    `<div class="admin-matrix-scroll" tabindex="0" aria-label="연동 분석 표"><table class="admin-matrix"><thead><tr>
      <th scope="col">현황 화면 / 지표</th><th scope="col">원천·프로토콜</th><th scope="col">Agent / 도입 조건</th><th scope="col">확인 근거</th>
    </tr></thead><tbody>${sourceMatrix.map(row => `<tr>
      <td><strong>${row.view}</strong><p>${row.metrics}</p><small>${row.reference}</small></td>
      <td><strong>${row.source}</strong><p>${row.protocol}</p></td>
      <td><strong>${row.agent}</strong><p>${row.need}</p></td>
      <td>${row.standards.length ? row.standards.map(key => {
        const [label, url] = standards[key];
        return `<a href="${url}" target="_blank" rel="noopener noreferrer">${label} ↗</a>`;
      }).join('') : '<span>개발 명세의 산정·매핑 규칙</span>'}</td>
    </tr>`).join('')}</tbody></table></div>`);
}

const configurationKeys = ['protocol', 'host', 'port', 'path', 'intervalSeconds', 'timeoutMs', 'credentialRef', 'enabled', 'revision'];

function payloadFrom(profile) {
  return Object.fromEntries(configurationKeys.map(key => [key, profile[key]]));
}

function defaultsFor(protocol) {
  return {
    host: protocol.defaultHost ?? (protocol.id === 'emulator-http' ? '127.0.0.1' : ''),
    port: protocol.defaultPort,
    path: protocol.defaultPath,
    credentialRef: protocol.defaultCredentialRef ?? '',
  };
}

function readForm(form) {
  const elements = form.elements;
  return {
    protocol: elements.protocol.value,
    host: elements.host.value.trim(),
    port: elements.port.valueAsNumber,
    path: elements.path.value.trim(),
    intervalSeconds: elements.intervalSeconds.valueAsNumber,
    timeoutMs: elements.timeoutMs.valueAsNumber,
    credentialRef: elements.credentialRef.value.trim(),
    enabled: elements.enabled.checked,
    revision: Number(elements.revision.value),
  };
}

function protocolSettings(protocol) {
  return `<dl class="admin-protocol-info">
    <div><dt>전송 방향</dt><dd>${escapeHtml(protocol.direction)}</dd></div>
    <div><dt>Agent 요구</dt><dd>${escapeHtml(protocol.agent)}</dd></div>
    <div><dt>구현 상태</dt><dd>${escapeHtml(protocol.implementation)}</dd></div>
    <div><dt>실연동 준비</dt><dd>${escapeHtml(protocol.requirements)}</dd></div>
  </dl>`;
}

function diagnosticCard(title, result, emptyMessage) {
  const state = result?.status === 'success' ? ['성공', 'active'] : result?.status === 'error' ? ['실패', 'error'] : ['대기', 'inactive'];
  const at = result ? new Date(result.at) : null;
  const timestamp = at && Number.isFinite(at.getTime()) ? diagnosticTime.format(at) + ' KST' : '';
  const duration = Number.isFinite(result?.durationMs) ? `${result.durationMs} ms` : '';
  return `<div class="admin-diagnostic">
    <div class="admin-diagnostic-title"><h3>${title}</h3><span class="admin-status ${state[1]}">${state[0]}</span></div>
    <p>${escapeHtml(result?.message ?? emptyMessage)}</p>
    <small>${[result?.code, timestamp, duration].filter(Boolean).map(escapeHtml).join(' · ')}</small>
  </div>`;
}

function diagnostics(profile) {
  const supported = profile.status === 'lab-active';
  const emptyMessage = profile.status === 'disabled' ? '프로필이 비활성 상태입니다.' : '시험 어댑터가 연결되면 결과가 표시됩니다.';
  return diagnosticCard('수동 연결 시험', profile.test, supported ? '저장된 연결 설정으로 시험할 수 있습니다.' : emptyMessage) +
    diagnosticCard('마지막 자동 수집', profile.collection, supported ? '첫 수집 결과를 기다리는 중입니다.' : emptyMessage);
}

function listStatus(profile) {
  if (profile.status === 'lab-active') {
    if (profile.collection?.status === 'error') return ['수집 오류', 'error'];
    if (profile.collection?.status === 'success') return ['수집 성공', 'active'];
  }
  return statusLabels[profile.status] ?? ['확인 중', 'inactive'];
}

function editor(profile, draft, protocols) {
  const protocol = protocols.find(option => option.id === draft.protocol);
  const fixed = draft.protocol === 'emulator-http';
  const [status, tone] = statusLabels[profile.status] ?? ['확인 중', 'inactive'];
  return panel(`${escapeHtml(profile.serverId)} 연결 프로필`,
    '프로토콜과 접속 정보를 JSON으로 저장합니다. 시험 지원 프로토콜은 클라우드 에뮬레이터와 연결됩니다.',
    `<div class="admin-editor">
      <div class="admin-profile-meta"><span class="admin-status ${tone}">${status}</span><span>RACK ${escapeHtml(profile.rack)} · rev ${escapeHtml(profile.revision)}</span></div>
      <section class="admin-diagnostics" aria-label="저장된 프로필의 진단 결과">
        <div class="admin-diagnostic-results">${diagnostics(profile)}</div>
        <div class="admin-actions">
          <button type="button" class="admin-button" data-admin-test aria-describedby="admin-test-note">저장 프로필 연결 시험</button>
          <span class="admin-feedback" id="admin-test-note" role="status" aria-live="polite"></span>
        </div>
        <small class="admin-poll-feedback" role="status"></small>
      </section>
      <form class="admin-form">
        <input type="hidden" name="revision" value="${escapeHtml(draft.revision)}">
        <div class="admin-fields">
          <label class="admin-wide">연동 프로토콜
            <select name="protocol">${protocols.map(option => `<option value="${escapeHtml(option.id)}" ${option.id === draft.protocol ? 'selected' : ''}>${escapeHtml(option.label)}${option.labActive ? ' · 시험 지원' : ''}</option>`).join('')}</select>
          </label>
          ${protocol?.labActive && !fixed ? '<div class="admin-wide"><button type="button" class="admin-button admin-defaults" data-admin-defaults>시험 기본값 적용</button></div>' : ''}
          <label>관리 호스트<input name="host" value="${escapeHtml(draft.host)}" placeholder="server.lab.example" ${protocol?.hostRequired ? 'required' : ''} maxlength="253" ${fixed ? 'readonly' : ''}></label>
          <label>포트<input name="port" type="number" value="${escapeHtml(draft.port)}" min="1" max="65535" required ${fixed ? 'readonly' : ''}></label>
          <label class="admin-wide">API / 원격 경로<input name="path" value="${escapeHtml(draft.path)}" maxlength="250" placeholder="/api/metrics" ${protocol?.pathRequired ? 'required' : ''} ${fixed || !protocol?.pathRequired ? 'readonly' : ''}></label>
          <label>수집 주기 (초)<input name="intervalSeconds" type="number" value="${escapeHtml(draft.intervalSeconds)}" min="5" max="86400" required></label>
          <label>타임아웃 (ms)<input name="timeoutMs" type="number" value="${escapeHtml(draft.timeoutMs)}" min="100" max="60000" required></label>
          <label class="admin-wide">자격증명 참조<input name="credentialRef" value="${escapeHtml(draft.credentialRef)}" maxlength="96" placeholder="예시 host-agent-srv-01" ${fixed ? 'readonly' : ''}>
            <small>비밀번호나 토큰 대신 별칭만 입력합니다.</small>
          </label>
        </div>
        <label class="admin-toggle"><input type="checkbox" name="enabled" ${draft.enabled ? 'checked' : ''}>프로필 활성화</label>
        ${protocol ? protocolSettings(protocol) : ''}
        <div class="admin-actions">
          <button type="submit" class="admin-button primary">프로필 저장</button>
          <button type="button" class="admin-button" data-admin-reset>되돌리기</button>
          <span class="admin-feedback" role="status" aria-live="polite"></span>
        </div>
      </form>
      <details class="admin-json"><summary>설정 JSON 보기</summary><pre><code></code></pre></details>
    </div>`);
}

async function getJson(path, options) {
  const response = await fetch(path, { signal: AbortSignal.timeout(8000), ...options });
  const body = await response.json();
  if (!response.ok) throw new Error(body.error || `HTTP ${response.status}`);
  return body;
}

export function mountAdmin(container, { captureMode = false, readOnly = false } = {}) {
  const changesLocked = captureMode || readOnly;
  let mode = 'profiles';
  let catalog;
  let selected;
  let draft;
  let requestPending = false;
  let savedMessage = '';
  let testMessage = '';
  const root = document.createElement('div');
  root.className = 'admin-page';
  root.innerHTML = `
    <div class="page-title"><div><h1>관리 설정</h1><p>서버별 수집 설정과 현황 화면의 데이터 출처를 관리합니다.</p></div><span class="label">시험 환경</span></div>
    <div class="admin-nav" aria-label="관리 메뉴">
      <button data-admin-view="profiles" aria-pressed="true">서버 연결 프로필</button>
      <button data-admin-view="sources" aria-pressed="false">지표 출처·연동 분석</button>
    </div><div class="admin-content"></div>`;
  container.replaceChildren(root);
  const body = root.querySelector('.admin-content');

  function select(profile) {
    selected = profile;
    draft = payloadFrom(profile);
    savedMessage = '';
    testMessage = '';
  }

  function render() {
    for (const button of root.querySelectorAll('[data-admin-view]')) {
      button.setAttribute('aria-pressed', String(button.dataset.adminView === mode));
    }
    if (mode === 'sources') {
      body.innerHTML = matrix();
      return;
    }
    if (!catalog) {
      body.innerHTML = '<p class="admin-notice" role="status">연결 프로필을 불러오는 중입니다.</p>';
      return;
    }
    const list = catalog.profiles.map(profile => {
      const protocol = catalog.protocols.find(option => option.id === profile.protocol);
      const [status, tone] = listStatus(profile);
      const isSelected = selected?.serverId === profile.serverId;
      return `<button class="admin-server" type="button" data-admin-server="${escapeHtml(profile.serverId)}" aria-pressed="${isSelected}">
        <span><strong>${escapeHtml(profile.serverId)}</strong><small>RACK ${escapeHtml(profile.rack)}</small></span>
        <span><span data-admin-protocol-label>${escapeHtml(protocol?.label ?? profile.protocol)}</span><small class="admin-status ${tone}">${status}</small></span>
      </button>`;
    }).join('');
    body.innerHTML = `<div class="admin-layout">
      ${panel('응용서버', `${catalog.profiles.length}대 · 서버별 연결 설정`,
        `<div class="admin-server-list">${list}</div><div class="admin-export">
          <button type="button" class="admin-button" data-admin-export>JSON 내보내기 ↓</button>
          <span role="status" class="admin-export-feedback"></span>
        </div>`)}
      ${selected ? editor(selected, draft, catalog.protocols) : '<p class="admin-notice">조회할 서버가 없습니다.</p>'}
    </div>`;
    if (selected) {
      if (changesLocked) {
        for (const field of body.querySelectorAll('.admin-form input, .admin-form select, .admin-form button')) field.disabled = true;
      }
      updateJson();
      updateTestControls();
      body.querySelector('.admin-form .admin-feedback').textContent = savedMessage;
    }
  }

  function updateJson() {
    body.querySelector('.admin-json code').textContent = JSON.stringify({ serverId: selected.serverId, ...draft }, null, 2);
  }

  function updateTestControls() {
    const testButton = body.querySelector('[data-admin-test]');
    if (!testButton) return;
    const dirty = configurationKeys.some(key => draft[key] !== selected[key]);
    const revisionChanged = catalog.profiles.some(profile => profile.serverId === selected.serverId && profile.revision > selected.revision);
    const unavailable = revisionChanged ? '다른 곳에서 설정이 변경됐습니다. 되돌리기로 최신 설정을 불러오세요.'
      : dirty ? '변경사항을 저장한 뒤 시험할 수 있습니다.'
      : selected.status !== 'lab-active' ? '활성화된 시험 지원 프로필에서 사용할 수 있습니다.' : '';
    testButton.disabled = changesLocked || requestPending || Boolean(unavailable);
    body.querySelector('#admin-test-note').textContent = captureMode ? '캡처 모드에서는 시험 결과를 조회합니다.' : readOnly ? '조회 권한으로 저장된 시험 결과를 확인합니다.' : testMessage || unavailable;
  }

  function updateDiagnostics() {
    const results = body.querySelector('.admin-diagnostic-results');
    if (results) {
      const html = diagnostics(selected);
      if (results.innerHTML !== html) results.innerHTML = html;
    }
    for (const button of body.querySelectorAll('[data-admin-server]')) {
      const profile = catalog.profiles.find(item => item.serverId === button.dataset.adminServer);
      if (!profile) continue;
      const [label, tone] = listStatus(profile);
      const badge = button.querySelector('.admin-status');
      badge.textContent = label;
      badge.className = `admin-status ${tone}`;
      const protocol = catalog.protocols.find(option => option.id === profile.protocol);
      button.querySelector('[data-admin-protocol-label]').textContent = protocol?.label ?? profile.protocol;
    }
    updateTestControls();
  }

  function replaceSavedProfile(profile) {
    const index = catalog.profiles.findIndex(item => item.serverId === profile.serverId);
    catalog.profiles[index] = profile;
  }

  async function refreshDiagnostics() {
    if (!root.isConnected) return;
    try {
      if (mode !== 'profiles' || !selected || requestPending) return;
      const initialSelected = selected;
      const { profiles } = await getJson('/api/admin/profiles');
      if (!root.isConnected || mode !== 'profiles' || requestPending || selected !== initialSelected) return;
      for (const profile of profiles) {
        const previous = catalog.profiles.find(item => item.serverId === profile.serverId);
        if (previous && profile.revision >= previous.revision) replaceSavedProfile(profile);
        if (profile.serverId === selected.serverId && profile.revision === selected.revision) selected = profile;
      }
      updateDiagnostics();
      body.querySelector('.admin-poll-feedback').textContent = '';
    } catch {
      const feedback = body.querySelector('.admin-poll-feedback');
      if (feedback && !requestPending) feedback.textContent = '최신 자동 수집 결과를 조회하지 못했습니다.';
    } finally {
      if (root.isConnected) setTimeout(refreshDiagnostics, 5000);
    }
  }

  async function loadProfiles() {
    catalog = null;
    render();
    try {
      catalog = await getJson('/api/admin/profiles');
      if (catalog.profiles.length) select(catalog.profiles[0]);
      render();
    } catch {
      if (mode === 'profiles') {
        body.innerHTML = '<div class="admin-notice" role="status">연결 프로필을 불러오지 못했습니다. <button type="button" class="admin-button" data-admin-retry>다시 시도</button></div>';
      }
    }
  }

  root.addEventListener('click', async event => {
    const button = event.target.closest('button');
    if (!button || requestPending) return;
    if (button.dataset.adminView) {
      mode = button.dataset.adminView;
      if (mode === 'profiles' && !catalog) await loadProfiles();
      else render();
    } else if (button.dataset.adminServer) {
      select(catalog.profiles.find(profile => profile.serverId === button.dataset.adminServer));
      render();
      body.querySelector('[data-admin-server][aria-pressed="true"]')?.focus();
    } else if ('adminReset' in button.dataset) {
      select(catalog.profiles.find(profile => profile.serverId === selected.serverId));
      render();
      body.querySelector('[data-admin-reset]')?.focus();
    } else if ('adminDefaults' in button.dataset) {
      const protocol = catalog.protocols.find(option => option.id === draft.protocol);
      draft = { ...draft, ...defaultsFor(protocol) };
      savedMessage = '';
      testMessage = '';
      render();
      body.querySelector('[data-admin-defaults]')?.focus();
    } else if ('adminTest' in button.dataset) {
      if (changesLocked) return;
      requestPending = true;
      const fields = [...body.querySelectorAll('.admin-form input,.admin-form select,.admin-form button')];
      fields.forEach(element => { element.disabled = true; });
      testMessage = '저장된 설정으로 시험 중…';
      updateTestControls();
      try {
        const { test, profile } = await getJson(`/api/admin/profiles/${encodeURIComponent(selected.serverId)}/test`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ revision: selected.revision }),
          signal: AbortSignal.timeout(selected.timeoutMs + 5000),
        });
        selected = { ...profile, test };
        replaceSavedProfile(selected);
        testMessage = test.status === 'success' ? '연결 시험 성공' : '연결 시험 실패 · 원인은 시험 결과를 확인하세요.';
        updateDiagnostics();
      } catch (error) {
        testMessage = error.name === 'TimeoutError' ? '연결 시험 응답 대기시간을 초과했습니다.' : error.message;
      } finally {
        requestPending = false;
        fields.forEach(element => { element.disabled = false; });
        updateTestControls();
        body.querySelector('[data-admin-test]')?.focus();
      }
    } else if ('adminRetry' in button.dataset) {
      await loadProfiles();
    } else if ('adminExport' in button.dataset) {
      try {
        const exported = await getJson('/api/admin/profiles/export');
        const file = new Blob([JSON.stringify(exported, null, 2)], { type: 'application/json' });
        const url = URL.createObjectURL(file);
        const link = Object.assign(document.createElement('a'), { href: url, download: 'smartship-server-profiles.json' });
        link.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      } catch {
        const feedback = body.querySelector('.admin-export-feedback');
        if (feedback) feedback.textContent = 'JSON 내보내기에 실패했습니다.';
      }
    }
  });

  root.addEventListener('input', event => {
    const form = event.target.closest('.admin-form');
    if (!form || event.target.name === 'protocol') return;
    draft = readForm(form);
    updateJson();
    testMessage = '';
    updateTestControls();
    body.querySelector('.admin-form .admin-feedback').textContent = '';
  });

  root.addEventListener('change', event => {
    if (event.target.name !== 'protocol') return;
    const protocol = catalog.protocols.find(option => option.id === event.target.value);
    const previous = readForm(event.target.form);
    const sameAsSaved = protocol.id === selected.protocol;
    draft = {
      ...previous,
      ...(sameAsSaved ? { host: selected.host, port: selected.port, path: selected.path, credentialRef: selected.credentialRef } : defaultsFor(protocol)),
    };
    savedMessage = '';
    testMessage = '';
    render();
    body.querySelector('[name="protocol"]').focus();
  });

  root.addEventListener('submit', async event => {
    event.preventDefault();
    if (changesLocked || requestPending) return;
    draft = readForm(event.target);
    const fieldset = [...event.target.querySelectorAll('input,select,button')];
    const feedback = body.querySelector('.admin-form .admin-feedback');
    requestPending = true;
    fieldset.forEach(element => { element.disabled = true; });
    testMessage = '';
    updateTestControls();
    feedback.textContent = '저장 중…';
    try {
      const { profile } = await getJson('/api/admin/profiles/' + encodeURIComponent(selected.serverId), {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(draft),
      });
      replaceSavedProfile(profile);
      select(profile);
      savedMessage = '저장했습니다.';
      render();
      body.querySelector('button[type="submit"]')?.focus();
    } catch (error) {
      feedback.textContent = error.message;
    } finally {
      requestPending = false;
      fieldset.forEach(element => { element.disabled = false; });
      updateTestControls();
    }
  });

  loadProfiles();
  if (!captureMode) setTimeout(refreshDiagnostics, 5000);
}
