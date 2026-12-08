import { isSameOrigin, readJson, RequestError, sendJson } from './provisioning-http.mjs';

export function createAlarmAcknowledgments(database, publish) {
  database.exec(`
    CREATE TABLE IF NOT EXISTS alarm_acknowledgments (
      alarm_id INTEGER PRIMARY KEY REFERENCES alarms(id) ON DELETE CASCADE,
      acknowledged_at TEXT NOT NULL,
      acknowledged_by TEXT NOT NULL,
      note TEXT NOT NULL
    );
  `);
  const fields = `
    a.id, a.asset, a.severity, a.opened, a.cleared,
    ack.acknowledged_at AS acknowledgedAt, ack.acknowledged_by AS acknowledgedBy,
    ack.note AS acknowledgmentNote`;
  const joined = 'FROM alarms a LEFT JOIN alarm_acknowledgments ack ON ack.alarm_id = a.id';
  const latest = database.prepare(`SELECT ${fields} ${joined} ORDER BY a.opened DESC, a.id DESC LIMIT 100`);
  const getById = database.prepare(`SELECT ${fields} ${joined} WHERE a.id = ?`);
  const add = database.prepare(`
    INSERT INTO alarm_acknowledgments (alarm_id, acknowledged_at, acknowledged_by, note)
    SELECT id, ?, ?, ? FROM alarms WHERE id = ? AND cleared IS NULL
    ON CONFLICT (alarm_id) DO NOTHING
  `);

  async function handle(req, res, path, operator) {
    const match = /^\/api\/alarms\/(\d+)\/ack$/.exec(path);
    if (!match) return false;
    if (req.method !== 'POST') {
      sendJson(res, 405, { error: '인지 기록은 POST로 요청하세요.' }, { Allow: 'POST' });
      return true;
    }
    if (!isSameOrigin(req)) throw new RequestError(403, '같은 출처의 장애 화면에서 다시 요청하세요.');
    const id = Number(match[1]);
    if (!Number.isSafeInteger(id) || id < 1) throw new RequestError(400, '올바른 장애 번호가 필요합니다.');
    const data = await readJson(req, 2048);
    if (!data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).some(key => key !== 'note')) {
      throw new RequestError(400, '인지 메모를 JSON 객체로 보내세요.');
    }
    const rawNote = data.note ?? '';
    if (typeof rawNote !== 'string' || rawNote.length > 300 || /[\u0000-\u001f\u007f]/u.test(rawNote)) {
      throw new RequestError(400, '인지 메모를 한 줄, 300자 이내로 입력하세요.');
    }
    const note = rawNote.trim();
    const author = operator?.username ?? '시뮬레이션 운용자';
    const time = new Date().toISOString();
    const inserted = add.run(time, author, note, id).changes;
    const alarm = getById.get(id);
    if (!alarm) throw new RequestError(404, '해당 장애가 없습니다.');
    if (!inserted && !(alarm.acknowledgedBy === author && alarm.acknowledgmentNote === note)) {
      throw new RequestError(409, alarm.cleared ? '이미 해제된 장애입니다.' : '이미 인지한 장애입니다.');
    }
    if (inserted) publish();
    sendJson(res, 200, { alarm });
    return true;
  }

  return { handle, recent: () => latest.all() };
}
