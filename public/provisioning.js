const api = '/api/provisioning';
const views = [
  ['provisioning', '개통 대시보드'],
  ['provisioning-resources', '자원 관리'],
  ['provisioning-requests', '요청 관리'],
  ['provisioning-status', '개통 현황'],
];
const resourceTabs = [
  ['device', '단말'], ['sim', 'SIM'], ['number', '번호'], ['ip', 'IP'], ['models', '모델'], ['manufacturing', 'SIM 제작'],
];
const operations = [['ACTIVATE', '개통'], ['CHANGE', '변경'], ['TERMINATE', '해지']];
const stateLabels = {
  pending: ['승인 대기', 'warning'], available: ['사용 가능', 'success'], approved: ['승인', 'success'],
  rejected: ['반려', 'error'], retired: ['폐기', 'quiet'], free: ['미할당', 'success'],
  reserved: ['예약', 'warning'], allocated: ['할당', 'active'], unavailable: ['사용 불가', 'quiet'],
  draft: ['초안', 'quiet'], submitted: ['승인 대기', 'warning'], completed: ['완료', 'success'],
  cancelled: ['취소', 'quiet'], queued: ['실행 대기', 'active'], sent: ['송신', 'active'],
  succeeded: ['성공', 'success'], failed: ['실패', 'error'], unknown: ['결과 미확정', 'warning'],
  active: ['개통 중', 'success'], terminated: ['해지 완료', 'quiet'],
};
const dateFormat = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
});
const lower = value => String(value ?? '').toLowerCase();
const escape = value => String(value ?? '').replace(/[&<>"']/g, code => ({
  '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
})[code]);
const operationLabel = operation => operations.find(item => item[0] === operation)?.[1] ?? operation;
const kindLabel = kind => resourceTabs.find(item => item[0] === kind)?.[1] ?? kind;
const showDate = value => Number.isFinite(Date.parse(value)) ? dateFormat.format(new Date(value)) : '—';
const compactId = id => String(id ?? '').slice(0, 8) || '—';
const badge = (value, label) => {
  const [name, tone] = stateLabels[lower(value)] ?? [value || '—', 'quiet'];
  return `<span class="prov-badge ${tone}"><i></i>${escape(label ?? name)}</span>`;
};
const button = (label, action, id = '', extra = '') => `<button type="button" class="prov-button ${extra}" data-action="${escape(action)}" data-id="${escape(id)}">${escape(label)}</button>`;
const link = (label, href) => `<a class="prov-button" href="${escape(href)}">${escape(label)}</a>`;

function panel(title, description, content, actions = '') {
  return `<section class="prov-panel"><div class="prov-panel-head"><div><h2>${escape(title)}</h2><p>${escape(description)}</p></div><div class="prov-actions">${actions}</div></div>${content}</section>`;
}

function table(headers, rows, emptyText = '표시할 항목이 없습니다.') {
  return rows.length ? `<div class="prov-scroll" tabindex="0" aria-label="표 가로 스크롤"><table><thead><tr>${headers.map(label => `<th scope="col">${escape(label)}</th>`).join('')}</tr></thead><tbody>${rows.map(cells => `<tr>${cells.map(cell => `<td>${cell}</td>`).join('')}</tr>`).join('')}</tbody></table></div>`
    : `<p class="prov-empty">${escape(emptyText)}</p>`;
}

function stat(label, value, hint, tone = '') {
  return `<div class="prov-stat ${tone}"><span>${escape(label)}</span><strong>${escape(value)}</strong><small>${escape(hint)}</small></div>`;
}

function segmentBar(parts, total, description) {
  return `<div class="prov-segment" role="img" aria-label="${escape(description)}">${parts.map(([tone, count]) => count ? `<span class="${tone}" style="flex-basis:${100 * count / Math.max(1, total)}%"></span>` : '').join('')}</div>`;
}

function tabs(items, active, action, label) {
  return `<div class="prov-tabs" aria-label="${escape(label)}">${items.map(([id, name]) => `<button type="button" class="prov-tab" data-action="${action}" data-id="${id}" aria-pressed="${active === id}">${escape(name)}</button>`).join('')}</div>`;
}

function toolbar(search, states, state, placeholder = '식별자 검색') {
  const options = states.map(item => Array.isArray(item) ? item : [item, stateLabels[lower(item)]?.[0] ?? item]);
  return `<div class="prov-toolbar"><label><span>검색</span><input type="search" name="filter" value="${escape(search)}" placeholder="${escape(placeholder)}"></label>
    ${options.length ? `<label><span>상태</span><select name="filterState"><option value="">전체 상태</option>${options.map(([id, name]) => `<option value="${escape(id)}" ${state === id ? 'selected' : ''}>${escape(name)}</option>`).join('')}</select></label>` : ''}</div>`;
}

function matches(search, state, values, actualState) {
  return (!state || lower(actualState) === lower(state)) && (!search || values.some(value => lower(value).includes(lower(search))));
}

function identifier(assetMap, id) {
  return id ? assetMap.get(id)?.value ?? compactId(id) : '—';
}

function summary(resources, work, assetMap) {
  const { assets, models } = resources;
  const active = work.activeSubscriptions ?? work.subscriptions.filter(item => item.status === 'ACTIVE').length;
  const pending = ['SUBMITTED', 'APPROVED', 'QUEUED', 'SENT', 'UNKNOWN']
    .reduce((total, status) => total + (work.stats?.[status] ?? work.jobs.filter(item => item.status === status).length), 0);
  const pendingResources = assets.filter(item => lower(item.status) === 'pending').length;
  const kinds = resourceTabs.slice(0, 4).map(([id, label]) => {
    const items = assets.filter(asset => asset.kind === id);
    const occupied = items.filter(asset => asset.occupancy === 'allocated').length;
    const reserved = items.filter(asset => asset.occupancy === 'reserved').length;
    const free = items.filter(asset => asset.occupancy === 'free').length;
    const unavailable = items.length - occupied - reserved - free;
    return [label, items.length, occupied, reserved, free, unavailable];
  });
  const now = new Date();
  const months = new Intl.DateTimeFormat('sv-SE', { timeZone: 'Asia/Seoul', year: 'numeric', month: '2-digit' });
  const [thisYear, thisMonth] = months.format(now).split('-').map(Number);
  const period = Array.from({ length: 6 }, (_, i) => {
    const date = new Date(Date.UTC(thisYear, thisMonth - 6 + i, 1));
    const key = months.format(date);
    const total = work.jobs.filter(job => Number.isFinite(Date.parse(job.createdAt)) && months.format(new Date(job.createdAt)) === key).length;
    return [key, total];
  });
  const peak = Math.max(1, ...period.map(([, count]) => count));
  const sites = [...new Set(assets.map(asset => asset.site))].filter(Boolean);
  const vendorGroups = Object.entries(models.reduce((groups, model) => {
    const key = model.vendor || '미분류';
    groups[key] ??= [0, 0];
    groups[key][model.kind === 'sim' ? 1 : 0] += assets.filter(asset => asset.modelId === model.id).length;
    return groups;
  }, Object.create(null)));
  return `<div class="prov-metrics">
    ${stat('개통 회선', active, '개통 상태인 시험 가입', 'success')}
    ${stat('진행 요청', pending, '승인·실행·대조 대상', 'active')}
    ${stat('등록 승인 대기', pendingResources, '단말 및 SIM 자원', 'warning')}
    ${stat('번호 여유', kinds[2][4], '즉시 선택 가능', 'accent')}
  </div>
  <div class="prov-columns">
    ${panel('자원 점유 현황', `${sites.join(', ') || '—'} 보유·할당·예약 수량`, `<div class="prov-occupancy">${kinds.map(([label, total, used, reserved, free, unavailable]) =>
      `<div class="prov-occupancy-row"><div><strong>${label}</strong><span>총 ${total} · 할당 ${used} · 예약 ${reserved} · 미할당 ${free}</span></div>
        ${segmentBar([['active', used], ['warning', reserved], ['success', free], ['quiet', unavailable]], total, `${label} 총 ${total}개, 할당 ${used}개, 예약 ${reserved}개, 미할당 ${free}개`)}</div>`).join('')}
      <div class="prov-legend">${badge('free')} ${badge('allocated')} ${badge('reserved')} ${badge('unavailable')}</div></div>`, link('자원 관리', '#provisioning-resources'))}
    ${panel('월별 요청 추이', '최근 6개월 · 조회된 요청 기준 · KST', `<div class="prov-trend" role="list">${period.map(([month, count]) =>
      `<div class="prov-trend-column" role="listitem"><strong>${count}</strong><div><span style="height:${100 * count / peak}%"></span></div><small>${month}</small></div>`).join('')}</div>`)}
  </div>
  <div class="prov-columns">
    ${panel('최근 개통 작업', '개통·변경·해지 처리 결과', jobTable(work.jobs.slice(0, 5), assetMap, false), link('개통 현황', '#provisioning-status'))}
    ${panel('제조사별 보유', '시험 모델에 등록된 단말과 SIM', table(['제조사', '단말', 'SIM'], vendorGroups.map(([name, device, sim]) => [escape(name), device, sim])))}
  </div>
  <div class="prov-procedure" aria-label="개통 운영 순서">
    ${[['SIM 제작', '#provisioning-resources'], ['자원 등록·승인', '#provisioning-resources'], ['개통 요청', '#provisioning-requests'], ['결과 확인', '#provisioning-status']].map(([label, href]) => `<a href="${href}">${label}<span aria-hidden="true">→</span></a>`).join('')}
  </div>`;
}

function poolCounts(pool, assets) {
  const counts = pool.counts ?? {};
  return Object.fromEntries(['free', 'allocated', 'reserved', 'unavailable'].map(key => [key,
    counts[key] ?? assets.filter(asset => asset.occupancy === key).length]));
}

function poolTiles(pools, assets, activePool) {
  return `<div class="prov-pools">${pools.map(pool => {
    const members = assets.filter(asset => asset.poolId === pool.id);
    const counts = poolCounts(pool, members);
    return `<button type="button" class="prov-pool" data-action="pool" data-id="${escape(pool.id)}" aria-pressed="${activePool === pool.id}">
      <span><strong>${escape(pool.label)}</strong><small>${escape(pool.site)} · ${escape(pool.dnn)}</small></span>
      <code>${escape((pool.kind === 'ip' ? pool.prefix : '') || `${pool.start} – ${pool.end}`)}</code>
      ${segmentBar(Object.entries(counts).map(([status, count]) => [stateLabels[status][1], count]), pool.size, `대역 ${pool.size}개`)}
      <small>총 ${escape(pool.size)} · 할당 ${counts.allocated} · 예약 ${counts.reserved} · 여유 ${counts.free}</small>
    </button>`;
  }).join('') || '<p class="prov-empty">등록된 대역이 없습니다.</p>'}</div>`;
}

function filteredResources(resources, state) {
  const types = resources.assets.filter(item => item.kind === state.resource);
  return types.filter(item =>
    (!state.pool || item.poolId === state.pool) &&
    matches(state.search, state.filterState, [item.value, item.serial, item.site, resources.models.find(model => model.id === item.modelId)?.label],
      ['number', 'ip'].includes(state.resource) ? item.occupancy : item.status));
}

function resourceScreen(resources, state, canEdit) {
  const { resource, search, filterState, pool } = state;
  const tabBar = tabs(resourceTabs, resource, 'resource-tab', '자원 분류');
  if (resource === 'models') {
    const models = resources.models.filter(item => matches(search, '', [item.label, item.vendor, item.modelType, kindLabel(item.kind)]));
    return tabBar + panel('단말·SIM 모델', '제조사·유형·사용 상태를 관리합니다 · 운영자지침서 11–15쪽',
      toolbar(search, [], '', '모델명·제조사 검색') + table(['모델명', '제조사', '자원', '유형', '상태', ...(canEdit ? ['관리'] : [])],
        models.map(item => [escape(item.label), escape(item.vendor), escape(kindLabel(item.kind)), escape(item.modelType),
          badge(item.active ? 'active' : 'retired', item.active ? '사용' : '중지'), ...(canEdit ? [button('변경', 'edit-model', item.id)] : [])])),
      button('CSV', 'export', 'models') + (canEdit ? button('모델 등록', 'add-model', '', 'primary') : ''));
  }
  if (resource === 'manufacturing') {
    const list = resources.manufacturing.filter(item => matches(search, filterState, [item.id, item.site, item.note, resources.models.find(model => model.id === item.modelId)?.label], item.status));
    return tabBar + panel('SIM 제작 요청', '요청을 확정하면 시험 Input 파일을 내려받을 수 있습니다. 제작 완료 시 승인 대기 SIM이 등록됩니다 · 운영자지침서 16–17쪽',
      toolbar(search, [['draft','초안'], ['submitted','확정'], ['completed','완료'], ['cancelled','취소']], filterState, '요청 ID·사이트·모델 검색') +
      table(['요청', 'SIM 모델', '사이트', '수량', '등록일 (KST)', '상태', '작업'],
        list.map(item => {
          const status = lower(item.status);
          const file = ['submitted', 'completed'].includes(status) ? link('Input CSV', `${api}/manufacturing/${encodeURIComponent(item.id)}/input`) : '';
          const mutate = !canEdit ? '' : status === 'draft' ? button('확정', 'manufacture-submit', item.id) + button('취소', 'manufacture-cancel', item.id) :
            status === 'submitted' ? button('제작 완료', 'manufacture-complete', item.id) + button('취소', 'manufacture-cancel', item.id) : '';
          return [escape(compactId(item.id)), escape(resources.models.find(model => model.id === item.modelId)?.label ?? item.modelId),
            escape(item.site), escape(item.count), escape(showDate(item.createdAt)), badge(status, status === 'submitted' ? '확정' : undefined),
            `<div class="prov-actions">${file}${mutate || (!file ? '—' : '')}</div>`];
        })),
      link('시험 Input 예시', `${api}/manufacturing/template`) + (canEdit ? button('제작 요청 등록', 'add-manufacturing', '', 'primary') : ''));
  }

  const isPool = resource === 'number' || resource === 'ip';
  const assets = filteredResources(resources, state);
  const heading = { device: ['단말 조회·등록 승인', '운영자지침서 12–13쪽'], sim: ['SIM 조회·등록 승인', '운영자지침서 17–18쪽'],
    number: ['번호 대역·할당 현황', '운영자지침서 9–10쪽'], ip: ['IP 대역·할당 현황', '운영자지침서 19쪽'] }[resource];
  const pools = resources.pools.filter(item => item.kind === resource);
  const activePool = pools.find(item => item.id === pool);
  const occupancy = activePool ? `<div class="prov-slot-section"><div class="prov-slot-heading"><h3>${escape(activePool.label)} 점유 지도</h3>${button('모든 대역', 'pool')}</div><div class="prov-slots">
    ${resources.assets.filter(asset => asset.poolId === pool).map(asset =>
      `<div class="prov-slot ${stateLabels[lower(asset.occupancy)]?.[1] ?? 'quiet'}" title="${escape(stateLabels[lower(asset.occupancy)]?.[0] ?? '—')}">${escape(asset.value)}</div>`).join('')}</div>
      <div class="prov-legend">${badge('free')} ${badge('reserved')} ${badge('allocated')} ${badge('unavailable')}</div></div>` : '';
  const columns = isPool ? ['자원', '사이트', 'DNN', '대역', '점유 상태'] : ['시험 식별자', '모델', '시리얼', '사이트', '등록 상태', '등록일 (KST)', ...(canEdit ? ['검토'] : [])];
  const rows = assets.map(item => isPool ? [`<code>${escape(item.value)}</code>`, escape(item.site), escape(item.dnn), escape(pools.find(value => value.id === item.poolId)?.label ?? '—'), badge(item.occupancy)] :
    [`<code>${escape(item.value)}</code>`, escape(resources.models.find(model => model.id === item.modelId)?.label ?? '—'),
      escape(item.serial || '—'), escape(item.site), badge(item.status), escape(showDate(item.createdAt)),
      ...(canEdit ? [lower(item.status) === 'pending' ? `<div class="prov-actions">${button('승인', 'review-asset-approve', item.id)}${button('반려', 'review-asset-reject', item.id)}</div>` : escape(item.reviewNote || '—')] : [])]);
  const actions = button('CSV', 'export', 'assets') + (canEdit ? isPool ? button('대역 등록', 'add-pool', '', 'primary') :
    button('CSV 업로드', 'import-assets') + button('개별 등록', 'add-asset', '', 'primary') : '');
  return tabBar + panel(heading[0], `${heading[1]} · 조회 ${assets.length}건`,
    (isPool ? poolTiles(pools, resources.assets, pool) + occupancy : '') +
    toolbar(search, isPool ? ['free','allocated','reserved','unavailable'] : ['pending','available','rejected','retired'], filterState, isPool ? '식별자·사이트 검색' : '식별자·시리얼·모델 검색') +
    table(columns, rows, '조건에 맞는 시험 자원이 없습니다.'), actions);
}

function jobTable(list, assetMap, canEdit) {
  return table(['요청 ID', '유형', '시험 사용자', '번호', '상태', '수정일 (KST)', '상세 / 처리'], list.map(job => {
    const actions = button('상세', 'job-detail', job.id);
    const decisions = !canEdit ? '' : job.status === 'SUBMITTED' ? button('승인', 'job-approve', job.id) + button('반려', 'job-reject', job.id) :
      job.status === 'APPROVED' ? button('실행', 'job-execute', job.id, 'primary') :
      job.status === 'UNKNOWN' ? button('결과 대조', 'job-reconcile', job.id) : '';
    return [`<code title="${escape(job.id)}">${escape(compactId(job.id))}</code>`, escape(operationLabel(job.operation)), escape(job.subject || '—'),
      escape(identifier(assetMap, job.assetIds?.number ?? job.before?.assetIds?.number)), badge(job.status),
      escape(showDate(job.updatedAt)), `<div class="prov-actions">${actions}${decisions}</div>`];
  }), '시험 요청이 없습니다.');
}

function requestsScreen(work, state, assetMap, canEdit) {
  const op = operationLabel(state.operation);
  const profiles = work.jobs.filter(job => job.operation === state.operation &&
    matches(state.search, state.filterState, [job.id, job.subject, identifier(assetMap, job.assetIds?.number)], job.status));
  const reference = { ACTIVATE: '20–21', CHANGE: '21–22', TERMINATE: '22' }[state.operation];
  return tabs(operations, state.operation, 'operation-tab', '요청 유형') +
    `<div class="prov-procedure prov-path"><span>요청 접수</span><i aria-hidden="true">→</i><span>승인·반려</span><i aria-hidden="true">→</i><span>실행</span><i aria-hidden="true">→</i><span>결과 확인</span></div>` +
    panel(`${op} 요청`, `운영자지침서 ${reference}쪽 · 요청 ${profiles.length}건`,
      toolbar(state.search, ['SUBMITTED','APPROVED','QUEUED','SENT','SUCCEEDED','FAILED','UNKNOWN','REJECTED'], state.filterState, '요청 ID·사용자·번호 검색') +
      jobTable(profiles, assetMap, canEdit),
      button('CSV', 'export', 'requests') + (canEdit ? button(`${op} 요청 등록`, 'add-job', '', 'primary') : ''));
}

function statusScreen(work, state, assetMap) {
  const history = state.statusTab === 'jobs';
  const jobs = work.jobs.filter(job => matches(state.search, state.filterState,
    [job.id, job.subject, operationLabel(job.operation), identifier(assetMap, job.assetIds?.number)], job.status));
  const subscriptions = work.subscriptions.filter(item => matches(state.search, state.filterState,
    [item.id, item.subject, item.dnn, identifier(assetMap,item.assetIds?.number)], item.status));
  const rows = subscriptions.map(item => [`<code title="${escape(item.id)}">${escape(compactId(item.id))}</code>`,
    escape(item.subject || '—'), ...['device','sim','number','ip'].map(key => escape(identifier(assetMap,item.assetIds?.[key]))),
    escape(item.dnn), badge(item.status), escape(showDate(item.updatedAt))]);
  const done = key => work.stats?.[key] ?? work.jobs.filter(job => job.status === key).length;
  const totals = `<div class="prov-metrics">${stat('개통 중', work.activeSubscriptions ?? work.subscriptions.filter(item => item.status === 'ACTIVE').length, '유효한 시험 회선', 'success')}
    ${stat('해지 완료', work.subscriptions.filter(item => item.status === 'TERMINATED').length, '해지 확인한 시험 회선')}
    ${stat('작업 성공', done('SUCCEEDED'), '개통 · 변경 · 해지', 'active')}
    ${stat('결과 미확정', done('UNKNOWN'), '요청 관리에서 결과 대조', 'warning')}</div>`;
  return totals + tabs([['subscriptions', '가입 현황'], ['jobs', '작업 이력']], state.statusTab, 'status-tab', '현황 구분') +
    panel(history ? '개통 작업 이력' : '개통·해지 현황', history ? '요청별 진행 단계와 실행 결과 · 운영자지침서 24쪽' : '개통된 단말·SIM·번호·IP 및 해지 이력 · 운영자지침서 25쪽',
      toolbar(state.search, history ? ['SUBMITTED','APPROVED','QUEUED','SENT','SUCCEEDED','FAILED','UNKNOWN','REJECTED'] : ['ACTIVE', 'TERMINATED'],
        state.filterState, history ? '유형·사용자·번호 검색' : '사용자·DNN·번호 검색') +
      (history ? jobTable(jobs, assetMap, false) : table(['가입 ID', '시험 사용자', '단말', 'SIM', '번호', 'IP', 'DNN', '상태', '수정일 (KST)'], rows, '등록된 시험 가입이 없습니다.')),
      button('CSV', 'export', history ? 'jobs' : 'subscriptions'));
}

function option(value, label, selected) {
  return `<option value="${escape(value)}" ${value === selected ? 'selected' : ''}>${escape(label)}</option>`;
}

function formField(label, control, wide = false) {
  return `<label ${wide ? 'class="wide"' : ''}><span>${escape(label)}</span>${control}</label>`;
}

function input(name, attrs = '') {
  return `<input name="${name}" ${attrs}>`;
}

function selectInput(name, choices, placeholder = '', attrs = '', selected = '') {
  return `<select name="${name}" ${attrs}>${placeholder ? option('', placeholder, selected) : ''}${choices.map(([id, label]) => option(id, label, selected)).join('')}</select>`;
}

function modalForm(fields, submitLabel, hint = '') {
  return `<form class="prov-form"><div class="prov-fields">${fields.join('')}</div>
    ${hint ? `<p class="prov-hint">${escape(hint)}</p>` : ''}<div class="prov-form-feedback" role="status"></div><div class="prov-actions">
    ${button('취소', 'close-modal')}<button class="prov-button primary" type="submit">${escape(submitLabel)}</button></div></form>`;
}

function jobForm(operation, resources, work, assetMap) {
  const isChange = operation === 'CHANGE';
  const isTerminate = operation === 'TERMINATE';
  const fields = [];
  if (isChange || isTerminate) fields.push(formField('대상 가입',
    selectInput('subscriptionId', work.subscriptions.filter(item => item.status === 'ACTIVE').map(item =>
      [item.id, `${item.subject} · ${identifier(assetMap,item.assetIds?.number)} · ${compactId(item.id)}`]), '개통 중인 가입 선택', 'required'), true));
  if (!isTerminate) {
    fields.push(formField(isChange ? '새 시험 사용자' : '시험 사용자',
      input('subject', isChange ? 'placeholder="비우면 기존 사용자 유지" maxlength="35" pattern="LAB-[A-Z0-9][A-Z0-9\\-]{0,30}"' :
        'placeholder="LAB-USER-01" maxlength="35" pattern="LAB-[A-Z0-9][A-Z0-9\\-]{0,30}" required')));
    const dnnChoices = [...new Set(['lab.default', ...resources.pools.map(pool => pool.dnn).filter(Boolean)])];
    fields.push(formField('DNN', selectInput('dnn', dnnChoices.map(dnn => [dnn, dnn]), isChange ? '기존 DNN 유지' : '', '', isChange ? '' : 'lab.default')));
    for (const key of ['device','sim','number','ip']) fields.push(formField(kindLabel(key), selectInput(key,
      resources.assets.filter(item => item.kind === key && item.occupancy === 'free' && lower(item.status) === 'available').map(item =>
        [item.id, `${item.value}${item.dnn ? ' · ' + item.dnn : ''}`]), isChange ? '기존 값 유지' : key === 'number' ? '가용 번호 자동 할당' : (kindLabel(key) + ' 자원 선택'), !isChange && key !== 'number' ? 'required' : '')));
  }
  fields.push(formField('Core 시험 시나리오', selectInput('scenario', [['normal','정상 처리'], ['lost-response','응답 유실 · 결과 대조'], ['failed','시험 실패']], '', '', 'normal'), true));
  return modalForm(fields, `${operationLabel(operation)} 요청 저장`,
    isTerminate ? '성공이 확인되면 할당 자원이 회수됩니다. 응답 유실 시 결과 대조가 필요합니다.'
      : '요청 접수 후 승인과 실행이 필요합니다. LAB 식별자와 시험 전용 Core만 사용합니다.');
}

function jobDetail(job, assetMap) {
  const rows = ['device','sim','number','ip'].map(key => [kindLabel(key),
    escape(identifier(assetMap, job.before?.assetIds?.[key] ?? job.before?.[key])), escape(identifier(assetMap,job.assetIds?.[key]))]);
  const facts = [
    ['작업 상태', badge(job.status)], ['요청 ID', `<code>${escape(job.id)}</code>`], ['시험 사용자', escape(job.subject || '—')],
    ['DNN', escape(job.dnn || '—')], ['외부 ID', escape(job.externalId || '—')], ['최근 갱신 (KST)', escape(showDate(job.updatedAt))],
  ];
  return `<dl class="prov-facts">${facts.map(([key, value]) => `<div><dt>${key}</dt><dd>${value}</dd></div>`).join('')}</dl>
    <div class="prov-detail-rows">${table(['자원', '이전 값', '요청 값'], rows)}</div>
    <h3 class="prov-timeline-title">처리 기록</h3><ol class="prov-timeline">${(job.events ?? []).map(event =>
      `<li><time>${escape(showDate(event.at ?? event.createdAt))}</time><div><strong>${escape(stateLabels[lower(event.toStatus)]?.[0] ?? event.type ?? event.toStatus ?? '갱신')}</strong><p>${escape(event.note ?? event.actor ?? '')}</p></div></li>`).join('') || '<li>표시할 이력이 없습니다.</li>'}</ol>`;
}

async function readJson(path, body) {
  const response = await fetch(path, {
    signal: AbortSignal.timeout(8000),
    ...(body !== undefined ? {
      method: body.method ?? 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(body.payload ?? body),
    } : {}),
  });
  const data = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(typeof data.error === 'string' ? data.error : data.message ?? `요청을 처리하지 못했습니다 (HTTP ${response.status}).`);
  return data;
}

function downloadCsv(filename, headers, rows) {
  const encode = value => {
    const text = String(value ?? '');
    const safe = /^\s*[=+@-]|^[\t\r\n]/.test(text) ? "'" + text : text;
    return '"' + safe.replaceAll('"', '""') + '"';
  };
  const csv = [headers, ...rows].map(row => row.map(encode).join(',')).join('\r\n');
  const url = URL.createObjectURL(new Blob(['\ufeff', csv], { type: 'text/csv;charset=utf-8' }));
  const anchor = Object.assign(document.createElement('a'), { href: url, download: `in-netdeck-${filename}.csv` });
  anchor.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export function mountProvisioning(container, view, { captureMode = false, readOnly = false } = {}) {
  const state = { resource: 'device', operation: 'ACTIVATE', statusTab: 'subscriptions', search: '', filterState: '', pool: '' };
  const title = views.find(item => item[0] === view)?.[1] ?? views[0][1];
  const root = document.createElement('div');
  root.className = 'prov-page';
  const canEdit = !captureMode && !readOnly;
  root.innerHTML = `<div class="page-title"><div><h1>${title}</h1><p>${{
    provisioning: '시험 통신자원의 보유·할당 현황과 개통 작업을 확인합니다.',
    'provisioning-resources': '단말·SIM 승인, 번호·IP 대역, 시험 SIM 제작을 관리합니다.',
    'provisioning-requests': '시험 가입의 개통·변경·해지 요청을 등록하고 처리합니다.',
    'provisioning-status': '시험 회선의 할당 현황과 개통 작업 이력을 조회합니다.',
  }[view]}</p></div><span class="label">시험 Core · LAB</span></div>
  <nav class="prov-nav" aria-label="개통 메뉴">${views.map(([id, label]) =>
    `<a href="#${id}"${view === id ? ' aria-current="page"' : ''}>${label}</a>`).join('')}</nav>
  <div role="status" class="prov-feedback" aria-live="polite"></div>
  <div class="prov-body"></div>
  <dialog class="prov-dialog" aria-labelledby="prov-dialog-title"></dialog>`;
  container.replaceChildren(root);
  const body = root.querySelector('.prov-body');
  const feedback = root.querySelector('.prov-feedback');
  const dialog = root.querySelector('.prov-dialog');
  let resources;
  let work;
  let assetMap;
  let modalAction;
  let pending = false;
  let loading = false;
  let lastTrigger;

  function render(focusName) {
    if (!resources || !work) {
      body.innerHTML = '<p class="prov-loading" role="status">시험 자원과 요청을 불러오는 중입니다.</p>';
      return;
    }
    if (view === 'provisioning-resources') body.innerHTML = resourceScreen(resources, state, canEdit);
    else if (view === 'provisioning-requests') body.innerHTML = requestsScreen(work, state, assetMap, canEdit);
    else if (view === 'provisioning-status') body.innerHTML = statusScreen(work, state, assetMap);
    else body.innerHTML = summary(resources, work, assetMap);
    if (focusName) {
      const field = body.querySelector(`[name="${focusName}"]`);
      field?.focus({ preventScroll: true });
      if (field?.type === 'search') field.setSelectionRange(field.value.length, field.value.length);
    }
  }

  async function load({ first = false, silent = false } = {}) {
    if (loading) return;
    loading = true;
    if (first) render();
    try {
      const [newResources, newWork] = await Promise.all([readJson(api + '/resources'), readJson(api + '/jobs')]);
      if (!root.isConnected) return;
      resources = newResources;
      work = newWork;
      assetMap = new Map(resources.assets.map(asset => [asset.id, asset]));
      const focusName = body.contains(document.activeElement) && ['filter', 'filterState'].includes(document.activeElement.name) ?
        document.activeElement.name : '';
      render(focusName);
    } catch (error) {
      if (!root.isConnected || silent) return;
      if (first) body.innerHTML = '<div class="prov-loading"><p>시험 데이터에 연결하지 못했습니다.</p>' + button('다시 시도', 'retry') + '</div>';
      feedback.textContent = error.message;
      feedback.classList.add('error');
    } finally {
      loading = false;
    }
  }

  function resetFilter() {
    state.search = '';
    state.filterState = '';
  }

  function toast(message = '', error = false) {
    feedback.textContent = message;
    feedback.classList.toggle('error', error);
  }

  function openDialog(heading, content, action, trigger) {
    modalAction = action;
    lastTrigger = trigger;
    dialog.innerHTML = `<div class="prov-dialog-head"><h2 id="prov-dialog-title">${escape(heading)}</h2>${button('닫기', 'close-modal')}</div>${content}`;
    dialog.showModal();
  }

  function assetModelOptions(kind) {
    return resources.models.filter(item => item.kind === kind && item.active).map(item => [item.id, item.label]);
  }

  function assetModal(trigger) {
    const kind = state.resource;
    const fields = [
      formField('시험 식별자', input('value', `required placeholder="${kind === 'device' ? 'LAB-TERM-01' : 'LAB-ICCID-01'}" maxlength="64"`)),
      formField('모델', selectInput('modelId', assetModelOptions(kind), '기본 시험 모델')),
      formField('사이트', input('site', 'value="LAB-A" maxlength="32" required')),
    ];
    if (kind === 'device') fields.push(formField('시험 시리얼', input('serial', 'placeholder="LAB-SERIAL-01" maxlength="64"')));
    fields.push(formField('메모', input('note', 'maxlength="120"'), true));
    openDialog(`${kindLabel(kind)} 개별 등록`, modalForm(fields, '등록 승인 요청', '등록할 식별자는 시험용 LAB 형식을 사용합니다. 승인 후 가용 자원으로 전환됩니다.'),
      data => {
        if (!data.modelId) delete data.modelId;
        return readJson(api + '/resources', { kind, ...data });
      }, trigger);
  }

  function importModal(trigger) {
    const kind = state.resource;
    const content = `<div class="prov-import-top">${link('CSV 양식 다운로드', `${api}/resources/template/${kind}`)}
      <label class="prov-file">CSV 파일 불러오기<input type="file" accept=".csv,text/csv" data-csv-file></label></div>` +
      modalForm([formField('CSV 내용', '<textarea name="csv" rows="8" placeholder="value,modelId,site,serial" required></textarea>', true)], '등록 승인 요청',
        '첫 줄은 value,modelId,site,serial입니다. SIM의 serial은 비웁니다. 검증 이후 승인 대기에 등록됩니다.') +
      `<div class="prov-actions prov-import-bottom">${button('등록 전 검증', 'validate-import')}</div>`;
    openDialog(`${kindLabel(kind)} CSV 등록`, content, data => readJson(api + '/resources/import', { kind, csv: data.csv }), trigger);
  }

  function poolModal(trigger) {
    const kind = state.resource;
    const fields = [
      formField('대역 이름', input('label', 'required maxlength="64" placeholder="시험 대역 A"'), true),
      formField('사이트', input('site', 'value="LAB-A" maxlength="32" required')),
      formField('DNN', input('dnn', 'value="lab.default" required maxlength="64"')),
    ];
    if (kind === 'number') fields.push(
      formField('시작 번호', input('start', 'required placeholder="LAB-MDN-0100"')),
      formField('수량', input('size', 'type="number" min="1" value="8" required')));
    else fields.push(
      formField('IPv4 CIDR', input('cidr', 'required placeholder="192.0.2.16/28"'), true),
      formField('시작 IP (선택)', input('start', 'placeholder="192.0.2.17"')),
      formField('종료 IP (선택)', input('end', 'placeholder="192.0.2.30"')));
    openDialog(`${kindLabel(kind)} 대역 등록`, modalForm(fields, '대역 저장', kind === 'number' ?
      '시험 번호는 LAB-MDN 형식을 사용합니다.' : 'RFC 5737 문서 예시 대역에서 /24~ /30 범위를 사용합니다.'),
      data => readJson(api + '/pools', { kind, ...data, ...(kind === 'number' ? { size: Number(data.size) } : {}) }), trigger);
  }

  function modelModal(trigger, existing) {
    const modelTypes = [['terminal','단말'], ['modem','모뎀'], ['usim','USIM'], ['esim','eSIM']];
    const fields = [
      formField('자원 분류', selectInput('kind', [['device','단말'], ['sim','SIM']], '', '', existing?.kind ?? 'device')),
      formField('유형', selectInput('modelType', modelTypes, '', '', existing?.modelType ?? 'terminal')),
      formField('모델 이름', input('label', `required maxlength="64" value="${escape(existing?.label)}"`)),
      formField('제조사', input('vendor', `required maxlength="64" value="${escape(existing?.vendor)}"`)),
      formField('상태', selectInput('active', [['true','사용'], ['false','중지']], '', '', String(existing?.active ?? true)), true),
    ];
    openDialog(existing ? '모델 변경' : '모델 등록', modalForm(fields, '모델 저장', '단말은 단말/모뎀, SIM은 USIM/eSIM 유형을 사용합니다.'), data => {
      const payload = { ...data, active: data.active === 'true' };
      if (existing) {
        delete payload.kind;
        return readJson(`${api}/models/${encodeURIComponent(existing.id)}`, { method: 'PUT', payload });
      }
      return readJson(api + '/models', payload);
    }, trigger);
    const kindInput = dialog.querySelector('[name="kind"]');
    if (existing) kindInput.disabled = true;
    function updateModelTypes() {
      const selected = dialog.querySelector('[name="modelType"]');
      const choices = kindInput.value === 'device' ? modelTypes.slice(0, 2) : modelTypes.slice(2);
      const original = selected.value;
      selected.innerHTML = choices.map(([value, label]) => option(value, label, original)).join('');
    }
    updateModelTypes();
    kindInput.addEventListener('change', updateModelTypes);
  }

  function manufacturingModal(trigger) {
    const fields = [
      formField('SIM 모델', selectInput('modelId', assetModelOptions('sim'), '시험 모델 선택', 'required')),
      formField('제작 수량', input('count', 'type="number" min="1" value="4" required')),
      formField('사이트', input('site', 'value="LAB-A" maxlength="32" required')),
      formField('메모', input('note', 'maxlength="120" placeholder="시험 SIM 제작"')),
    ];
    openDialog('SIM 제작 요청', modalForm(fields, '제작 요청 저장', '시험 Input 파일에는 제조사용 키나 가입자 비밀값이 포함되지 않습니다.'),
      data => readJson(api + '/manufacturing', { ...data, count: Number(data.count) }), trigger);
  }

  function requestModal(trigger) {
    const operation = state.operation;
    const requestKey = crypto.randomUUID();
    openDialog(`${operationLabel(operation)} 요청 등록`, jobForm(operation, resources, work, assetMap), data => {
      const assetIds = Object.fromEntries(['device','sim','number','ip'].filter(key => data[key]).map(key => [key, data[key]]));
      const { subscriptionId, dnn, subject, scenario } = data;
      return readJson(api + '/jobs', {
        operation, scenario, requestKey,
        ...(subscriptionId ? { subscriptionId } : {}),
        ...(dnn ? { dnn } : {}),
        ...(subject ? { subject } : {}),
        ...(Object.keys(assetIds).length ? { assetIds } : {}),
      });
    }, trigger);
  }

  function reviewModal(trigger, type, id, decision) {
    const jobReview = type === 'job';
    const heading = decision === 'approve' ? '승인' : '반려';
    const name = jobReview ? 'reason' : 'note';
    openDialog(`${jobReview ? '개통 작업' : '자원 등록'} ${heading}`,
      modalForm([formField(`${heading} 사유`, input(name, 'maxlength="120"'), true)], heading,
        jobReview ? '개통 요청 승인 후에는 작업 목록에서 실행을 선택합니다.' : '승인된 자원만 개통 요청에 사용할 수 있습니다.'),
      data => readJson(`${api}/${jobReview ? 'jobs' : 'resources'}/${encodeURIComponent(id)}/review`, { decision, ...data }), trigger);
  }

  function csvExport(type) {
    if (type === 'models') {
      const list = resources.models.filter(item => matches(state.search, '', [item.label, item.vendor, item.modelType, kindLabel(item.kind)]));
      return downloadCsv('models', ['모델','제조사','분류','유형','사용'], list.map(item => [item.label,item.vendor,kindLabel(item.kind),item.modelType,item.active]));
    }
    if (type === 'assets') return downloadCsv(state.resource, ['식별자','모델','시리얼','사이트','DNN','등록 상태','점유 상태','등록일 KST'],
      filteredResources(resources, state).map(item => [item.value,resources.models.find(m => m.id === item.modelId)?.label,item.serial,item.site,item.dnn,item.status,item.occupancy,showDate(item.createdAt)]));
    if (type === 'subscriptions') return downloadCsv(type, ['가입 ID','시험 사용자','단말','SIM','번호','IP','DNN','상태','갱신 KST'],
      work.subscriptions.filter(item => matches(state.search,state.filterState,[item.id,item.subject,item.dnn,identifier(assetMap,item.assetIds?.number)],item.status))
        .map(item => [item.id,item.subject,...['device','sim','number','ip'].map(key => identifier(assetMap,item.assetIds?.[key])),item.dnn,item.status,showDate(item.updatedAt)]));
    const list = work.jobs.filter(item => (type !== 'requests' || item.operation === state.operation) &&
      matches(state.search,state.filterState,[item.id,item.subject,operationLabel(item.operation),identifier(assetMap,item.assetIds?.number)],item.status));
    downloadCsv(type, ['요청 ID','요청 유형','시험 사용자','번호','상태','외부 ID','갱신 KST'], list.map(item =>
      [item.id,operationLabel(item.operation),item.subject,identifier(assetMap,item.assetIds?.number),item.status,item.externalId,showDate(item.updatedAt)]));
  }

  async function actionRequest(path, data, message) {
    pending = true;
    toast('시험 요청을 처리하는 중입니다.');
    try {
      await readJson(api + path, data);
      toast(message);
      await load();
    } catch (error) {
      toast(error.message, true);
    } finally {
      pending = false;
    }
  }

  root.addEventListener('click', async event => {
    const target = event.target.closest('[data-action]');
    if (!target) return;
    const { action, id } = target.dataset;
    if (action === 'close-modal') {
      if (!pending) dialog.close();
      return;
    }
    if (pending) return;
    if (action === 'retry') { toast(); return load({ first: true }); }
    if (!resources || !work) return;
    if (action === 'resource-tab' || action === 'operation-tab' || action === 'status-tab' || action === 'pool') {
      if (action === 'resource-tab') { state.resource = id; state.pool = ''; }
      else if (action === 'operation-tab') state.operation = id;
      else if (action === 'status-tab') state.statusTab = id;
      else state.pool = id;
      resetFilter();
      toast();
      render();
      [...body.querySelectorAll('[data-action]')].find(node => node.dataset.action === action && node.dataset.id === id)?.focus();
      return;
    }
    if (action === 'export') return csvExport(id);
    if (action === 'job-detail') {
      const job = work.jobs.find(item => item.id === id);
      if (job) openDialog(`${operationLabel(job.operation)} 작업 상세`, jobDetail(job, assetMap), null, target);
      return;
    }
    if (!canEdit) return;
    if (action === 'add-asset') assetModal(target);
    else if (action === 'import-assets') importModal(target);
    else if (action === 'add-pool') poolModal(target);
    else if (action === 'add-model' || action === 'edit-model') modelModal(target, resources.models.find(item => item.id === id));
    else if (action === 'add-manufacturing') manufacturingModal(target);
    else if (action === 'add-job') requestModal(target);
    else if (action === 'validate-import') {
      const csv = dialog.querySelector('[name="csv"]').value;
      const element = dialog.querySelector('.prov-form-feedback');
      pending = true;
      target.disabled = true;
      element.classList.remove('error');
      element.textContent = 'CSV를 검증하는 중입니다.';
      try {
        const result = await readJson(api + '/resources/import', { kind: state.resource, csv, validateOnly: true });
        const rows = result.rows ?? result.preview ?? result.assets;
        const count = result.count ?? result.validCount ?? (Array.isArray(rows) ? rows.length : null);
        element.textContent = count == null ? '입력 내용 검증을 완료했습니다.' : `검증한 시험 자원 ${count}건`;
      } catch (error) {
        element.textContent = error.message;
        element.classList.add('error');
      } finally {
        pending = false;
        target.disabled = false;
      }
    } else if (action.startsWith('review-asset-') || ['job-approve','job-reject'].includes(action)) {
      reviewModal(target, action.startsWith('job-') ? 'job' : 'asset', id, action.endsWith('approve') ? 'approve' : 'reject');
    } else if (action.startsWith('manufacture-')) {
      await actionRequest(`/manufacturing/${encodeURIComponent(id)}/transition`, { action: action.slice('manufacture-'.length) }, 'SIM 제작 요청 상태를 갱신했습니다.');
    } else if (action === 'job-execute' || action === 'job-reconcile') {
      const execute = action === 'job-execute';
      await actionRequest(`/jobs/${encodeURIComponent(id)}/${execute ? 'execute' : 'reconcile'}`, {}, execute ? '시험 Core 실행을 요청했습니다.' : '시험 Core 결과를 대조했습니다.');
    }
  });

  root.addEventListener('change', async event => {
    if (event.target.name === 'filterState') {
      state.filterState = event.target.value;
      render('filterState');
    } else if (event.target.matches('[data-csv-file]') && canEdit) {
      const file = event.target.files[0];
      if (!file) return;
      const field = dialog.querySelector('[name="csv"]');
      const note = dialog.querySelector('.prov-form-feedback');
      if (file.size > 16_384) {
        note.textContent = '16 KiB 이하의 시험 CSV를 선택해주세요.';
        note.classList.add('error');
        return;
      }
      try {
        field.value = await file.text();
        if (field.isConnected) field.focus();
        note.textContent = '';
        note.classList.remove('error');
      } catch {
        note.textContent = '파일을 읽지 못했습니다.';
        note.classList.add('error');
      }
    }
  });
  root.addEventListener('input', event => {
    if (event.target.name === 'filter') {
      const selection = event.target.selectionStart;
      state.search = event.target.value;
      render('filter');
      const field = body.querySelector('[name="filter"]');
      field?.setSelectionRange(selection, selection);
    }
  });
  dialog.addEventListener('cancel', event => { if (pending) event.preventDefault(); });
  dialog.addEventListener('close', () => {
    modalAction = null;
    lastTrigger?.focus();
  });
  root.addEventListener('submit', async event => {
    if (!event.target.matches('.prov-form')) return;
    event.preventDefault();
    if (!canEdit || pending || !modalAction) return;
    const form = event.target;
    const buttons = [...dialog.querySelectorAll('button')];
    const data = Object.fromEntries([...new FormData(form)].map(([name, value]) => [name, String(value).trim()]));
    const note = form.querySelector('.prov-form-feedback');
    pending = true;
    buttons.forEach(item => { item.disabled = true; });
    note.classList.remove('error');
    note.textContent = '저장하는 중입니다.';
    try {
      await modalAction(data);
      dialog.close();
      toast('시험 업무를 저장했습니다.');
      await load();
    } catch (error) {
      note.textContent = error.message;
      note.classList.add('error');
    } finally {
      pending = false;
      buttons.forEach(item => { item.disabled = false; });
    }
  });

  async function poll() {
    if (!root.isConnected) return;
    if (!pending && !dialog.open && work?.jobs.some(item => ['QUEUED','SENT'].includes(item.status))) await load({ silent: true });
    if (root.isConnected) setTimeout(poll, 2000);
  }

  load({ first: true });
  setTimeout(poll, 2000);
}
