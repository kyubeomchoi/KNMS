const states = { normal: '정상', warning: '주의', critical: '장애', unknown: '미수집' };
const stateOrder = ['critical', 'warning', 'unknown', 'normal'];
const structureNumber = new Intl.NumberFormat('ko-KR');
const baseTopology = [
  { id: 'edge', label: '5G 접속', prefixes: ['CPE'], x: 50, y: 15, icon: '◈', detail: '외부 연결 지점의 시험 구성입니다.' },
  { id: 'network', label: 'L3 네트워크', prefixes: ['SW'], x: 50, y: 32, icon: '⇄', detail: 'L3 스위치의 관측 상태를 집계합니다.' },
  { id: 'rack1', label: 'RACK 01', rack: 1, x: 24, y: 56, icon: '▤', detail: '시험 서버 3대의 예시 실장 그룹입니다.' },
  { id: 'rack2', label: 'RACK 02', rack: 2, x: 51, y: 56, icon: '▤', detail: '시험 서버 2대의 예시 실장 그룹입니다.' },
  { id: 'iot', label: 'IoT 게이트웨이', prefixes: ['GW'], x: 79, y: 56, icon: '⊞', detail: '센서의 연동 후보 경로입니다.' },
  { id: 'power', label: '전원 설비', prefixes: ['UPS'], x: 13, y: 82, icon: 'ϟ', detail: 'UPS 관측 상태를 집계합니다.' },
  { id: 'services', label: '음성 중계', prefixes: ['RoIP'], x: 49, y: 82, icon: '◇', detail: 'RoIP 관측 상태를 집계합니다.' },
  { id: 'sensors', label: 'IoT 센서', prefixes: ['BLE', 'FIRE', 'ENV'], x: 85, y: 82, icon: '∷', detail: 'BLE, 화재 및 온습도 자산을 집계합니다.' },
];
const links = [
  ['edge', 'network'], ['network', 'rack1'], ['network', 'rack2'], ['network', 'iot'],
  ['rack1', 'power', true], ['rack2', 'power', true], ['network', 'services'], ['iot', 'sensors'],
];
const rackUnits = 42;
const date = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', hourCycle: 'h23', hour: '2-digit', minute: '2-digit', second: '2-digit',
});

function createElement(tag, className, label) {
  const element = document.createElement(tag);
  if (className) element.className = className;
  if (label !== undefined) element.textContent = label;
  return element;
}
function statusBadge(state) {
  return createElement('span', 'structure-status tone-' + state, states[state]);
}
function statuses(assets) {
  return assets.reduce((counts, asset) => {
    counts[asset.state in states ? asset.state : 'unknown']++;
    return counts;
  }, { critical: 0, warning: 0, normal: 0, unknown: 0 });
}
function overallState(assets) {
  const counts = statuses(assets);
  return stateOrder.find(state => counts[state] > 0) || 'unknown';
}
function formatCount(count) {
  return structureNumber.format(count) + '대';
}
function textGroup(label, text) {
  const group = createElement('div', 'structure-text-group');
  group.append(createElement('span', '', label), createElement('strong', '', text));
  return group;
}
function button(label, className, handler) {
  const element = createElement('button', className, label);
  element.type = 'button';
  element.addEventListener('click', handler);
  return element;
}
function setStatus(target, state) {
  target.className = 'structure-status tone-' + state;
  target.textContent = states[state];
}

function drawTopology(canvas, selected) {
  const { width, height } = canvas.getBoundingClientRect();
  const context = canvas.getContext('2d');
  if (!context || width === 0 || height === 0) return;
  const ratio = window.devicePixelRatio || 1;
  canvas.width = width * ratio;
  canvas.height = height * ratio;
  context.scale(ratio, ratio);
  const nodes = new Map(baseTopology.map(node => [node.id, node]));
  for (const [parent, child, power] of links) {
    const start = nodes.get(parent);
    const end = nodes.get(child);
    const active = selected === parent || selected === child;
    const x = start.x / 100 * width;
    const y = start.y / 100 * height;
    const endX = end.x / 100 * width;
    const endY = end.y / 100 * height;
    const midY = y + (endY - y) / 2 + (parent === 'rack2' && power ? 13 : 0);
    const bypass = parent === 'network' && child === 'services';
    context.beginPath();
    context.moveTo(x, y);
    context.lineTo(x, midY);
    if (bypass) {
      const sideX = width * .65;
      context.lineTo(sideX, midY);
      context.lineTo(sideX, endY);
    } else {
      context.lineTo(endX, midY);
    }
    context.lineTo(endX, endY);
    context.setLineDash(power ? [5, 6] : []);
    context.strokeStyle = active ? '#52e5d7' : power ? '#9a8058' : '#396783';
    context.lineWidth = active ? 2.2 : 1.5;
    context.shadowColor = '#1894a7';
    context.shadowBlur = active ? 9 : 0;
    context.stroke();
  }
}

function createTopology(body, details, readSnapshot) {
  const panel = createElement('article', 'structure-panel structure-topology-panel');
  const header = createElement('div', 'structure-panel-head');
  const heading = createElement('div');
  heading.append(createElement('h2', '', '계통 연결도'), createElement('p', '', '논리 그룹 · 선택 시 상태와 자산 조회'));
  const toolbar = createElement('div', 'structure-toggle');
  const scroller = createElement('div', 'structure-scroller');
  scroller.tabIndex = 0;
  scroller.setAttribute('aria-label', '계통 연결도 스크롤 영역');
  const scene = createElement('div', 'structure-scene perspective');
  const canvas = createElement('canvas', 'structure-edges');
  canvas.setAttribute('aria-hidden', 'true');
  scene.append(canvas);
  const entries = [];
  let selected = 'network';
  let zoom = 1;

  function refresh() {
    for (const { node, element, count } of entries) {
      const assets = readSnapshot().assets.filter(asset => node.rack ? asset.rack === node.rack
        : node.prefixes.some(prefix => asset.id.startsWith(prefix + '-')));
      const state = overallState(assets);
      element.className = 'structure-node tone-' + state + (node.id === selected ? ' picked' : '');
      element.setAttribute('aria-pressed', String(node.id === selected));
      count.textContent = formatCount(assets.length) + ' · ' + states[state];
      if (node.id === selected) renderNodeDetails(details, node, assets, state);
    }
    drawTopology(canvas, selected);
  }

  for (const node of baseTopology) {
    const element = button('', 'structure-node', () => {
      selected = node.id;
      refresh();
    });
    element.style.setProperty('--x', node.x + '%');
    element.style.setProperty('--y', node.y + '%');
    const icon = createElement('span', 'structure-node-icon', node.icon);
    icon.setAttribute('aria-hidden', 'true');
    const count = createElement('span', 'structure-node-count');
    element.append(icon, createElement('strong', '', node.label), count);
    entries.push({ node, element, count });
    scene.append(element);
  }

  const toggle3d = button('입체', 'structure-tool selected', () => perspective(true));
  const toggle2d = button('평면', 'structure-tool', () => perspective(false));
  function perspective(enabled) {
    scene.classList.toggle('perspective', enabled);
    toggle3d.classList.toggle('selected', enabled);
    toggle2d.classList.toggle('selected', !enabled);
    toggle3d.setAttribute('aria-pressed', String(enabled));
    toggle2d.setAttribute('aria-pressed', String(!enabled));
  }
  const plus = button('+', 'structure-tool', () => resize(.2));
  plus.setAttribute('aria-label', '연결도 확대');
  const minus = button('−', 'structure-tool', () => resize(-.2));
  minus.setAttribute('aria-label', '연결도 축소');
  function resize(delta) {
    zoom = Math.max(1, Math.min(1.6, Math.round((zoom + delta) * 10) / 10));
    scene.style.setProperty('--diagram-zoom', String(zoom));
    minus.disabled = zoom === 1;
    plus.disabled = zoom === 1.6;
    drawTopology(canvas, selected);
  }
  toolbar.append(toggle3d, toggle2d, minus, plus);
  perspective(true);
  resize(0);
  header.append(heading, toolbar);
  scroller.append(scene);
  const footer = createElement('div', 'structure-diagram-key');
  footer.append(createElement('span', 'structure-link-key', '논리 연결'), createElement('span', 'structure-link-key power', '전원 관계'), createElement('span', 'structure-diagram-note', '시험용 예시 연결 · 물리 배선 위치 확인 필요'));
  panel.append(header, scroller, footer);
  body.append(panel);

  const observer = new ResizeObserver(() => drawTopology(canvas, selected));
  observer.observe(scene);
  return { refresh, destroy: () => observer.disconnect() };
}

function renderNodeDetails(details, node, assets, state) {
  const counts = statuses(assets);
  const head = createElement('div', 'structure-details-title');
  head.append(createElement('div', '', node.label), statusBadge(state));
  const stats = createElement('div', 'structure-detail-stats');
  for (const key of stateOrder) {
    const stat = textGroup(states[key], formatCount(counts[key]));
    stat.classList.add('tone-' + key);
    stats.append(stat);
  }
  const items = createElement('ul', 'structure-items');
  const sortedAssets = [...assets].sort((a, b) => stateOrder.indexOf(a.state) - stateOrder.indexOf(b.state) || a.id.localeCompare(b.id));
  for (const asset of sortedAssets.slice(0, 6)) {
    const li = createElement('li');
    li.append(createElement('span', '', asset.id), statusBadge(asset.state));
    items.append(li);
  }
  const foot = sortedAssets.length > 6
    ? createElement('p', 'structure-muted', '상태 우선 6대 표시 · 총 ' + formatCount(sortedAssets.length))
    : createElement('p', 'structure-muted', '장비 상태는 시험 에뮬레이터 관측값입니다.');
  details.replaceChildren(createElement('h2', '', '선택한 그룹'), head, createElement('p', 'structure-muted', node.detail), stats,
    createElement('h3', '', '관제 자산'), items, foot);
}

function createRacks(body, details, readSnapshot) {
  const panel = createElement('article', 'structure-panel structure-rack-panel');
  const heading = createElement('div', 'structure-panel-head');
  const label = createElement('div');
  label.append(createElement('h2', '', '랙 전면도'), createElement('p', '', '2개 랙 · 랙별 42U 시험 배치'));
  const toolbar = createElement('div', 'structure-toggle');
  const scroller = createElement('div', 'structure-scroller');
  scroller.tabIndex = 0;
  scroller.setAttribute('aria-label', '랙 전면도 스크롤 영역');
  const floor = createElement('div', 'structure-rack-floor');
  const flat = button('전면', 'structure-tool', () => perspective(false));
  const isometric = button('입체', 'structure-tool', () => perspective(true));

  function perspective(enabled) {
    floor.classList.toggle('perspective', enabled);
    flat.classList.toggle('selected', !enabled);
    isometric.classList.toggle('selected', enabled);
    flat.setAttribute('aria-pressed', String(!enabled));
    isometric.setAttribute('aria-pressed', String(enabled));
  }
  perspective(false);
  toolbar.append(flat, isometric);
  heading.append(label, toolbar);
  scroller.append(floor);
  const footer = createElement('div', 'structure-diagram-key');
  for (const state of stateOrder) footer.append(statusBadge(state));
  footer.append(createElement('span', 'structure-diagram-note', '2U 가정 · 장비 크기 및 실장 위치 확인 필요'));
  panel.append(heading, scroller, footer);
  body.append(panel);

  const rails = new Map();
  let selected = readSnapshot().assets.find(asset => asset.rack && asset.state === 'critical')?.id
    ?? readSnapshot().assets.find(asset => asset.rack)?.id;
  const assetNodes = new Map();
  for (const rack of [1, 2]) {
    const cabinet = createElement('section', 'structure-cabinet');
    const header = createElement('div', 'structure-rack-header');
    const status = statusBadge('unknown');
    header.append(createElement('h3', '', 'RACK ' + String(rack).padStart(2, '0')), status);
    const rail = createElement('div', 'structure-rack-rail');
    const ticks = createElement('div', 'structure-rack-ticks');
    ticks.setAttribute('aria-hidden', 'true');
    for (let unit = rackUnits; unit >= 1; unit--) {
      ticks.append(createElement('span', unit % 5 === 0 ? 'major' : '', String(unit).padStart(2, '0')));
    }
    const equipment = createElement('div', 'structure-rack-equipment');
    const occupancy = createElement('div', 'structure-rack-occupancy');
    const used = createElement('span');
    const progress = createElement('progress', 'structure-rack-progress');
    progress.max = rackUnits;
    progress.setAttribute('aria-label', 'RACK ' + rack + ' 점유 유닛');
    rail.append(ticks, equipment);
    occupancy.append(used, progress);
    cabinet.append(header, rail, occupancy);
    floor.append(cabinet);
    rails.set(rack, { status, equipment, used, progress });
  }

  function refresh() {
    const snapshot = readSnapshot();
    const rackAssets = snapshot.assets.filter(asset => rails.has(asset.rack) && Number.isInteger(asset.unit) && asset.unit >= 1 && asset.unit < rackUnits);
    const ids = new Set(rackAssets.map(asset => asset.id));
    for (const [id, item] of assetNodes) {
      if (!ids.has(id)) {
        item.element.remove();
        assetNodes.delete(id);
      }
    }
    for (const [rack, entries] of rails) {
      const assets = rackAssets.filter(asset => asset.rack === rack);
      const occupied = new Set(assets.flatMap(asset => [asset.unit, asset.unit + 1])).size;
      setStatus(entries.status, overallState(assets));
      entries.used.textContent = assets.length + '대 · ' + occupied + ' / ' + rackUnits + 'U 사용';
      entries.progress.value = occupied;
      for (const asset of assets) {
        if (!assetNodes.has(asset.id)) {
          const element = button('', 'structure-rack-device', () => {
            selected = asset.id;
            refresh();
          });
          const lamps = createElement('span', 'structure-rack-leds');
          lamps.setAttribute('aria-hidden', 'true');
          lamps.append(document.createElement('i'), document.createElement('i'), document.createElement('i'));
          const units = createElement('small');
          element.append(lamps, createElement('strong', '', asset.id), units);
          assetNodes.set(asset.id, { element, units });
        }
        const { element, units } = assetNodes.get(asset.id);
        if (element.parentElement !== entries.equipment) entries.equipment.append(element);
        const row = rackUnits - asset.unit;
        element.style.gridRow = row + ' / span 2';
        element.className = 'structure-rack-device tone-' + asset.state + (asset.id === selected ? ' picked' : '');
        units.textContent = 'U' + asset.unit + '–' + (asset.unit + 1);
        element.setAttribute('aria-pressed', String(asset.id === selected));
        element.setAttribute('aria-label', asset.id + ' · ' + units.textContent + ' · ' + states[asset.state]);
      }
    }
    const asset = rackAssets.find(item => item.id === selected) ?? rackAssets[0];
    renderRackDetails(details, asset);
  }
  return { refresh, destroy() {} };
}

function renderRackDetails(details, asset) {
  const title = createElement('h2', '', '선택한 장비');
  if (!asset) {
    details.replaceChildren(title, createElement('p', 'structure-muted', '실장 자산이 없습니다.'));
    return;
  }
  const heading = createElement('div', 'structure-details-title');
  heading.append(createElement('div', '', asset.id), statusBadge(asset.state));
  const fields = createElement('div', 'structure-detail-stats');
  fields.append(textGroup('랙', 'RACK ' + String(asset.rack).padStart(2, '0')), textGroup('실장 위치', 'U' + asset.unit + '–' + (asset.unit + 1)),
    textGroup('자산 유형', asset.type), textGroup('높이', '2U (가정)'));
  const cpu = createElement('progress', 'structure-cpu');
  cpu.setAttribute('aria-label', 'CPU 사용률');
  cpu.max = 100;
  const hasCpu = Number.isFinite(asset.cpu);
  const observed = new Date(asset.collectedAt ?? NaN);
  const sources = {
    'emulator-http': 'HTTP 에뮬레이터', redfish: 'Redfish 시험 BMC',
    'snmp-v3': 'SNMPv3 시험 MIB', 'agent-https': 'Host Agent 시험 수신',
  };
  const source = sources[asset.managementSource];
  if (hasCpu) cpu.value = asset.cpu;
  const hardware = asset.hardware;
  const hardwareDetails = hardware ? [
    createElement('h3', '', 'BMC 하드웨어'),
    textGroup('전원', hardware.powerState),
    textGroup('물리 메모리', hardware.memoryGiB + ' GiB'),
    textGroup('프로세서', hardware.processorCount + '개'),
  ] : [];
  details.replaceChildren(title, heading, fields, ...hardwareDetails, createElement('h3', '', '서버 자원'),
    textGroup('CPU 사용률', hasCpu ? asset.cpu + '%' : '미수집'), ...(hasCpu ? [cpu] : []),
    createElement('p', 'structure-muted', Number.isFinite(observed.getTime()) && source
      ? date.format(observed) + ' KST 수집 · ' + source
      : '최근 수집 표본 없음'));
}

export function mountStructure(container, snapshot, view) {
  const racks = view === 'racks';
  const page = createElement('section', 'structure-page');
  const title = createElement('div', 'structure-title');
  const heading = createElement('div');
  heading.append(createElement('h1', '', racks ? '랙 실장도' : '네트워크 토폴로지'),
    createElement('p', '', racks ? '시험함-A · 물리 서버 5대의 실장 위치와 최근 관측 상태'
      : '시험함-A · 네트워크 구간별 자산 상태와 시험 연결 관계'));
  title.append(heading, createElement('span', 'structure-badge', '시험 데이터'));
  const body = createElement('div', 'structure-body');
  const details = createElement('aside', 'structure-panel structure-details');
  const widget = racks ? createRacks(body, details, () => snapshot) : createTopology(body, details, () => snapshot);
  body.append(details);
  page.append(title, body);
  container.replaceChildren(page);
  widget.refresh();

  return {
    update(next) {
      snapshot = next;
      widget.refresh();
    },
    destroy() {
      widget.destroy();
    },
  };
}
