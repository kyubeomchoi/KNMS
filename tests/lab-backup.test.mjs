import assert from 'node:assert/strict';
import { execFile } from 'node:child_process';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { test } from 'node:test';

const run = promisify(execFile);
const script = fileURLToPath(new URL('../scripts/lab-backup.mjs', import.meta.url));

test('copies a live WAL database, verifies the restored copy, and refuses overwrite', async t => {
  const directory = await mkdtemp(join(tmpdir(), 'in0000-backup-'));
  const source = join(directory, 'live.sqlite');
  const backup = join(directory, 'backup.sqlite');
  const restored = join(directory, 'restore.sqlite');
  const database = new DatabaseSync(source);
  t.after(async () => {
    database.close();
    await rm(directory, { recursive: true, force: true });
  });
  database.exec("PRAGMA journal_mode=WAL; CREATE TABLE snapshot(body TEXT); INSERT INTO snapshot VALUES ('confirmed');");
  await run(process.execPath, [script, source, backup]);
  await run(process.execPath, [script, backup, restored]);
  await assert.rejects(run(process.execPath, [script, backup, restored]), error => error.code === 1);
  const restoredDatabase = new DatabaseSync(restored, { readOnly: true });
  try {
    assert.equal(restoredDatabase.prepare('PRAGMA quick_check').get().quick_check, 'ok');
    assert.equal(restoredDatabase.prepare('SELECT body FROM snapshot').get().body, 'confirmed');
  } finally {
    restoredDatabase.close();
  }
});
