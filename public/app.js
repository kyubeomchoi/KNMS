import { attachAccess, redirectToLogin } from '/access.js';
import { mountAdmin } from '/admin.js';
import { mountMetrics } from '/metrics.js';
import { mountStructure } from '/structure.js';
import { mountProvisioning } from '/provisioning.js';
import { mountOperations } from '/operations.js';
import { mountVirtualization } from '/virtualization.js';
import { mountAlarms } from '/alarms.js';
import { mountRealHosts } from '/real-hosts.js';
import { mountProbeHistory } from '/probe-history.js';

const query = new URLSearchParams(location.search);
const captureMode = query.get('capture') === '1';
const mode = query.get('mode')?.toUpperCase() === 'REAL' ? 'REAL' : 'SIMUL';
const captureToggle = document.querySelector('#capture-toggle');
document.body.classList.toggle('capture-mode', captureMode);
document.body.dataset.dataMode = mode;
document.querySelector('#data-mode-badge').textContent = mode;
document.querySelector('#mode-site').textContent = mode === 'REAL' ? '실연동 관제' : '통합 관제';
document.querySelector('#mode-site-note').textContent = mode === 'REAL' ? '수집 원천별 조회' : '함내 관제';
if (mode === 'REAL') document.querySelector('#health').textContent = '실연동 조회';
for (const button of document.querySelectorAll('.data-mode-switch button')) {
  button.setAttribute('aria-pressed', String(button.dataset.mode === mode));
  button.addEventListener('click', () => {
    if (button.dataset.mode === mode) return;
    const target = new URL(location.href);
    target.searchParams.set('mode', button.dataset.mode);
    location.assign(target);
  });
}
const content = document.querySelector('#content');
const access = await attachAccess(document.querySelector('.connection'));
const names = {
  overview: '통합현황', topology: '네트워크 토폴로지', facilities: '설비 현황',
  racks: '랙 실장도', assets: '자산 인벤토리', traffic: '트래픽 발생',
  quality: '호 설정 품질', processing: '트래픽 처리', alarms: '장애 발생',
  availability: '설비 가용률', resources: '서버 자원', admin: '관리자 설정', operations: '운용 점검', virtualization: 'Proxmox 가상화',
  provisioning: '개통 대시보드', 'provisioning-resources': '통신 자원',
  'provisioning-requests': '개통·변경·해지', 'provisioning-status': '개통 작업 현황',
};
const captureNotes = {
  overview: '전체 장비 상태, 두 랙의 배치, 트래픽 및 활성 장애를 확인합니다.',
  topology: '그룹을 선택해 장비 수와 관측 상태, 연결 경로를 확인합니다.',
  facilities: '설비 유형별 보유 수량과 정상·주의·장애·미수집 분포를 비교합니다.',
  racks: '42U 랙 2개의 배치와 서버별 U 위치, 수집 지표를 확인합니다.',
  assets: 'ID·유형·상태로 관제 자산을 검색합니다. 페이지당 25대씩 표시합니다.',
  traffic: '트래픽의 시간대별 수신·송신과 주간 전송량을 비교합니다.',
  quality: '5G 절차의 시도 수와 성공률을 비교하고 HTTPS 서비스 응답 이력을 확인합니다.',
  processing: 'GTP·PDCP·Ethernet 트래픽과 절차 성공률을 비교합니다.',
  alarms: '활성 및 해제 장애를 등급과 설비 유형으로 확인합니다.',
  availability: '관측 구간의 가용률·관측률과 장애 시간 지표를 확인합니다.',
  resources: 'CPU, 메모리, 디스크, NIC별 최신 수집 표본과 상위 서버를 확인합니다.',
  admin: '서버별 연결 설정과 최근 자동 수집·수동 시험의 결과 및 지표 출처를 확인합니다.',
  virtualization: 'Proxmox 호스트 5대와 API로 볼 수 있는 VM·LXC의 상태와 자원 사용량을 확인합니다.',
  operations: 'DB와 수집 상태, 실패 또는 대조가 필요한 개통 작업을 확인합니다.',
  provisioning: '승인된 통신 자원과 개통 작업 상태를 요약합니다.',
  'provisioning-resources': '번호·단말·SIM·IP 보유 및 할당, 등록 승인과 제작 이력을 확인합니다.',
  'provisioning-requests': '가입자의 개통·변경·해지 요청과 승인·전송 절차를 확인합니다.',
  'provisioning-status': '개통 작업과 가입자 상태를 조회하고 처리 및 대조 결과를 추적합니다.',
};
const states = { normal: '정상', critical: '장애', warning: '주의', unknown: '미수집' };
const colors = { normal: '#48e4cb', critical: '#ff748d', warning: '#ffc376', unknown: '#6e85aa' };
const time = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
const dayTime = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const badge = (state) => `<span class="badge ${state}"><i></i>${states[state] ?? '미수집'}</span>`;
let data;
let view;
let structure;
let alarmView;
let probeHistory;
let qualityCharts;
let filter = '';
let assetPage = 0;
const assetPageSize = 25;
const realHostViews = new Set(['overview', 'assets', 'resources', 'operations']);

function heading(title, description) {
  return `<div class="page-title"><div><h1>${title}</h1><p>${description}</p></div></div>`;
}

function alarmTable(alarms) {
  if (!alarms.length) return '<p class="empty">표시할 장애가 없습니다.</p>';
  return `<div class="scroll"><table><thead><tr><th>등급</th><th>대상</th><th>발생 시각</th></tr></thead><tbody>
    ${alarms.map(alarm => `<tr><td>${badge(alarm.severity)}</td><td><strong>${alarm.asset}</strong></td><td>${dayTime.format(new Date(alarm.opened))}</td></tr>`).join('')}
    </tbody></table></div>`;
}

function rackPreview(assets) {
  return [1, 2].map(rack => {
    const servers = assets.filter(asset => asset.rack === rack);
    return `<a href="#racks" class="visual-rack"><div class="cabinet" aria-hidden="true"><div class="rack-cap"></div><div class="rack-face">
      ${servers.map(server => `<div class="chassis ${server.state}"><i></i><b></b><em></em></div>`).join('')}
      </div><div class="rack-side"></div></div><span class="visual-rack-label"><strong>RACK–0${rack}</strong><small>${servers.length}대 실장</small></span></a>`;
  }).join('');
}

function overview(assets, alarms) {
  const count = state => assets.filter(asset => asset.state === state).length;
  const active = alarms.filter(alarm => !alarm.cleared);
  const cards = [
    ['관제 자산', assets.length, '등록된 관제 자산', '◇', 'neutral', 'assets'],
    ['정상 자산', count('normal'), '최근 수집 기준', '✓', 'normal', 'facilities'],
    ['장애 자산', count('critical'), '최근 수집 기준', '△', 'critical', 'alarms'],
    ['주의 자산', count('warning'), '최근 수집 기준', '!', 'warning', 'alarms'],
  ];
  const stateOrder = ['normal', 'warning', 'critical', 'unknown'];
  const ring = stateOrder.map((state, index) => {
    const start = stateOrder.slice(0, index).reduce((total, s) => total + count(s), 0) / assets.length * 100;
    return `${colors[state]} ${start}% ${start + count(state) / assets.length * 100}%`;
  }).join(', ');

  return heading('통합현황', '자산, 랙 배치 및 네트워크 수집 상태') +
    `<section class="metrics" aria-label="자산 상태 요약">${cards.map(([name, value, detail, icon, state, target]) =>
      `<a class="metric" href="#${target}"><span class="metric-label">${name}<i class="${state}" aria-hidden="true">${icon}</i></span><strong>${value.toLocaleString('ko-KR')}</strong><small>${detail}</small></a>`
    ).join('')}</section>
    <section class="upper">
      <article class="panel visual-panel"><div class="panel-head"><div><h2>함내 네트워크 구성</h2><p>물리서버 5대 · 랙 2개</p></div><a class="link" href="#topology">토폴로지 <span aria-hidden="true">↗</span></a></div>
        <div class="floor"><div class="floor-plane"></div><div class="rack-network" aria-hidden="true"></div><div class="floor-racks">${rackPreview(assets)}</div>
          <div class="floor-legend"><span>${badge('normal')}</span><span>${badge('warning')}</span><span>${badge('critical')}</span><span>${badge('unknown')}</span></div>
        </div>
      </article>
      <article class="panel state-panel"><div class="panel-head"><div><h2>장비 상태 분포</h2><p>관제 인벤토리 기준</p></div></div>
        <div class="status-ring" style="--ring: conic-gradient(${ring})" aria-hidden="true"><div><strong>${assets.length}</strong><small>전체 자산</small></div></div>
        <div class="distribution">${stateOrder.map(state => `<div><span><i class="${state}"></i>${states[state]}</span><b>${count(state)}대</b></div>`).join('')}</div>
      </article>
    </section>
    <section class="lower">
      <article class="panel"><div class="panel-head"><div><h2>네트워크 트래픽</h2><p>최근 24시간 · Mbps</p></div><a class="link" href="#traffic">상세 <span aria-hidden="true">↗</span></a></div>
        <div class="legend"><span>수신</span><span>송신</span></div>
        <div class="chart"><canvas id="traffic" role="img" aria-label="24시간 트래픽 수신 및 송신 추이"></canvas></div>
      </article>
      <article class="panel"><div class="panel-head"><div><h2>활성 장애 · 주의</h2><p>미해제 이벤트 ${active.length}건 · KST</p></div><a class="link" href="#alarms">전체 <span aria-hidden="true">↗</span></a></div>${alarmTable(active.slice(0, 5))}</article>
    </section>`;
}

function fillAssets() {
  const search = filter.trim().toLowerCase();
  const matching = data.snapshot.assets.filter(asset =>
    [asset.id, asset.type, states[asset.state]].some(value => value?.toLowerCase().includes(search))
  );
  const maxPage = Math.max(0, Math.ceil(matching.length / assetPageSize) - 1);
  assetPage = Math.min(assetPage, maxPage);
  const offset = assetPage * assetPageSize;
  document.querySelector('#asset-count').textContent = `${matching.length}대`;
  document.querySelector('#asset-prev').disabled = assetPage === 0;
  document.querySelector('#asset-next').disabled = assetPage === maxPage;
  document.querySelector('#asset-pagination').textContent = `${assetPage + 1} / ${maxPage + 1} 페이지`;
  document.querySelector('#asset-list').innerHTML = matching.length ? `<div class="scroll"><table><thead><tr><th>자산 ID</th><th>유형</th><th>상태</th><th>랙</th><th>CPU</th></tr></thead><tbody>
    ${matching.slice(offset, offset + assetPageSize).map(asset => `<tr><td><strong>${asset.id}</strong></td><td>${asset.type}</td><td>${badge(asset.state)}</td><td>${asset.rack ?? '—'}</td><td>${asset.cpu == null ? '—' : asset.cpu + '%'}</td></tr>`).join('')}</tbody></table></div>` : '<p class="empty">조건에 맞는 자산이 없습니다.</p>';
}

function drawTraffic() {
  const canvas = document.querySelector('#traffic');
  if (!canvas) return;
  const traffic = data.snapshot.traffic;
  if (!traffic?.length) return;
  const { width, height } = canvas.getBoundingClientRect();
  if (!width || !height) return;
  const scale = devicePixelRatio || 1;
  canvas.width = width * scale;
  canvas.height = height * scale;
  const ctx = canvas.getContext('2d');
  ctx.scale(scale, scale);
  const left = 33, right = width - 11, top = 14, bottom = height - 26;
  const maximum = Math.max(120, Math.ceil(Math.max(...traffic.map(point => Math.max(point.rx, point.tx))) / 30) * 30);
  const y = value => bottom - value / maximum * (bottom - top);
  const x = hour => left + hour / 23 * (right - left);
  ctx.font = '11px system-ui';
  for (const value of [0, maximum / 4, maximum / 2, maximum * .75, maximum]) {
    ctx.fillStyle = '#8b9fba';
    ctx.fillText(value, 0, y(value) + 4);
    ctx.strokeStyle = '#20354c';
    ctx.beginPath();
    ctx.moveTo(left, y(value));
    ctx.lineTo(right, y(value));
    ctx.stroke();
  }
  for (const hour of width < 400 ? [0, 6, 12, 18, 23] : [0, 4, 8, 12, 16, 20, 23]) {
    ctx.textAlign = hour === 23 ? 'right' : 'center';
    ctx.fillText(String(hour).padStart(2, '0') + ':00', x(hour), height - 6);
  }
  for (const [key, color] of [['rx', '#48e4cb'], ['tx', '#7f9cff']]) {
    const points = traffic.map(point => [x(point.hour), y(point[key])]);
    ctx.beginPath();
    points.forEach(([px, py], i) => i ? ctx.lineTo(px, py) : ctx.moveTo(px, py));
    ctx.strokeStyle = color;
    ctx.lineWidth = 2;
    ctx.lineJoin = 'round';
    ctx.stroke();
    ctx.lineTo(points.at(-1)[0], bottom);
    ctx.lineTo(points[0][0], bottom);
    ctx.closePath();
    const gradient = ctx.createLinearGradient(0, top, 0, bottom);
    gradient.addColorStop(0, color + '30');
    gradient.addColorStop(1, color + '02');
    ctx.fillStyle = gradient;
    ctx.fill();
  }
}

function render({ entering = false } = {}) {
  if (mode === 'REAL') {
    if (entering) {
      content.setAttribute('aria-busy', 'false');
      if (view === 'virtualization') mountVirtualization(content, { captureMode, mode });
      else if (realHostViews.has(view)) mountRealHosts(content, { title: names[view], captureMode });
      else {
        content.innerHTML = heading(names[view], '실연동 원천') +
          '<article class="panel real-source-empty"><h2>이 화면에 연결된 실연동 원천이 없습니다.</h2><p>Linux Agent 현황과 Proxmox 가상화를 각각 조회할 수 있습니다.</p><a class="link" href="#resources">서버 자원 보기 ↗</a> <a class="link" href="#virtualization">Proxmox 가상화 보기 ↗</a></article>';
      }
    }
    return;
  }
  if (view === 'admin') {
    if (entering) {
      content.setAttribute('aria-busy', 'false');
      mountAdmin(content, { captureMode, readOnly: access.readOnly });
    }
    return;
  }
  if (['operations','virtualization'].includes(view) || view.startsWith('provisioning')) {
    if (entering) {
      content.setAttribute('aria-busy', 'false');
      if (view === 'operations') mountOperations(content, { captureMode, readOnly: access.readOnly });
      else if (view === 'virtualization') mountVirtualization(content, { captureMode, mode });
      else mountProvisioning(content, view, { captureMode, readOnly: access.readOnly });
    }
    return;
  }
  if (!data?.snapshot) {
    if (entering) {
      content.setAttribute('aria-busy', 'true');
      content.innerHTML = '<p class="muted">데이터를 불러오는 중입니다.</p>';
    }
    return;
  }
  content.setAttribute('aria-busy', 'false');
  const { snapshot, alarms } = data;
  if (view === 'overview') {
    const focusLink = content.contains(document.activeElement) ? document.activeElement.getAttribute('href') : null;
    content.innerHTML = overview(snapshot.assets, alarms);
    drawTraffic();
    if (focusLink) content.querySelector(`a[href="${focusLink}"]`)?.focus({ preventScroll: true });
  } else if (view === 'assets') {
    if (!document.querySelector('#asset-search')) {
      content.innerHTML = heading('자산 인벤토리', '관제 대상과 최근 관측 상태를 조회합니다.') +
        '<article class="panel"><div class="panel-head"><h2 id="asset-count"></h2><input id="asset-search" type="search" placeholder="ID, 유형, 상태 검색" aria-label="자산 검색"></div><div id="asset-list"></div><div class="asset-pagination"><button type="button" id="asset-prev">이전</button><span id="asset-pagination" aria-live="polite"></span><button type="button" id="asset-next">다음</button></div></article>';
      const search = document.querySelector('#asset-search');
      search.value = filter;
      search.addEventListener('input', event => {
        filter = event.target.value;
        assetPage = 0;
        fillAssets();
      });
      document.querySelector('#asset-prev').addEventListener('click', () => { assetPage -= 1; fillAssets(); });
      document.querySelector('#asset-next').addEventListener('click', () => { assetPage += 1; fillAssets(); });
    }
    fillAssets();
  } else if (view === 'racks' || view === 'topology') {
    if (!structure) structure = mountStructure(content, snapshot, view);
    else structure.update(snapshot);
  } else if (view === 'alarms') {
    if (!alarmView) alarmView = mountAlarms(content, { snapshot, alarms, captureMode, readOnly: access.readOnly });
    else alarmView.update(snapshot, alarms);
  } else if (view === 'quality') {
    if (!qualityCharts) {
      qualityCharts = document.createElement('div');
      const historySlot = document.createElement('div');
      historySlot.dataset.probeHistorySlot = '';
      historySlot.tabIndex = -1;
      content.replaceChildren(qualityCharts, historySlot);
      const serverIds = snapshot.assets.filter(asset => /^SRV-\d+$/.test(asset.id)).map(asset => asset.id);
      probeHistory = mountProbeHistory(historySlot, { captureMode, serverIds });
    }
    mountMetrics(qualityCharts, snapshot, alarms, view, () => {
      const historySlot = content.querySelector('[data-probe-history-slot]');
      historySlot.focus({ preventScroll: true });
      historySlot.scrollIntoView({ block: 'start' });
    });
  } else {
    mountMetrics(content, snapshot, alarms, view);
  }
}

function navigate() {
  const hash = location.hash.slice(1);
  if (hash === 'content') return;
  const next = Object.hasOwn(names, hash) ? hash : 'overview';
  if (next === view) return;
  const previousView = view;
  view = next;
  structure?.destroy();
  structure = null;
  alarmView?.destroy();
  alarmView = null;
  probeHistory?.destroy();
  probeHistory = null;
  qualityCharts = null;
  content.replaceChildren();
  document.querySelector('#breadcrumb').textContent = names[view];
  document.title = `${names[view]} · IN-NetDeck`;
  const captureUrl = new URL(location.href);
  captureUrl.searchParams.set('mode', mode);
  if (captureMode) captureUrl.searchParams.delete('capture');
  else captureUrl.searchParams.set('capture', '1');
  captureUrl.hash = view;
  captureToggle.href = captureUrl;
  captureToggle.textContent = captureMode ? '캡처 모드 종료' : '화면 캡처';
  document.querySelector('.capture-note').hidden = !captureMode;
  document.querySelector('#capture-description').textContent = mode === 'SIMUL' ? captureNotes[view]
    : view === 'virtualization' ? '연결된 Proxmox 원천의 호스트와 게스트를 조회합니다.'
    : realHostViews.has(view) ? '등록된 Linux Agent의 수집 상태와 측정값을 조회합니다.'
    : '이 화면에는 실연동 원천이 없습니다.';
  for (const item of document.querySelectorAll('nav [data-view]')) {
    const active = item.dataset.view === view;
    if (active) item.setAttribute('aria-current', 'page');
    else item.removeAttribute('aria-current');
  }
  render({ entering: true });
  if (previousView) content.focus({ preventScroll: true });
  window.scrollTo({ top: 0, behavior: 'instant' });
}

window.addEventListener('hashchange', navigate);
window.addEventListener('resize', drawTraffic);
document.querySelector('.skip-link').addEventListener('click', event => {
  event.preventDefault();
  content.focus();
});

async function refresh() {
  const health = document.querySelector('#health');
  try {
    const response = await fetch('/api/dashboard?mode=SIMUL', { signal: AbortSignal.timeout(5000) });
    if (response.status === 401) {
      redirectToLogin();
      return;
    }
    if (!response.ok) throw new Error();
    data = await response.json();
    const observed = new Date(data.snapshot.observedAt);
    const stale = Date.now() - observed.getTime() > 45000;
    health.textContent = data.collectionError ? '수집 오류' : stale ? '갱신 지연' : '수집기 정상';
    health.classList.toggle('degraded', stale || data.collectionError);
    document.querySelector('#updated').textContent = `${time.format(observed)} KST`;
    render();
  } catch (error) {
    health.textContent = '조회 오류';
    health.classList.add('degraded');
    console.error(error);
    if (!data && !['admin', 'operations', 'virtualization'].includes(view) && !view.startsWith('provisioning')) {
      content.setAttribute('aria-busy', 'false');
      content.textContent = '수집 결과를 불러오지 못했습니다. 잠시 후 자동으로 다시 시도합니다.';
    }
  } finally {
    if (!captureMode || !data) setTimeout(refresh, 10000);
  }
}
navigate();
if (mode === 'SIMUL') refresh();
