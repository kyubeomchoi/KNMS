const timeFormat = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul',
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit',
  hourCycle: 'h23',
});
const severityLabels = { critical: '장애', warning: '주의' };
const noteLimit = 300;

function element(tag, label, className) {
  const node = document.createElement(tag);
  if (label !== undefined) node.textContent = label;
  if (className) node.className = className;
  return node;
}

function badge(label, tone) {
  const chip = element('span', undefined, 'badge ' + tone);
  const dot = element('i');
  dot.setAttribute('aria-hidden', 'true');
  chip.append(dot, label);
  return chip;
}

function formatTime(value) {
  const time = Date.parse(value);
  return Number.isFinite(time) ? timeFormat.format(time) : '—';
}

function severity(alarm) {
  const known = Object.hasOwn(severityLabels, alarm.severity);
  return badge(known ? severityLabels[alarm.severity] : '미확인', known ? alarm.severity : 'unknown');
}

function appendCell(row, value) {
  const cell = element('td');
  cell.append(value);
  row.append(cell);
}

function confirmation(alarm) {
  const recognized = Boolean(alarm.acknowledgedAt);
  return badge(recognized ? '인지' : '미인지', recognized ? 'normal' : 'unknown');
}

function appendDetail(list, label, value) {
  const group = element('div');
  const term = element('dt', label);
  const definition = element('dd');
  definition.append(value);
  group.append(term, definition);
  list.append(group);
}

function csvField(value) {
  const text = String(value ?? '');
  const safe = /^[\u0000-\u0020]*[=+\-@]/.test(text) ? "'" + text : text;
  return '"' + safe.replaceAll('"', '""') + '"';
}

function exportCsv(alarms, types) {
  const columns = ['이벤트 ID', '등급', '대상', '설비 유형', '발생 시각 (KST)', '관측 상태',
    '해제 시각 (KST)', '인지 상태', '인지 시각 (KST)', '인지 운용자', '인지 메모'];
  const records = alarms.map(alarm => [
    alarm.id, severityLabels[alarm.severity] ?? '미확인', alarm.asset, types.get(alarm.asset) ?? '미분류',
    formatTime(alarm.opened), alarm.cleared ? '해제' : '발생 중', alarm.cleared ? formatTime(alarm.cleared) : '',
    alarm.acknowledgedAt ? '인지' : '미인지', alarm.acknowledgedAt ? formatTime(alarm.acknowledgedAt) : '',
    alarm.acknowledgedBy, alarm.acknowledgmentNote,
  ]);
  const csv = [columns, ...records].map(row => row.map(csvField).join(',')).join('\r\n') + '\r\n';
  const url = URL.createObjectURL(new Blob(['\uFEFF', csv], { type: 'text/csv;charset=utf-8' }));
  const link = Object.assign(document.createElement('a'), { href: url, download: 'in-netdeck-alarms.csv' });
  document.body.append(link);
  link.click();
  link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function mountAlarms(container, { snapshot, alarms, captureMode = false, readOnly = false }) {
  const root = element('section', undefined, 'alarms-view');
  const canAcknowledge = !captureMode && !readOnly;
  root.innerHTML = `
    <div class="page-title"><div><h1>장애 발생 현황</h1><p>발생·해제 이력과 운용자의 인지 기록을 확인합니다.</p></div></div>
    <section class="metrics alarm-metrics" aria-label="장애 현황 요약">
      <article class="metric"><span class="metric-label">활성 장애<i class="critical" aria-hidden="true">●</i></span><strong data-count="critical"></strong><small>발생 중</small></article>
      <article class="metric"><span class="metric-label">활성 주의<i class="warning" aria-hidden="true">●</i></span><strong data-count="warning"></strong><small>발생 중</small></article>
      <article class="metric"><span class="metric-label">인지 대기<i class="unknown" aria-hidden="true">●</i></span><strong data-count="pending"></strong><small>발생 중 · 미인지</small></article>
      <article class="metric"><span class="metric-label">해제 이력<i class="normal" aria-hidden="true">●</i></span><strong data-count="cleared"></strong><small>최근 조회 범위</small></article>
    </section>
    <article class="panel alarm-list">
      <div class="panel-head alarm-panel-head"><div><h2>장애 이력</h2><p data-alarm-count></p></div>
        <button type="button" class="alarm-button" data-alarm-export>조회 결과 CSV ↓</button></div>
      <form class="alarm-filters" aria-label="장애 이력 필터">
        <label>등급<select name="severity"><option value="">전체 등급</option><option value="critical">장애</option><option value="warning">주의</option></select></label>
        <label>관측 상태<select name="state"><option value="">전체 상태</option><option value="active">발생 중</option><option value="cleared">해제</option></select></label>
        <label>인지 상태<select name="ack"><option value="">전체 인지 상태</option><option value="pending">미인지</option><option value="acknowledged">인지</option></select></label>
      </form>
      <div class="scroll" data-alarm-table tabindex="0" aria-label="장애 이력 표">
        <table><thead><tr><th scope="col">등급</th><th scope="col">대상</th><th scope="col">발생 시각 (KST)</th><th scope="col">관측 상태</th>
          <th scope="col">해제 시각 (KST)</th><th scope="col">인지 상태</th><th scope="col">인지 운용자</th><th scope="col">상세</th></tr></thead><tbody></tbody></table>
      </div>
      <p class="alarm-empty muted" data-alarm-empty hidden>조건에 맞는 장애 이력이 없습니다.</p>
      <p class="alarm-announcement" data-alarm-announcement role="status"></p>
    </article>
    <article class="panel alarm-types">
      <div class="panel-head"><div><h2>설비 유형별 이력</h2><p>최근 장애 이력 기준</p></div></div>
      <div class="scroll" tabindex="0" aria-label="설비 유형별 이력 표"><table><thead><tr>
        <th scope="col">설비</th><th scope="col">활성 장애</th><th scope="col">활성 주의</th><th scope="col">인지 대기</th><th scope="col">해제</th>
      </tr></thead><tbody data-alarm-types></tbody></table></div>
    </article>
    <dialog class="alarm-dialog" aria-labelledby="alarm-dialog-title">
      <div class="alarm-dialog-head"><div><h2 id="alarm-dialog-title">장애 상세</h2><p data-alarm-event></p></div>
        <button type="button" class="alarm-button" data-alarm-close>닫기</button></div>
      <dl class="alarm-detail-fields" data-alarm-detail></dl>
      <form class="alarm-ack-form" data-alarm-ack-form hidden>
        <label for="alarm-ack-note">인지 메모 <span>한 줄 · 선택 · 최대 ${noteLimit}자</span></label>
        <input id="alarm-ack-note" name="note" type="text" maxlength="${noteLimit}" placeholder="확인한 사항과 후속 조치 내용을 기록하세요.">
        <button type="submit" class="alarm-button primary">인지 등록</button>
      </form>
      <p class="alarm-dialog-message" data-alarm-message role="status"></p>
    </dialog>`;
  container.replaceChildren(root);

  const filter = root.querySelector('.alarm-filters');
  const listBody = root.querySelector('[data-alarm-table] tbody');
  const typesBody = root.querySelector('[data-alarm-types]');
  const listCount = root.querySelector('[data-alarm-count]');
  const listTable = root.querySelector('[data-alarm-table]');
  const empty = root.querySelector('[data-alarm-empty]');
  const csv = root.querySelector('[data-alarm-export]');
  const dialog = root.querySelector('.alarm-dialog');
  const detail = root.querySelector('[data-alarm-detail]');
  const ackForm = root.querySelector('[data-alarm-ack-form]');
  const noteField = ackForm.elements.note;
  const save = ackForm.querySelector('button');
  const message = root.querySelector('[data-alarm-message]');
  const announcement = root.querySelector('[data-alarm-announcement]');
  const lifetime = new AbortController();
  const confirmed = new Map();

  let selected = null;
  let sending = false;
  let types = new Map();
  let alarmRows = [];
  let visibleRows = [];

  function summarize() {
    const groups = new Map();
    const totals = { critical: 0, warning: 0, pending: 0, cleared: 0 };
    for (const item of alarmRows) {
      const type = types.get(item.asset) ?? '미분류';
      const group = groups.get(type) ?? { critical: 0, warning: 0, pending: 0, cleared: 0 };
      const current = item.cleared ? 'cleared' : item.severity;
      if (Object.hasOwn(totals, current)) {
        totals[current]++;
        group[current]++;
      }
      if (!item.cleared && !item.acknowledgedAt) {
        totals.pending++;
        group.pending++;
      }
      groups.set(type, group);
    }
    for (const [state, total] of Object.entries(totals)) {
      root.querySelector('[data-count="' + state + '"]').textContent = total.toLocaleString('ko-KR');
    }
    const rows = document.createDocumentFragment();
    for (const [type, count] of [...groups].sort(([a], [b]) => a.localeCompare(b, 'ko'))) {
      const row = element('tr');
      const title = element('th', type);
      title.scope = 'row';
      row.append(title);
      for (const value of [count.critical, count.warning, count.pending, count.cleared]) appendCell(row, String(value));
      rows.append(row);
    }
    if (!rows.childElementCount) {
      const row = element('tr');
      const cell = element('td', '집계할 장애 이력이 없습니다.', 'muted');
      cell.colSpan = 5;
      row.append(cell);
      rows.append(row);
    }
    typesBody.replaceChildren(rows);
  }

  function renderList() {
    const level = filter.elements.severity.value;
    const state = filter.elements.state.value;
    const ack = filter.elements.ack.value;
    visibleRows = alarmRows.filter(alarm =>
      (!level || level === alarm.severity) &&
      (!state || (state === 'cleared') === Boolean(alarm.cleared)) &&
      (!ack || (ack === 'acknowledged') === Boolean(alarm.acknowledgedAt))
    );
    listCount.textContent = '조회 ' + visibleRows.length + '건 · 최근 이력 ' + alarmRows.length + '건';
    listTable.hidden = !visibleRows.length;
    empty.hidden = Boolean(visibleRows.length);
    csv.disabled = !visibleRows.length;
    const focusedId = listBody.contains(document.activeElement) ? document.activeElement.dataset.alarmId : null;
    const rows = document.createDocumentFragment();
    let restoreFocus;
    for (const alarm of visibleRows) {
      const row = element('tr');
      appendCell(row, severity(alarm));
      appendCell(row, element('strong', alarm.asset));
      appendCell(row, formatTime(alarm.opened));
      appendCell(row, badge(alarm.cleared ? '해제' : '발생 중', alarm.cleared ? 'normal' : 'warning'));
      appendCell(row, formatTime(alarm.cleared));
      appendCell(row, confirmation(alarm));
      appendCell(row, alarm.acknowledgedBy ?? '—');
      const button = element('button', '상세', 'alarm-button alarm-detail-button');
      button.type = 'button';
      button.dataset.alarmId = String(alarm.id);
      button.setAttribute('aria-label', alarm.asset + ' 장애 상세 #' + alarm.id);
      appendCell(row, button);
      rows.append(row);
      if (button.dataset.alarmId === focusedId) restoreFocus = button;
    }
    listBody.replaceChildren(rows);
    restoreFocus?.focus({ preventScroll: true });
  }

  function renderDetail() {
    const alarm = alarmRows.find(item => String(item.id) === selected);
    if (!alarm) {
      detail.replaceChildren();
      appendDetail(detail, '이력 조회', '최근 조회 범위에서 해당 장애를 찾을 수 없습니다.');
      ackForm.hidden = true;
      return;
    }
    root.querySelector('[data-alarm-event]').textContent =
      alarm.asset + ' · ' + (types.get(alarm.asset) ?? '미분류') + ' · #' + alarm.id;
    detail.replaceChildren();
    appendDetail(detail, '등급', severity(alarm));
    appendDetail(detail, '관측 상태', badge(alarm.cleared ? '해제' : '발생 중', alarm.cleared ? 'normal' : 'warning'));
    appendDetail(detail, '발생 시각 (KST)', formatTime(alarm.opened));
    appendDetail(detail, '해제 시각 (KST)', formatTime(alarm.cleared));
    appendDetail(detail, '인지 상태', confirmation(alarm));
    appendDetail(detail, '인지 시각 (KST)', formatTime(alarm.acknowledgedAt));
    appendDetail(detail, '인지 운용자', alarm.acknowledgedBy ?? '—');
    appendDetail(detail, '인지 메모', alarm.acknowledgmentNote || '—');
    ackForm.hidden = !canAcknowledge || Boolean(alarm.cleared || alarm.acknowledgedAt);
    noteField.disabled = sending;
    save.disabled = sending;
  }

  function applyData(newSnapshot, newAlarms) {
    types = new Map((newSnapshot?.assets ?? []).map(asset => [asset.id, asset.type]));
    alarmRows = (newAlarms ?? []).map(alarm => {
      const id = String(alarm.id);
      if (alarm.acknowledgedAt) return alarm;
      const local = confirmed.get(id);
      return local ? { ...alarm, ...local } : alarm;
    });
    summarize();
    renderList();
    if (dialog.open) renderDetail();
  }

  filter.addEventListener('submit', event => event.preventDefault());
  filter.addEventListener('change', renderList);
  csv.addEventListener('click', () => exportCsv(visibleRows, types));

  listBody.addEventListener('click', event => {
    const button = event.target.closest('[data-alarm-id]');
    if (!button || sending) return;
    selected = button.dataset.alarmId;
    noteField.value = '';
    message.textContent = '';
    message.classList.remove('error');
    renderDetail();
    dialog.showModal();
  });
  root.querySelector('[data-alarm-close]').addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => {
    const opener = [...listBody.querySelectorAll('[data-alarm-id]')].find(node => node.dataset.alarmId === selected);
    (opener ?? filter.elements.state).focus({ preventScroll: true });
    selected = null;
  });

  ackForm.addEventListener('submit', async event => {
    event.preventDefault();
    const id = selected;
    const current = alarmRows.find(alarm => String(alarm.id) === id);
    if (sending || !canAcknowledge || !current || current.cleared || current.acknowledgedAt || !/^\d+$/.test(id)) return;
    const note = noteField.value.trim();
    sending = true;
    renderDetail();
    message.classList.remove('error');
    message.textContent = '인지 기록 저장 중…';
    try {
      const response = await fetch('/api/alarms/' + id + '/ack', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ note }),
        signal: AbortSignal.any([lifetime.signal, AbortSignal.timeout(10000)]),
      });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error || '인지 기록을 저장하지 못했습니다.');
      const alarm = body.alarm;
      if (String(alarm?.id) !== id || !alarm.acknowledgedAt) throw new Error('인지 기록 응답을 확인하지 못했습니다.');
      const { acknowledgedAt, acknowledgedBy, acknowledgmentNote } = alarm;
      const acknowledgment = { acknowledgedAt, acknowledgedBy, acknowledgmentNote };
      confirmed.set(id, acknowledgment);
      alarmRows = alarmRows.map(item => String(item.id) === id ? { ...item, ...alarm } : item);
      summarize();
      renderList();
      if (dialog.open) message.textContent = '인지 기록을 저장했습니다.';
      else announcement.textContent = current.asset + ' 인지 기록을 저장했습니다.';
    } catch (error) {
      if (lifetime.signal.aborted) return;
      const feedback = dialog.open ? message : announcement;
      feedback.classList.add('error');
      feedback.textContent = error.name === 'TimeoutError' ? '저장 응답이 지연됐습니다. 최신 인지 상태를 확인하세요.' : error.message;
    } finally {
      sending = false;
      if (dialog.open) renderDetail();
    }
  });

  applyData(snapshot, alarms);
  return {
    update: applyData,
    destroy() {
      lifetime.abort();
    },
  };
}
