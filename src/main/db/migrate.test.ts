import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { Db } from './db';
import { loadMigrationsFromDisk } from './loadFromDisk';
import { migrate } from './migrate';
import { insertEndedBlock, lastAnswer, pendingBlocks, topApps, writeAnswers } from './repo';

const dirs: string[] = [];
function openTempDb() {
  const dir = mkdtempSync(join(tmpdir(), 'spyder-db-test-'));
  dirs.push(dir);
  const file = join(dir, 'spyder.db');
  const db = new Db(file);
  migrate(db, loadMigrationsFromDisk(), 1_700_000_000_000);
  return { db, file };
}

afterEach(() => {
  while (dirs.length) rmSync(dirs.pop()!, { recursive: true, force: true });
});

describe('main DB migrations & repo', () => {
  it('applies all migrations including 016 indexes and is idempotent', () => {
    const { db } = openTempDb();
    const idxs = db
      .all<{ name: string }>("SELECT name FROM sqlite_master WHERE type = 'index' AND name LIKE 'idx_%'")
      .map((r) => r.name);
    expect(idxs).toEqual(
      expect.arrayContaining(['idx_segments_session', 'idx_flags_ts', 'idx_flags_session', 'idx_review_items_date', 'idx_sleep_wake']),
    );
    // Re-running migrate is a no-op.
    migrate(db, loadMigrationsFromDisk(), 1_700_000_000_000);
    db.close();
  });

  it('supports read-only connections and safe transaction rollback', () => {
    const { db, file } = openTempDb();
    expect(() =>
      db.transaction(() => {
        db.run('INSERT INTO settings (key, value) VALUES (?, ?)', 'k', '1');
        throw new Error('boom');
      }),
    ).toThrow('boom');
    expect(db.get('SELECT value FROM settings WHERE key = ?', 'k')).toBeUndefined();
    db.close();

    const ro = new Db(file, { readOnly: true });
    expect(ro.all('SELECT version FROM schema_migrations').length).toBeGreaterThan(0);
    ro.close();
  });

  it('tracks pending blocks, answers, lastAnswer, and bounded topApps', () => {
    const { db } = openTempDb();
    const t0 = 1_700_000_000_000;
    insertEndedBlock(db, { id: 'b1', segmentId: 's1', startMs: t0, endMs: t0 + 900_000, tag: 'work', name: null, createdMs: t0 });
    expect(pendingBlocks(db, t0 - 1000, t0 + 900_000).map((b) => b.id)).toEqual(['b1']);
    writeAnswers(db, [{ id: 'b1', answer: 'Deep work', tag: 'work', efficiency: 75 }]);
    expect(pendingBlocks(db, t0 - 1000, t0 + 900_000)).toEqual([]);
    expect(lastAnswer(db)).toBe('Deep work');

    db.run(
      'INSERT INTO activity (start_ms, end_ms, exe, app_name, title, domain, browser, is_private) VALUES (?, ?, ?, ?, ?, ?, ?, 0)',
      t0, t0 + 60_000, 'code.exe', 'VS Code', 'a.ts', null, null,
    );
    expect(topApps(db, t0, t0 + 900_000)).toEqual(['VS Code']);
    db.close();
  });
});
