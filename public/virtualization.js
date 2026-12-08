import { redirectToLogin } from '/access.js';

const number = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 1 });
const timestamp = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', dateStyle: 'medium', timeStyle: 'medium',
});
const types = { qemu: 'VM', lxc: 'LXC' };
const states = {
  online: ['온라인', 'normal'], offline: ['오프라인', 'critical'], running: ['실행 중', 'normal'],
  stopped: ['중지', 'unknown'], paused: ['일시정지', 'warning'], unknown: ['미확인', 'unknown'],
};
const entities = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const html = value => String(value ?? '').replace(/[&<>"']/g, character => entities[character]);
const format = value => Number.isFinite(value) ? number.format(value) : '—';
const percent = value => Number.isFinite(value) ? format(value) + '%' : '—';
const pageSize = 20;

function bytes(value) {
  if (!Number.isFinite(value) || value < 0) return '—';
  const units = ['B', 'KiB', 'MiB', 'GiB', 'TiB', 'PiB'];
  const level = value >= 1024 ? Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1024))) : 0;
  return format(value / 1024 ** level) + ' ' + units[level];
}

function formatTime(value) {
  return value && Number.isFinite(Date.parse(value)) ? timestamp.format(new Date(value)) + ' KST' : '—';
}

function stateBadge(state) {
  const [label, tone] = Object.hasOwn(states, state) ? states[state] : states.unknown;
  return `<span class="badge ${tone}"><i></i>${label}</span>`;
}

function meter(value, tone, label) {
  return Number.isFinite(value)
    ? `<progress class="pve-meter pve-meter--${tone}" max="100" value="${Math.max(0, Math.min(100, value))}" aria-label="${label}"></progress>`
    : '<span class="pve-meter pve-meter--missing" aria-hidden="true"></span>';
}

function hostCard(node, counts, selected) {
  const memoryPercent = Number.isFinite(node.memoryBytes) && node.maxMemoryBytes > 0
    ? node.memoryBytes / node.maxMemoryBytes * 100 : null;
  return `<button type="button" class="pve-host" data-pve-node="${html(node.name)}" aria-pressed="${selected === node.name}">
    <span class="pve-host-title"><strong>${html(node.name)}</strong>${stateBadge(node.status)}</span>
    <span class="pve-meter-line"><span>CPU</span><strong>${percent(node.cpuPercent)}</strong></span>
    ${meter(node.cpuPercent, 'cpu', '호스트 CPU 사용률')}
    <span class="pve-meter-line pve-memory"><span>RAM</span><strong>${bytes(node.memoryBytes)} / ${bytes(node.maxMemoryBytes)}</strong></span>
    ${meter(memoryPercent, 'memory', '호스트 메모리 사용률')}
    <span class="pve-host-foot"><span>CPU ${format(node.cpus)}</span><span>VM ${counts.qemu ?? 0}</span><span>LXC ${counts.lxc ?? 0}</span></span>
  </button>`;
}

function guestRow(guest) {
  const kind = Object.hasOwn(types, guest.type) ? types[guest.type] : '—';
  return `<tr>
    <th scope="row"><strong>${html(guest.name || '이름 미제공')}</strong><span class="pve-guest-id">${kind} ${html(guest.vmid)}${guest.template ? ' · 템플릿' : ''}</span></th>
    <td>${html(guest.node || '—')}</td>
    <td>${stateBadge(guest.status)}</td>
    <td><div class="pve-table-cpu"><span>${percent(guest.cpuPercent)} <span class="pve-dim">${format(guest.cpus)} vCPU</span></span>${meter(guest.cpuPercent, 'cpu', '게스트 CPU 사용률')}</div></td>
    <td>${bytes(guest.memoryBytes)} <span class="pve-dim">/ ${bytes(guest.maxMemoryBytes)}</span></td>
    <td>${bytes(guest.maxDiskBytes)}</td>
    <td>${bytes(guest.netInBytes)} <span class="pve-dim">/</span> ${bytes(guest.netOutBytes)}</td>
  </tr>`;
}

export function mountVirtualization(container, { captureMode = false, mode = 'SIMUL' } = {}) {
  const real = mode === 'REAL';
  const root = document.createElement('section');
  root.className = 'pve-view';
  root.dataset.ready = 'false';
  root.innerHTML = `
    <header class="page-title pve-title"><div><h1>Proxmox 가상화</h1><p>호스트 부하와 VM·LXC 운영 현황을 조회합니다.</p></div>
      <span class="label" data-pve-source>데이터 대기</span>
    </header>
    <div class="pve-message" role="status" data-pve-message>Proxmox 수집 결과를 조회하는 중입니다.</div>
    <section class="pve-summary" aria-label="가상화 현황 요약" data-pve-summary></section>
    <section class="pve-panel" aria-labelledby="pve-hosts-title">
      <div class="pve-panel-head"><div><h2 id="pve-hosts-title">물리 호스트</h2><p>호스트를 선택하면 해당 VM·LXC 목록으로 좁혀집니다.</p></div></div>
      <div class="pve-hosts" data-pve-hosts></div>
    </section>
    <section class="pve-panel" aria-labelledby="pve-guests-title">
      <div class="pve-panel-head"><div><h2 id="pve-guests-title">게스트 인벤토리</h2><p>${real ? 'Proxmox API 토큰에 조회 권한이 있는 항목' : '호스트별 VM 및 LXC 목록'}</p></div></div>
      <div class="pve-filters">
        <label>호스트<select data-pve-filter="node"><option value="">전체 호스트</option></select></label>
        <label>유형<select data-pve-filter="type"><option value="">전체 유형</option><option value="qemu">VM</option><option value="lxc">LXC</option></select></label>
        <label>상태<select data-pve-filter="state"><option value="">전체 상태</option><option value="running">실행 중</option><option value="stopped">중지</option><option value="paused">일시정지</option><option value="unknown">미확인</option></select></label>
        <label>이름·ID 검색<input type="search" data-pve-filter="search" placeholder="예: 101"></label>
      </div>
      <div class="pve-table-wrap" tabindex="0" aria-label="가상화 게스트 목록">
        <table class="pve-table"><thead><tr>
          <th scope="col">게스트</th><th scope="col">호스트</th><th scope="col">상태</th>
          <th scope="col">CPU</th><th scope="col">RAM 사용 / 할당</th><th scope="col">디스크 할당</th><th scope="col">네트워크 수신 / 송신</th>
        </tr></thead><tbody data-pve-guests></tbody></table>
      </div>
      <div class="pve-pagination">
        <p data-pve-count aria-live="polite"></p>
        <div><button type="button" data-pve-page="prev">이전</button><button type="button" data-pve-page="next">다음</button></div>
      </div>
    </section>
    <aside class="pve-scope"><h2>지표 기준</h2>
      <p>디스크 할당은 Proxmox의 게스트 디스크 설정 기준입니다. 네트워크 수신·송신은 API 누적 바이트입니다. 대시(—)는 API에 해당 값이 없음을 뜻합니다.</p>
      <p>게스트 IP와 파일시스템 정보는 QEMU Guest Agent 지원과 설정을 확인하세요. 내부 프로세스와 서비스 상태는 게스트 OS에서 별도 계측합니다.</p>
    </aside>`;
  container.replaceChildren(root);

  const elements = {
    source: root.querySelector('[data-pve-source]'),
    message: root.querySelector('[data-pve-message]'),
    summary: root.querySelector('[data-pve-summary]'),
    hosts: root.querySelector('[data-pve-hosts]'),
    guests: root.querySelector('[data-pve-guests]'),
    count: root.querySelector('[data-pve-count]'),
    node: root.querySelector('[data-pve-filter=node]'),
    type: root.querySelector('[data-pve-filter=type]'),
    state: root.querySelector('[data-pve-filter=state]'),
    search: root.querySelector('[data-pve-filter=search]'),
    prev: root.querySelector('[data-pve-page=prev]'),
    next: root.querySelector('[data-pve-page=next]'),
  };
  let data = { nodes: [], guests: [], status: 'loading' };
  let page = 0;
  let nodeOptions;

  function renderGuests() {
    const search = elements.search.value.trim().toLocaleLowerCase('ko-KR');
    const node = elements.node.value;
    const type = elements.type.value;
    const state = elements.state.value;
    const selected = data.guests.filter(guest =>
      (!node || guest.node === node) && (!type || guest.type === type) &&
      (!state || guest.status === state) &&
      (!search || `${guest.name ?? ''} ${guest.vmid ?? ''}`.toLocaleLowerCase('ko-KR').includes(search))
    );
    const pageCount = Math.max(1, Math.ceil(selected.length / pageSize));
    page = Math.min(page, pageCount - 1);
    const offset = page * pageSize;
    const visible = selected.slice(offset, offset + pageSize);
    elements.guests.innerHTML = visible.length ? visible.map(guestRow).join('') : `<tr><td colspan="7" class="pve-empty">${data.guests.length ? '필터에 해당하는 게스트가 없습니다.' : '조회된 게스트가 없습니다.'}</td></tr>`;
    elements.count.textContent = selected.length
      ? `${format(selected.length)}대 중 ${format(offset + 1)}–${format(offset + visible.length)}대 · ${page + 1}/${pageCount} 페이지`
      : '0대';
    elements.prev.disabled = page === 0;
    elements.next.disabled = page >= pageCount - 1;
    for (const button of elements.hosts.querySelectorAll('[data-pve-node]')) {
      button.setAttribute('aria-pressed', String(button.dataset.pveNode === node));
    }
  }

  function render() {
    const stale = data.stale || data.status === 'error';
    root.dataset.ready = String(data.status !== 'loading');
    elements.source.textContent = data.source ? 'Proxmox API' : '데이터 대기';
    elements.message.classList.toggle('pve-message--stale', Boolean(stale));
    if (data.status === 'unconfigured') {
      elements.message.textContent = '등록된 Proxmox 연결이 없습니다.';
    } else if (data.status === 'loading') {
      elements.message.textContent = '첫 수집 결과를 기다리는 중입니다.';
    } else if (stale) {
      const note = data.collectedAt ? '마지막 성공 결과를 표시합니다 · ' + formatTime(data.collectedAt) : '성공한 수집 결과가 없습니다.';
      elements.message.textContent = `${data.error ? '최근 수집 실패' : '수집 지연'} · ${note}${data.error?.message ? ' · ' + data.error.message : ''}`;
    } else {
      elements.message.textContent = '마지막 수집 성공 · ' + formatTime(data.collectedAt);
    }
    const hostStats = new Map();
    for (const guest of data.guests) {
      const counts = hostStats.get(guest.node) ?? { qemu: 0, lxc: 0 };
      if (Object.hasOwn(types, guest.type)) counts[guest.type] += 1;
      hostStats.set(guest.node, counts);
    }
    const nodes = [...new Set([...data.nodes.map(node => node.name), ...hostStats.keys()].filter(Boolean))].sort();
    const signature = JSON.stringify(nodes);
    if (signature !== nodeOptions) {
      const current = elements.node.value;
      elements.node.innerHTML = '<option value="">전체 호스트</option>' + nodes
        .map(node => `<option value="${html(node)}">${html(node)}</option>`).join('');
      if (nodes.includes(current)) elements.node.value = current;
      nodeOptions = signature;
    }
    const focusNode = document.activeElement?.dataset.pveNode;
    elements.hosts.innerHTML = data.nodes.length
      ? data.nodes.map(node => hostCard(node, hostStats.get(node.name) ?? {}, elements.node.value)).join('')
      : '<p class="pve-empty">조회된 호스트가 없습니다.</p>';
    if (focusNode) {
      [...elements.hosts.children].find(item => item.dataset.pveNode === focusNode)?.focus({ preventScroll: true });
    }
    const counters = [
      ['호스트', data.nodes.length, data.nodes.filter(node => node.status === 'online').length + '대 온라인', 'host'],
      ['가상 머신', data.guests.filter(guest => guest.type === 'qemu').length, 'QEMU VM', 'vm'],
      ['컨테이너', data.guests.filter(guest => guest.type === 'lxc').length, 'LXC', 'lxc'],
      ['실행 중 게스트', data.guests.filter(guest => guest.status === 'running').length, 'VM·LXC 합계', 'running'],
    ];
    elements.summary.innerHTML = counters.map(([label, value, note, style]) => `
      <article class="metric pve-kpi pve-kpi--${style}">
        <span class="metric-label">${label}</span><strong>${data.collectedAt ? format(value) : '—'}</strong>
        <small>${data.collectedAt ? note : '수집 대기'}</small>
      </article>`).join('');
    renderGuests();
  }

  for (const input of [elements.node, elements.type, elements.state, elements.search]) {
    input.addEventListener(input === elements.search ? 'input' : 'change', () => {
      page = 0;
      renderGuests();
    });
  }
  elements.hosts.addEventListener('click', event => {
    const button = event.target.closest('[data-pve-node]');
    if (!button) return;
    elements.node.value = elements.node.value === button.dataset.pveNode ? '' : button.dataset.pveNode;
    page = 0;
    renderGuests();
  });
  elements.prev.addEventListener('click', () => { page -= 1; renderGuests(); });
  elements.next.addEventListener('click', () => { page += 1; renderGuests(); });

  async function refresh() {
    if (!root.isConnected) return;
    try {
      const response = await fetch('/api/virtualization?mode=' + mode, { signal: AbortSignal.timeout(5000) });
      if (response.status === 401) {
        redirectToLogin();
        return;
      }
      if (!response.ok) throw new Error('API 상태 코드');
      const snapshot = await response.json();
      if (snapshot.source !== (real ? 'proxmox' : 'lab') || !Array.isArray(snapshot.nodes) || !Array.isArray(snapshot.guests)) {
        throw new Error('API 응답 형식');
      }
      data = snapshot;
    } catch {
      data = { ...data, status: 'error', error: { message: '가상화 상태를 조회할 수 없습니다.' } };
    }
    if (!root.isConnected) return;
    render();
    if (!captureMode || data.status === 'loading') setTimeout(refresh, data.status === 'loading' ? 1000 : 15000);
  }

  render();
  void refresh();
}
