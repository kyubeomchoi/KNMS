const format = new Intl.NumberFormat('ko-KR', { maximumFractionDigits: 1 });
const colors = ['#48d6ec', '#8d8cff', '#59e1b5', '#edbc63', '#fc7b9a'];
const metricState = new WeakMap();
const viewLabels = {
  facilities: ['설비 현황', '물리·네트워크·전원·IoT 설비와 현재 상태를 확인합니다.', '장비 인벤토리'],
  traffic: ['트래픽 발생 현황', '서비스·PDCP·무선 구간을 구분해 전송 속도와 일별 누적량을 확인합니다.', '구간별 계측'],
  quality: ['데이터 호 설정 품질', '시도 건수와 성공률을 절차별로 비교합니다. 성공률은 선택한 구간의 전체 시도를 기준으로 계산합니다.', 'EMS · 절차 카운터'],
  processing: ['트래픽 처리 현황', '구간별 처리량과 접속 절차 성공률을 확인합니다.', 'EMS · 계층/절차'],
  availability: ['설비별 가용성', '30일 관측 구간에서 가용률과 관측률, 평균복구시간을 비교합니다.', '30일 관측 구간'],
  resources: ['서버 자원 사용률', '물리서버 5대의 최신 표본을 지표별로 독립 집계합니다.', '호스트 텔레메트리'],
};
const n = value => Number.isFinite(value) ? format.format(value) : '—';
const pct = value => Number.isFinite(value) ? n(value) + '%' : '—';
const escape = value => String(value).replace(/[&<>"']/g, char => (
  { '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[char]
));

function panel(title, detail, contents, extra = '') {
  return `<article class="m-panel ${extra}"><div class="m-panel-head"><div><h2>${title}</h2><p>${detail}</p></div></div>${contents}</article>`;
}

function statusLine(title, value, foot, accent = 0) {
  return `<div class="m-kpi" style="--m-accent:${colors[accent]}">
    <span>${title}</span><strong>${value}</strong><small>${foot}</small>
  </div>`;
}

function pending(names, note) {
  return panel('공급사 매핑 확인', note, `<ul class="m-pending">${names.map(name => (
    `<li><strong>${name}</strong><span>정의·원천 확인 대기</span></li>`
  )).join('')}</ul>`);
}

function chart(data, unit, range = 24, minimum = 0, maximum) {
  if (!data?.[0]?.values.length) return '<p class="m-empty">수집된 표본이 없습니다.</p>';
  const sets = data.map((set, index) => ({ ...set, values: set.values.slice(-range), color: colors[index] }));
  const rows = sets[0].values.length;
  const start = data[0].values.length - rows;
  const peak = Math.max(1, ...sets.flatMap(set => set.values).filter(Number.isFinite));
  const step = peak > 200 ? 100 : peak > 50 ? 20 : peak > 15 ? 5 : 1;
  const max = maximum ?? Math.ceil(peak / step) * step;
  const width = 500, height = 147, left = 47, right = 486, top = 12, bottom = 117;
  const x = i => left + (right - left) * i / Math.max(1, rows - 1);
  const y = value => bottom - (bottom - top) * (value - minimum) / (max - minimum);
  const ticks = Array.from({ length: 4 }, (_, i) => minimum + (max - minimum) * i / 3);
  const hour = i => String(start + i).padStart(2, '0') + ':00';
  const labels = Array.from(new Set([0, Math.round((rows - 1) / 3), Math.round(2 * (rows - 1) / 3), rows - 1]));
  const series = sets.map(set => {
    let penDown = false;
    const path = set.values.map((value, i) => {
      const command = penDown ? 'L' : 'M';
      penDown = Number.isFinite(value);
      return penDown ? command + x(i).toFixed(1) + ' ' + y(value).toFixed(1) : '';
    }).join(' ');
    const area = set.values.every(Number.isFinite) && rows > 1
      ? `<path d="${path} L${right} ${bottom} L${left} ${bottom} Z" fill="${set.color}" fill-opacity=".075"/>`
      : '';
    return area + `<path d="${path}" fill="none" stroke="${set.color}" stroke-width="2" vector-effect="non-scaling-stroke"/>` +
      set.values.map((value, i) => Number.isFinite(value)
        ? `<circle cx="${x(i)}" cy="${y(value)}" r="5" fill="transparent"><title>${set.name} · ${hour(i)} · ${n(value)} ${unit}</title></circle>`
        : '').join('');
  }).join('');
  return `<div class="m-chart"><svg viewBox="0 0 ${width} ${height}" role="img" aria-label="${unit} 시간별 그래프">
    ${ticks.map(value => `<line x1="${left}" y1="${y(value)}" x2="${right}" y2="${y(value)}"/><text x="${left - 8}" y="${y(value) + 3}" text-anchor="end">${n(value)}</text>`).join('')}
    ${series}
    ${labels.map(i => `<text x="${x(i)}" y="138" text-anchor="${i === 0 ? 'start' : i === rows - 1 ? 'end' : 'middle'}">${hour(i)}</text>`).join('')}
  </svg><ul class="m-legend">${sets.map(set => `<li style="--m-accent:${set.color}"><i></i>${set.name} <b>${n(set.values.at(-1))} ${unit}</b></li>`).join('')}</ul></div>`;
}

function selectedRatio(samples, range) {
  let attempt = 0;
  let success = 0;
  for (const point of samples.slice(-range)) {
    if (!Number.isInteger(point.attempt) || !Number.isInteger(point.success) ||
      point.attempt < 0 || point.success < 0 || point.success > point.attempt) return null;
    attempt += point.attempt;
    success += point.success;
  }
  return attempt > 0 ? 100 * success / attempt : null;
}

function procedureCharts(label, samples, range, counts, scope) {
  if (!samples?.length) return panel(label, scope, '<p class="m-empty">수집된 표본이 없습니다.</p>');
  const ratio = selectedRatio(samples, range);
  const rates = samples.map(point => selectedRatio([point], 1));
  const minRate = Math.min(90, ...rates.filter(Number.isFinite).map(value => Math.floor(value / 5) * 5));
  const rate = panel(label + ' 성공률', scope + ' · 선택 구간 ' + pct(ratio),
    chart([{ name: '성공률', values: rates }], '%', range, minRate, 100));
  if (!counts) return rate;
  return panel(label + ' 시도·성공', scope + ' · 시간별 건수', chart([
    { name: '시도', values: samples.map(point => point.attempt) },
    { name: '성공', values: samples.map(point => point.success) },
  ], '건', range)) + rate;
}

function duplex(label, values, unit, range) {
  return panel(label, '구간별 표본 · ' + unit, chart(values?.map((series, index) => ({
    name: ['다운링크', '업링크'][index], values: series,
  })), unit, range));
}

function facilities(snapshot, alarms) {
  const states = [['normal', '정상'], ['warning', '주의'], ['critical', '장애'], ['unknown', '미수집']];
  const groups = Object.groupBy(snapshot.assets, asset => asset.type);
  const counts = group => states.map(([state]) => group.filter(asset => asset.state === state).length);
  const table = `<div class="m-scroll"><table class="m-table"><thead><tr><th>설비 유형</th><th>보유 수량</th>${states.map(([key, label]) => `<th class="m-${key}">${label}</th>`).join('')}</tr></thead>
    <tbody>${Object.entries(groups).map(([name, items]) => `<tr><th scope="row">${escape(name)}</th><td><b>${n(items.length)}</b></td>${counts(items).map(value => `<td>${n(value)}</td>`).join('')}</tr>`).join('')}</tbody>
    <tfoot><tr><th scope="row">합계</th><td><b>${n(snapshot.assets.length)}</b></td>${counts(snapshot.assets).map(value => `<td>${n(value)}</td>`).join('')}</tr></tfoot></table></div>`;
  const byAsset = new Map(snapshot.assets.map(asset => [asset.id, asset.type]));
  const current = Object.groupBy(alarms.filter(alarm => !alarm.cleared), alarm => byAsset.get(alarm.asset) || '기타');
  return `<section class="m-kpis">${statusLine('관제 설비', n(snapshot.assets.length) + '대', '장비 인벤토리 합계')}
    ${statusLine('등록 유형', n(Object.keys(groups).length) + '종', '서버 · 네트워크 · IoT 등', 1)}
    ${statusLine('물리서버', n(snapshot.assets.filter(asset => asset.rack).length) + '대', '2개 랙 실장', 2)}
    ${statusLine('미수집', n(counts(snapshot.assets).at(-1)) + '대', '최근 표본에 상태 없음', 3)}</section>
    <section class="m-split">
      ${panel('설비 유형별 상태', '최근 수집 표본 · 대', table)}
      <div class="m-stack">
        ${panel('활성 장애 분포', '현재 장애·주의 이력 · 수집기', Object.keys(current).length ? `<div class="m-bars">${Object.entries(current).map(([name, items]) => (
          `<div><span>${escape(name)}</span><progress max="${Math.max(1, ...Object.values(current).map(group => group.length))}" value="${items.length}" aria-label="${escape(name)} 활성 장애"></progress><strong>${items.length}건</strong></div>`
        )).join('')}</div>` : '<p class="m-empty">활성 장애 없음</p>')}
        ${pending(['5G Core / NF', 'EMS', 'DU / RU'], 'BOM, 모델, 조회 규격 확인 후 인벤토리에 반영합니다.')}
      </div>
    </section>`;
}

function traffic(metrics, range) {
  const labels = ['월', '화', '수', '목', '금', '토', '일'];
  const volumes = metrics.volume ?? [];
  const weekly = volumes.length === 2 ? panel('요일별 전송 누적량', '일별 총량 · GB', `<div class="m-week">
    <div class="m-week-head"><span>기준 주</span><span>요일</span><span>비교 주</span></div>
    ${labels.map((label, day) => `<div class="m-week-row">
      ${bar(volumes[0][day], '#48d6ec', 800)}<b>${label}</b>${bar(volumes[1][day], '#8d8cff', 800)}
    </div>`).join('')}</div>`) : panel('요일별 전송 누적량', 'GB', '<p class="m-empty">수집된 표본이 없습니다.</p>');
  return `<section class="m-kpis">${statusLine('기준 주', volumes[0] ? n(volumes[0].reduce((a, b) => a + b)) + ' GB' : '—', '요일별 총량 합계')}
    ${statusLine('비교 주', volumes[1] ? n(volumes[1].reduce((a, b) => a + b)) + ' GB' : '—', '이전 주간', 1)}
    ${statusLine('차트 구간', range + '시간', '시간별 표본', 2)}</section>
    <section class="m-grid">${weekly}
      ${duplex('기지국 서비스 트래픽', metrics.traffic?.service, 'Mbps', range)}
      ${duplex('기지국 PDCP 트래픽', metrics.traffic?.pdcp, 'Mbps', range)}
      ${duplex('단말 AIR 트래픽', metrics.traffic?.air, 'Mbps', range)}
    </section>`;
}

function quality(metrics, range) {
  return `<section class="m-grid">
    ${procedureCharts('NR HO', metrics.quality?.handover, range, true, '핸드오버')}
    ${procedureCharts('RRC 설정', metrics.quality?.rrc, range, true, '무선 연결')}
    ${procedureCharts('DRB 설정', metrics.quality?.drb, range, true, '무선 데이터 베어러')}
    ${procedureCharts('PDU 세션 설정', metrics.quality?.pdu, range, true, '5G 세션')}
  </section>` + pending(['ERAB', 'SR(POD)', 'REGI(DU)', 'S-Est / S-Mod / S-Rel'], '원문 명칭을 보존합니다. 절차 정의, 대상 세대, 분모와 원천 위치가 필요합니다.');
}

function processing(metrics, range) {
  const data = metrics.processing ?? {};
  return `<section class="m-grid">
    ${duplex('GTP 트래픽', data.gtp, 'MB', range)}
    ${procedureCharts('등록', data.registration, range, false, '5G Core')}
    ${duplex('PDCP 트래픽', data.pdcp, 'MB', range)}
    ${procedureCharts('단말 인증', data.authentication, range, false, '5G Core')}
    ${duplex('Ethernet 트래픽', data.ethernet, 'MB', range)}
    ${procedureCharts('QoS Flow 설정', data.qos, range, false, '5G Core')}
  </section>` + pending(['Paging 성공률', 'Bearer 설정 성공률', 'Mir MAC'], '제조사 정의·계층·분모와 카운터를 확인한 뒤 표시합니다. 서로 다른 계층의 전송량은 합산하지 않습니다.');
}

function bar(value, color, max = 100, unit = '') {
  if (!Number.isFinite(value)) return '<span class="m-absent">미수집</span>';
  return `<span class="m-bar" style="--m-accent:${color}">
    <progress value="${value}" max="${max}" aria-label="${n(value)}${unit}"></progress><b>${n(value)}${unit}</b>
  </span>`;
}

function availability(metrics) {
  const data = metrics.availability ?? [];
  const values = data.map(row => {
    const observed = row.up + row.down;
    return {
      ...row,
      available: observed ? 100 * row.up / observed : null,
      coverage: observed + row.unknown ? 100 * observed / (observed + row.unknown) : null,
      mtbf: row.failures ? row.up / row.failures : null,
      mttr: row.repairs ? row.repairHours / row.repairs : null,
    };
  });
  const cards = values.map(row => `<article class="m-panel m-availability"><div class="m-panel-head"><div><h2>${escape(row.group)}</h2><p>720시간 관측 구간</p></div></div>
    <div class="m-availability-body">
      <div class="m-ring" style="--m-score:${row.available ?? 0}%"><div><strong>${pct(row.available)}</strong><small>관측 구간 가용률</small></div></div>
      <div class="m-readings">
        <div><span>관측률</span><strong>${pct(row.coverage)}</strong></div>
        <div><span>MTBF</span><strong>${n(row.mtbf)}${row.mtbf === null ? '' : ' h'}</strong></div>
        <div><span>MTTR</span><strong>${n(row.mttr)}${row.mttr === null ? '' : ' h'}</strong></div>
        <div><span>복구 표본 / 미복구</span><strong>${n(row.repairs)} / ${n(row.ongoing)}</strong></div>
      </div>
    </div></article>`).join('');
  return `<section class="m-grid">${cards || '<p class="m-empty">수집된 표본이 없습니다.</p>'}</section>` +
    panel('가용성 산정 근거', '30일 관측 구간 · 시간', `<div class="m-scroll"><table class="m-table">
      <thead><tr><th>설비군</th><th>정상</th><th>장애</th><th>미확인</th><th>정비 제외</th><th>고장</th></tr></thead><tbody>
      ${values.map(row => `<tr><th scope="row">${escape(row.group)}</th><td>${row.up}</td><td>${row.down}</td><td>${row.unknown}</td><td>${row.excluded}</td><td>${row.failures}</td></tr>`).join('')}
      </tbody></table></div><p class="m-note">가용률 = 정상 / (정상 + 장애). 관측률 = (정상 + 장애) / (전체 − 정비). MTTF는 실패수명 정의와 표본 확인 후 산정합니다.</p>`);
}

function resources(snapshot) {
  const servers = snapshot.assets.filter(asset => asset.rack);
  const measures = [
    ['CPU', '사용률 · %', asset => asset.cpu, '%'],
    ['네트워크 I/O', '수신 + 송신 · Mbps', asset => Number.isFinite(asset.rxMbps) && Number.isFinite(asset.txMbps) ? asset.rxMbps + asset.txMbps : null, ' Mbps'],
    ['메모리', '사용률 · %', asset => asset.memory, '%'],
    ['디스크', '용량 사용률 · %', asset => asset.disk, '%'],
  ];
  const stale = Date.now() - Date.parse(snapshot.observedAt) > 45000;
  const rank = ([title, detail, measure, unit], index) => {
    const ranked = stale ? [] : servers.filter(asset => Number.isFinite(measure(asset))).sort((a, b) => measure(b) - measure(a));
    const noRank = servers.length - ranked.length;
    const max = unit === '%' ? 100 : Math.max(100, ...ranked.map(measure));
    return panel(title, detail + ' · 상위 5', `<ol class="m-ranking" style="--m-accent:${colors[index]}">
      ${ranked.slice(0, 5).map(asset => `<li>
        <div><strong>${escape(asset.id)}</strong><small>RACK ${asset.rack}</small></div>
        ${bar(measure(asset), unit === '%' && measure(asset) >= 80 ? colors[4] : colors[index], max, unit)}
        ${unit === '%' ? '' : `<small>수신 ${n(asset.rxMbps)} · 송신 ${n(asset.txMbps)} Mbps</small>`}
      </li>`).join('')}
      ${noRank ? `<li class="m-absent">${stale ? '표본 지연' : '값 미수집'} · ${noRank}대 제외</li>` : ''}
    </ol>`);
  };
  return `<section class="m-resources">${measures.map(rank).join('')}</section>
    <p class="m-note">CPU·메모리·디스크 사용률 80% 이상을 강조합니다. 네트워크 값은 속도이며, 링크 용량이 없어 사용률은 표시하지 않습니다.</p>`;
}

const layouts = {
  facilities: (snapshot, alarms) => facilities(snapshot, alarms),
  traffic: (snapshot, alarms, range) => traffic(snapshot.metrics ?? {}, range),
  quality: (snapshot, alarms, range) => quality(snapshot.metrics ?? {}, range),
  processing: (snapshot, alarms, range) => processing(snapshot.metrics ?? {}, range),
  availability: snapshot => availability(snapshot.metrics ?? {}),
  resources: snapshot => resources(snapshot),
};

export function mountMetrics(container, snapshot, alarms, view, showServiceHistory) {
  const [title, description, origin] = viewLabels[view];
  const current = metricState.get(container) ?? {};
  const range = current[view] ?? 24;
  const showRanges = ['traffic', 'quality', 'processing'].includes(view);
  container.innerHTML = `<div class="m-view">
    <div class="m-heading"><div><h1>${title}</h1><p>${description}</p></div><span class="m-origin"><i></i>${origin}</span></div>
    <div class="m-toolbar"><div class="m-toolbar-links"><a class="m-link" href="#admin">수집원·연동 기준 보기 <span aria-hidden="true">↗</span></a>
      ${showServiceHistory ? '<button type="button" class="link" data-service-history>서비스 응답 이력 ↓</button>' : ''}</div>
      ${showRanges ? `<div class="m-range" role="group" aria-label="시간 범위">${[6, 12, 24].map(hours => `<button type="button" aria-pressed="${hours === range}" data-m-range="${hours}">${hours}시간</button>`).join('')}</div>` : ''}
    </div>
    ${layouts[view](snapshot, alarms ?? [], range)}
  </div>`;
  for (const button of container.querySelectorAll('[data-m-range]')) {
    button.addEventListener('click', () => {
      current[view] = Number(button.dataset.mRange);
      metricState.set(container, current);
      mountMetrics(container, snapshot, alarms, view, showServiceHistory);
      container.querySelector('[data-m-range][aria-pressed="true"]')?.focus();
    });
  }
  container.querySelector('[data-service-history]')?.addEventListener('click', showServiceHistory);
  return (nextSnapshot, nextAlarms) => mountMetrics(container, nextSnapshot, nextAlarms, view, showServiceHistory);
}
