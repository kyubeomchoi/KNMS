const date = new Intl.DateTimeFormat('ko-KR', {
  timeZone: 'Asia/Seoul', dateStyle: 'short', timeStyle: 'medium',
});
const savedStatuses = {
  SUBMITTED: '승인 대기', APPROVED: '승인 완료', QUEUED: '대기열', SENT: '전송 중',
  UNKNOWN: '대조 필요', FAILED: '처리 실패', SUCCEEDED: '처리 완료', REJECTED: '반려',
};
const safe = value => String(value ?? '—').replace(/[&<>"']/g,
  character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]);
const time = value => value && Number.isFinite(Date.parse(value)) ? date.format(new Date(value)) : '—';
const statusPill = (label, severity) => `<span class="badge ${severity}"><i></i>${safe(label)}</span>`;
const statusLabels = { success: '성공', error: '실패', stale: '갱신 지연', waiting: '대기', disabled: '비활성', configured: '설정만 저장' };
const severityFor = { success: 'normal', error: 'critical', stale: 'warning', waiting: 'unknown', disabled: 'unknown', configured: 'unknown' };

export function mountOperations(container, { captureMode = false } = {}) {
  const root = document.createElement('section');
  root.innerHTML = `<div class="page-title"><div><h1>운용 점검</h1><p>수집기, 저장소와 개통 처리 상태를 조회합니다.</p></div><span class="label">LAB · 읽기 전용</span></div>
    <p class="muted" role="status">최근 상태를 확인 중입니다.</p>`;
  container.replaceChildren(root);
  async function refresh() {
    if (!root.isConnected) return;
    try {
      const response = await fetch('/api/operations', { signal: AbortSignal.timeout(5000) });
      if (!response.ok && response.status !== 503) throw new Error();
      const operations = await response.json();
      if (!root.isConnected) return;
      const { collector, storage, provisioning, uptimeSeconds } = operations;
      const cards = [
        ['스냅샷 수집', collector.status === 'success' ? '정상' : statusLabels[collector.status] ?? '확인 필요', time(collector.lastSnapshotAt) + ' KST', severityFor[collector.status]],
        ['SQLite 조회', storage.ready ? '응답' : '오류', storage.ready ? '점검 쿼리 응답' : '저장소 점검 필요', storage.ready ? 'normal' : 'critical'],
        ['가동 시간', Math.floor(uptimeSeconds / 60) + '분', '현재 웹 프로세스 기준', 'normal'],
      ];
      root.innerHTML = `<div class="page-title"><div><h1>운용 점검</h1><p>수집기, 저장소와 개통 처리 상태를 조회합니다.</p></div><span class="label">LAB · 읽기 전용</span></div>
        <section class="metrics alarm-metrics">${cards.map(([name, value, note, severity]) => `<article class="metric"><span class="metric-label">${name}<i class="${severity}" aria-hidden="true">●</i></span><strong>${safe(value)}</strong><small>${safe(note)}</small></article>`).join('')}</section>
        <section class="lower">
          <article class="panel"><div class="panel-head"><div><h2>서버별 수집 점검</h2><p>저장한 프로필의 마지막 자동 수집 · KST</p></div><a class="link" href="#admin">연결 설정 ↗</a></div>
          <div class="scroll"><table><thead><tr><th>서버</th><th>프로토콜</th><th>상태</th><th>최근 수집</th></tr></thead><tbody>
          ${collector.profiles.map(profile => `<tr><td><strong>${safe(profile.serverId)}</strong></td><td>${safe(profile.protocol)}</td><td>${statusPill(statusLabels[profile.status] ?? '확인 필요', severityFor[profile.status] ?? 'unknown')}</td><td>${time(profile.checkedAt)}</td></tr>`).join('')}
          </tbody></table></div></article>
          <article class="panel"><div class="panel-head"><div><h2>개통 작업 점검</h2><p>개통 처리와 수동 대조 상태</p></div><a class="link" href="#provisioning-status">작업 현황 ↗</a></div>
          <div class="scroll"><table><thead><tr><th>작업 상태</th><th>건수</th></tr></thead><tbody>
            ${Object.entries(provisioning.stats).map(([status, count]) => `<tr><td>${safe(savedStatuses[status] ?? status)}</td><td>${safe(count)}건</td></tr>`).join('')}
          </tbody></table></div></article>
        </section>`;
    } catch {
      if (root.isConnected) root.querySelector('[role="status"]')?.replaceChildren('점검 상태를 조회하지 못했습니다.');
    } finally {
      if (!captureMode && root.isConnected) setTimeout(refresh, 10000);
    }
  }
  refresh();
}
