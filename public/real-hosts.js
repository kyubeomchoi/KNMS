import { redirectToLogin } from '/access.js';

const states = {
  waiting: ['수집 대기', 'unknown'],
  fresh: ['수집 정상', 'normal'],
  stale: ['갱신 지연', 'warning'],
};
const numbers = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 1 });
const time = new Intl.DateTimeFormat('ko-KR', {
  month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  hourCycle: 'h23', timeZone: 'Asia/Seoul',
});
const escapes = { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' };
const html = value => String(value ?? '').replace(/[&<>"']/g, character => escapes[character]);
const metric = (value, unit = '') => Number.isFinite(value) ? numbers.format(value) + unit : '—';
const timestamp = value => Number.isFinite(Date.parse(value)) ? time.format(new Date(value)) : '—';

function stateLabel(value) {
  const [label, tone] = states[value] ?? ['미확인', 'unknown'];
  return `<span class="badge ${tone}"><i></i>${label}</span>`;
}

function hostRows(hosts) {
  return hosts.map(host => `<tr>
    <td><strong>${html(host.serverId)}</strong></td>
    <td>${stateLabel(host.status)}</td>
    <td>${metric(host.cpu, '%')}</td><td>${metric(host.memory, '%')}</td><td>${metric(host.disk, '%')}</td>
    <td>${metric(host.rxMbps)} / ${metric(host.txMbps)}</td>
    <td>${Array.isArray(host.mounts) ? host.mounts.length : '—'}</td><td>${Array.isArray(host.processes?.matched) ? host.processes.matched.length : '—'}</td>
    <td>${timestamp(host.observedAt)}</td><td>${timestamp(host.receivedAt)}</td>
  </tr>`).join('');
}

export function mountRealHosts(container, { title, captureMode = false }) {
  const root = document.createElement('section');
  root.innerHTML = `<div class="page-title"><div><h1>${html(title)}</h1><p>Linux Agent 원천의 호스트 상태와 자원 사용률</p></div></div><div class="real-host-body" aria-busy="true"></div>`;
  const body = root.querySelector('.real-host-body');
  container.replaceChildren(root);
  let snapshot;
  let failure = false;

  function render() {
    const hosts = snapshot?.hosts ?? [];
    body.setAttribute('aria-busy', String(!snapshot && !failure));
    if (!snapshot || !snapshot.configured || !hosts.length) {
      const title = failure ? 'Linux Agent 조회 오류' : snapshot ? '등록된 Linux Agent가 없습니다.' : 'Linux Agent 조회 중';
      body.innerHTML = `<article class="panel real-source-empty" role="status"><h2>${title}</h2>
        <p>${failure ? '원천 조회에 실패했습니다. 잠시 후 다시 확인합니다.' : snapshot ? '등록된 호스트의 수집 상태와 측정값이 이 화면에 표시됩니다.' : '호스트 목록과 최신 수집 상태를 가져오는 중입니다.'}</p>
        <a class="link" href="#virtualization">Proxmox 가상화 보기 ↗</a></article>`;
      return;
    }
    const pairs = [['등록 호스트', hosts.length], ...Object.entries(states).map(([id, [name]]) =>
      [name, hosts.filter(host => host.status === id).length])];
    body.innerHTML = `<section class="metrics" aria-label="Linux Agent 수집 요약">${pairs.map(([label, value]) =>
      `<article class="metric"><span class="metric-label">${label}</span><strong>${value}</strong><small>호스트</small></article>`).join('')}</section>
      <article class="panel">
        <div class="panel-head"><div><h2>호스트 수집 현황</h2><p>${failure ? '일시적으로 조회할 수 없어 마지막 응답을 표시합니다.' : '마지막 수신 시각 기준 · KST'}</p></div><a class="link" href="#virtualization">Proxmox 가상화 보기 ↗</a></div>
        <div class="scroll" tabindex="0" aria-label="호스트 사용률 표">
          <table><thead><tr><th scope="col">호스트</th><th scope="col">수집 상태</th><th scope="col">CPU</th><th scope="col">메모리</th><th scope="col">디스크</th><th scope="col">수신 / 송신 (Mbps)</th><th scope="col">마운트</th><th scope="col">감시 프로세스</th><th scope="col">관측 시각</th><th scope="col">수신 시각</th></tr></thead>
            <tbody>${hostRows(hosts)}</tbody></table>
        </div>
      </article>`;
  }

  async function refresh() {
    if (!root.isConnected) return;
    try {
      const response = await fetch('/api/real/hosts?mode=REAL', { signal: AbortSignal.timeout(5000) });
      if (response.status === 401) {
        redirectToLogin();
        return;
      }
      if (!response.ok) throw new Error('Linux Agent 조회 오류');
      const result = await response.json();
      if (result.source !== 'linux-agent' || !Array.isArray(result.hosts)) throw new Error('Linux Agent 응답 형식');
      snapshot = result;
      failure = false;
    } catch {
      failure = true;
    }
    if (!root.isConnected) return;
    const focused = body.contains(document.activeElement);
    if (!focused) render();
    if (!captureMode || !snapshot) setTimeout(refresh, 10000);
  }

  render();
  void refresh();
}
