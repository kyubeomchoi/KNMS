const rangeHours = new Set([1, 24, 168]);
const limit = 100;
const dateFormat = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
});
const numberFormat = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 1 });
const unknown = '—';

function formatTime(value) {
  const time = Date.parse(value);
  return Number.isFinite(time) ? dateFormat.format(time) : unknown;
}

function labelNumber(value, unit = '') {
  return Number.isFinite(value) && value >= 0 ? numberFormat.format(value) + unit : unknown;
}

function outcome(observation) {
  if (observation.outcome === 'responded') {
    return observation.available ? ['가용', 'normal'] : ['서비스 사용 불가', 'warning'];
  }
  if (observation.outcome === 'timeout') return ['시간 초과', 'warning'];
  return ['수집 오류', 'critical'];
}

function cell(tag, value) {
  const element = document.createElement(tag);
  element.append(value);
  return element;
}

function chip(label, tone) {
  const element = cell('span', label);
  const dot = document.createElement('i');
  dot.setAttribute('aria-hidden', 'true');
  element.className = 'badge ' + tone;
  element.prepend(dot);
  return element;
}

function csvField(value) {
  const text = String(value ?? '');
  const safe = /^[\u0000-\u0020]*[=+\-@]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

function exportCsv(observations) {
  const columns = ['서버 ID', '관측 시각 (UTC)', '프로필 버전', '서비스 판정', 'HTTP 상태 코드', '응답 소요 시간 (ms)', '오류 코드'];
  const data = observations.map(item => [
    item.serverId, item.observedAt, item.profileRevision, outcome(item)[0],
    item.httpStatus, item.elapsedMs, item.errorCode,
  ]);
  const csv = [columns, ...data].map(row => row.map(csvField).join(',')).join('\r\n') + '\r\n';
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: 'in-netdeck-https-probe.csv' });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function mountProbeHistory(container, { captureMode = false, serverIds = [] } = {}) {
  const root = document.createElement('article');
  root.className = 'panel probe-history';
  root.setAttribute('aria-label', 'HTTPS 서비스 Probe 이력');
  root.innerHTML = `
    <div class="panel-head probe-head"><div><h2>서비스 도달성 · HTTPS Probe</h2><p>저장한 시험 프로필의 주기별 HTTPS 서비스 응답</p></div>
      <div class="probe-actions"><button type="button" data-probe-refresh>새로고침</button><button type="button" data-probe-export disabled>표시 행 CSV ↓</button></div>
    </div>
    <form class="probe-filters" aria-label="Probe 이력 필터">
      <label>기간<select name="window"><option value="1">최근 1시간</option><option value="24" selected>최근 24시간</option><option value="168">최근 7일</option></select></label>
      <label>서버<select name="server"><option value="">전체 서버</option></select></label>
    </form>
    <div class="probe-summary" aria-label="선택 기간의 Probe 집계">
      <div><span>측정 시도</span><strong data-probe-stat="attemptCount">—</strong></div>
      <div><span>HTTP 응답</span><strong data-probe-stat="responseCount">—</strong></div>
      <div><span>응답 중 가용률</span><strong data-probe-stat="httpAvailabilityPct">—</strong></div>
      <div><span>평균 응답 시간</span><strong data-probe-stat="avgElapsedMs">—</strong></div>
    </div>
    <p class="probe-status" data-probe-status role="status">이력을 조회하는 중입니다.</p>
    <div class="scroll probe-scroll" data-probe-table tabindex="0" aria-label="Probe 이력 표" hidden>
      <table><thead><tr><th scope="col">관측 시각 (KST)</th><th scope="col">서버</th><th scope="col">서비스 판정</th><th scope="col">HTTP</th>
      <th scope="col">응답 시간</th><th scope="col">수집 오류 코드</th></tr></thead><tbody></tbody></table>
    </div>
    <p class="probe-note">가용률은 HTTP 응답 중 204 응답의 비율입니다. 응답 시간은 HTTPS HEAD 요청의 소요 시간입니다. 집계는 선택 기간 전체, 표는 최근 ${limit}건까지 표시합니다.</p>`;
  container.prepend(root);

  const filters = root.querySelector('.probe-filters');
  const server = filters.elements.server;
  const history = root.querySelector('[data-probe-table]');
  const body = history.querySelector('tbody');
  const feedback = root.querySelector('[data-probe-status]');
  const refreshButton = root.querySelector('[data-probe-refresh]');
  const exportButton = root.querySelector('[data-probe-export]');
  const stats = [...root.querySelectorAll('[data-probe-stat]')];
  let observations = [];
  let generation = 0;
  let controller;
  let timer;
  let disposed = false;

  function mergeServers(ids) {
    const values = new Set([...Array.from(server.options, option => option.value), ...ids]);
    const previous = server.value;
    const choices = [...values].filter(id => typeof id === 'string' && /^SRV-\d{2,6}$/.test(id)).sort();
    server.replaceChildren(new Option('전체 서버', ''), ...choices.map(id => new Option(id, id)));
    server.value = values.has(previous) ? previous : '';
  }

  function render(summary = {}, results = []) {
    observations = results;
    for (const stat of stats) {
      const name = stat.dataset.probeStat;
      const unit = name === 'httpAvailabilityPct' ? '%' : name === 'avgElapsedMs' ? ' ms' : '건';
      stat.textContent = labelNumber(summary[name], unit);
    }
    const rows = results.map(item => {
      const row = document.createElement('tr');
      const [label, tone] = outcome(item);
      row.append(
        cell('td', formatTime(item.observedAt)), cell('td', item.serverId || unknown),
        cell('td', chip(label, tone)), cell('td', Number.isInteger(item.httpStatus) ? String(item.httpStatus) : unknown),
        cell('td', labelNumber(item.elapsedMs, ' ms')), cell('td', item.errorCode || unknown),
      );
      return row;
    });
    body.replaceChildren(...rows);
    history.hidden = !results.length;
    exportButton.disabled = !results.length;
  }

  async function refresh() {
    if (disposed) return;
    clearTimeout(timer);
    controller?.abort();
    const request = ++generation;
    controller = new AbortController();
    const hours = Number(filters.elements.window.value);
    const end = new Date();
    const start = new Date(end.getTime() - (rangeHours.has(hours) ? hours : 24) * 3600000);
    const parameters = new URLSearchParams({
      mode: 'SIMUL', from: start.toISOString(), to: end.toISOString(), limit: String(limit),
    });
    if (server.value) parameters.set('serverId', server.value);
    root.setAttribute('aria-busy', 'true');
    feedback.classList.remove('error');
    feedback.textContent = '이력을 조회하는 중입니다.';
    exportButton.disabled = true;
    refreshButton.disabled = true;
    try {
      const response = await fetch('/api/probe-history?' + parameters, {
        signal: AbortSignal.any([controller.signal, AbortSignal.timeout(7000)]),
      });
      if (!response.ok) throw new Error('Probe history request failed');
      const data = await response.json();
      if (data.mode !== 'SIMUL' || !data.summary || !Array.isArray(data.observations)) {
        throw new Error('Invalid Probe history response');
      }
      if (request !== generation || disposed) return;
      const { summary, observations: matching } = data;
      mergeServers(matching.map(item => item.serverId));
      render(summary, matching);
      root.dataset.state = 'ready';
      feedback.textContent = matching.length
        ? `최근 ${matching.length}건 표시 · 가용 응답 ${labelNumber(summary.availableCount, '건')} · 서비스 사용 불가 ${labelNumber(summary.unavailableCount, '건')} · 시간 초과 ${labelNumber(summary.timeoutCount, '건')} · 수집 오류 ${labelNumber(summary.errorCount, '건')}`
        : '선택한 기간과 서버의 기록이 없습니다. 관리자 설정에서 HTTPS Probe 프로필을 저장하고 자동 수집을 확인하세요.';
    } catch {
      if (request !== generation || disposed) return;
      render();
      root.dataset.state = 'error';
      feedback.classList.add('error');
      feedback.textContent = 'Probe 이력을 조회하지 못했습니다. 새로고침으로 다시 시도하세요.';
    } finally {
      if (request === generation && !disposed) {
        root.setAttribute('aria-busy', 'false');
        refreshButton.disabled = false;
        if (!captureMode) timer = setTimeout(refresh, 30000);
      }
    }
  }

  mergeServers(serverIds);
  filters.addEventListener('submit', event => event.preventDefault());
  filters.addEventListener('change', refresh);
  refreshButton.addEventListener('click', refresh);
  exportButton.addEventListener('click', () => exportCsv(observations));
  refresh();

  return {
    refresh,
    destroy() {
      disposed = true;
      controller?.abort();
      clearTimeout(timer);
      root.remove();
    },
  };
}
