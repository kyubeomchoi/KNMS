import { backup, DatabaseSync } from 'node:sqlite';
import { open, unlink } from 'node:fs/promises';
import { resolve } from 'node:path';

export function verifyDatabase(database) {
  const result = database.prepare('PRAGMA quick_check(1)').get();
  if (result?.quick_check !== 'ok') throw new Error('SQLite 무결성 점검에 실패했습니다.');
  const snapshotTable = database.prepare("SELECT 1 AS present FROM sqlite_schema WHERE type = 'table' AND name = 'snapshot'").get();
  if (!snapshotTable) throw new Error('KNMS LAB 데이터베이스 형식을 확인할 수 없습니다.');
}

async function copyDatabase(sourcePath, destinationPath) {
  const source = new DatabaseSync(sourcePath, { readOnly: true });
  let created = false;
  try {
    verifyDatabase(source);
    const file = await open(destinationPath, 'wx', 0o600);
    created = true;
    await file.close();
    await backup(source, destinationPath);
    const destination = new DatabaseSync(destinationPath, { readOnly: true });
    try {
      verifyDatabase(destination);
    } finally {
      destination.close();
    }
  } catch (error) {
    if (created) await unlink(destinationPath);
    throw error;
  } finally {
    source.close();
  }
}

const [source, destination, extra] = process.argv.slice(2);
if (!source || !destination || extra) {
  console.error('사용법: node scripts/lab-backup.mjs <원본 SQLite 파일> <새 백업 또는 복원 파일>');
  process.exitCode = 2;
} else {
  try {
    await copyDatabase(resolve(source), resolve(destination));
    console.log('KNMS SQLite 복사 및 무결성 점검 완료');
  } catch (error) {
    console.error(error.code === 'EEXIST' ? '대상 파일이 이미 존재합니다.' : error.message);
    process.exitCode = 1;
  }
}
