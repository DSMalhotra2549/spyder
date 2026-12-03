/// <reference lib="dom" />
// P65: old sessions and away periods convert to blocks once (migration 003), including a session
// still running when Spyder last ran.
import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { splitTasks } from '../../src/core/tasks';
import { Db } from '../../src/main/db/db';
import { buildSheets } from '../../src/main/export';
import { loadSettings } from '../../src/main/settings';
import { loadMigrationsFromDisk } from '../../src/main/db/loadFromDisk';
import { migrate } from '../../src/main/db/migrate';
import { freshDataDir, launch, ROOT } from './helpers';

const T = (h: number, m = 0) => new Date(2026, 10, 24, h, m).getTime();

test('old sessions become one block each; away periods become blocks or untracked (P65)', async () => {
  const dir = freshDataDir();
  const db = new Db(join(dir, 'spyder.db'));
  migrate(db, loadMigrationsFromDisk(join(ROOT, 'src/main/db/migrations')).filter((m) => m.version <= 2), T(9));
  db.run("INSERT INTO projects (id, name, color, archived, created_ms) VALUES ('p1', 'Client A', '#22D3EE', 0, 0)");
  const session = (id: string, kind: string, name: string | null, s: number, e: number | null, status: string, project: string | null = null) => {
    db.run(
      `INSERT INTO sessions (id, kind, name, project_id, planned_sec, direction, status, started_ms, ended_ms, elapsed_sec, created_ms)
       VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)`,
      id, kind, name, project, kind === 'planned' || kind === 'timed' ? 1800 : null, kind === 'planned' ? 'down' : null, status, s, e,
      e === null ? 0 : (e - s) / 1000, s,
    );
    db.run('INSERT INTO segments (id, session_id, start_ms, end_ms, source) VALUES (?, ?, ?, ?, ?)', `g-${id}`, id, s, e, 'live');
  };
  session('a', 'planned', 'Replying to emails', T(10), T(10, 50), 'done', 'p1');
  session('b', 'timed', 'Inbox zero', T(10, 50), T(11, 5), 'done');
  session('c', 'open', null, T(11, 30), null, 'running'); // Spyder stopped while this ran
  const away = (id: string, s: number, e: number, c: string | null, label: string | null = null) =>
    db.run('INSERT INTO away_periods (id, start_ms, end_ms, reason, classification, label) VALUES (?, ?, ?, ?, ?, ?)', id, s, e, 'idle', c, label);
  away('w1', T(11, 5), T(11, 10), 'break');
  away('w2', T(11, 10), T(11, 20), 'meeting', 'Standup');
  away('w3', T(11, 20), T(11, 25), 'offline_work', 'Whiteboard');
  away('w4', T(11, 25), T(11, 30), 'not_working');
  db.run("INSERT INTO heartbeat (id, ts_ms, engine_state) VALUES (1, ?, '{\"mode\":\"working\",\"current\":{\"id\":\"c\"},\"prompts\":[]}')", T(11, 40));
  db.run("INSERT INTO settings (key, value) VALUES ('checkInIntervalSec', '900'), ('defaultDirection', '\"up\"')");
  db.close();

  const s = await launch({ dataDir: dir, now: '2026-11-24T12:00:00' });
  try {
    const rows = s.db().prepare('SELECT kind, name, project_id, planned_sec, status, started_ms, ended_ms FROM sessions WHERE deleted_ms IS NULL ORDER BY started_ms').all();
    expect(rows).toEqual([
      { kind: 'open', name: 'Replying to emails', project_id: null, planned_sec: null, status: 'done', started_ms: T(10), ended_ms: T(10, 50) },
      { kind: 'open', name: 'Inbox zero', project_id: null, planned_sec: null, status: 'done', started_ms: T(10, 50), ended_ms: T(11, 5) },
      { kind: 'break', name: 'Break', project_id: null, planned_sec: null, status: 'done', started_ms: T(11, 5), ended_ms: T(11, 10) },
      { kind: 'open', name: 'Standup', project_id: null, planned_sec: null, status: 'done', started_ms: T(11, 10), ended_ms: T(11, 20) },
      { kind: 'open', name: 'Whiteboard', project_id: null, planned_sec: null, status: 'done', started_ms: T(11, 20), ended_ms: T(11, 25) },
      // The running session ends at the last heartbeat and waits for an answer.
      { kind: 'open', name: null, project_id: null, planned_sec: null, status: 'done', started_ms: T(11, 30), ended_ms: T(11, 40) },
    ]);
    expect(s.db().prepare('SELECT COUNT(*) AS n FROM away_periods').get()).toEqual({ n: 0 });
    expect(s.db().prepare("SELECT COUNT(*) AS n FROM settings WHERE key IN ('checkInIntervalSec', 'defaultDirection')").get()).toEqual({ n: 0 });
    // Not working became untracked; the cut block is asked about; nothing is running.
    const vm = await s.dashboard.evaluate(() => window.spyder.getDay('2026-11-24'));
    expect(vm.summary.untracked.map((u) => [u.startMs, u.endMs])).toContainEqual([T(11, 25), T(11, 30)]);
    await expect(s.prompt.getByTestId('prompt-account')).toContainText('What did you do 11:30–11:40?');
    expect(((await s.debug.state()).host as { engine: { loop: unknown } }).engine.loop).toBeNull();
  } finally {
    await s.close();
  }
});

test('migration 014 keeps existing tags and accepts Non-productive work and Time waste (P108)', () => {
  const dir = freshDataDir();
  const db = new Db(join(dir, 'spyder.db'));
  const all = loadMigrationsFromDisk(join(ROOT, 'src/main/db/migrations'));
  migrate(db, all.filter((m) => m.version <= 13), T(9));
  const add = (id: string, kind: string, tag: string | null) => {
    db.run(
      `INSERT INTO sessions (id, kind, tag, name, status, started_ms, ended_ms, elapsed_sec, created_ms) VALUES (?, ?, ?, 'x', 'done', ?, ?, 900, 0)`,
      id, kind, tag, T(10), T(10, 15),
    );
    db.run(`INSERT INTO segments (id, session_id, start_ms, end_ms, source) VALUES (?, ?, ?, ?, 'live')`, `g-${id}`, id, T(10), T(10, 15));
  };
  add('gym', 'break', 'gym');
  add('work', 'open', null);
  expect(() => add('early', 'open', 'nonprod')).toThrow();
  migrate(db, all, T(9));
  add('np', 'open', 'nonprod');
  add('w', 'break', 'waste');
  expect(() => add('bad', 'break', 'nap')).toThrow();
  expect(db.all('SELECT id, tag FROM sessions ORDER BY id')).toEqual([
    { id: 'gym', tag: 'gym' },
    { id: 'np', tag: 'nonprod' },
    { id: 'w', tag: 'waste' },
    { id: 'work', tag: null },
  ]);
  expect(db.all('SELECT session_id FROM segments ORDER BY session_id').length).toBe(4);
  db.close();
});

test('block_tasks has one row per task, split like the app splits them; Export has a Tasks sheet (P109)', () => {
  const dir = freshDataDir();
  const db = new Db(join(dir, 'spyder.db'));
  migrate(db, loadMigrationsFromDisk(join(ROOT, 'src/main/db/migrations')), T(9));
  const add = (id: string, kind: string, name: string | null, h: number, deleted = false) =>
    db.run(
      `INSERT INTO sessions (id, kind, name, status, started_ms, ended_ms, elapsed_sec, created_ms, deleted_ms) VALUES (?, ?, ?, 'done', ?, ?, 900, 0, ?)`,
      id, kind, name, T(h), T(h, 15), deleted ? T(h) : null,
    );
  const answers = {
    a: 'Email + Call with Sam',
    b: 'Plan  +  + Ship it ',
    c: 'Fix 1+1 bug',
    d: 'Took a nap + Walk',
  };
  add('a', 'open', answers.a, 10);
  add('b', 'open', answers.b, 11);
  add('c', 'open', answers.c, 12);
  add('d', 'break', answers.d, 13);
  add('none', 'open', null, 14); // not accounted for
  add('brk', 'break', 'Break', 15); // a break with no answer of its own
  add('gone', 'open', 'Deleted + Too', 16, true);
  const rows = db.all<{ block_id: string; task_no: number; task: string }>('SELECT block_id, task_no, task FROM block_tasks ORDER BY started_ms, task_no');
  expect(rows).toEqual(
    Object.entries(answers).flatMap(([id, a]) => splitTasks(a).map((task, i) => ({ block_id: id, task_no: i + 1, task }))),
  );
  expect(rows.map((r) => r.task)).toEqual(['Email', 'Call with Sam', 'Plan', 'Ship it', 'Fix 1+1 bug', 'Took a nap', 'Walk']);

  const tasks = buildSheets(db, '2026-11-24', '2026-11-24', T(18), loadSettings(db)).find((s) => s.name === 'Tasks')!;
  expect(tasks.columns.map((c) => c.header)).toEqual(['Date', 'Start', 'End', 'Kind', 'Task #', 'Task']);
  expect(tasks.rows.map((r) => [r[3], r[4], r[5]])).toEqual([
    ['open', 1, 'Email'],
    ['open', 2, 'Call with Sam'],
    ['open', 1, 'Plan'],
    ['open', 2, 'Ship it'],
    ['open', 1, 'Fix 1+1 bug'],
    ['break', 1, 'Took a nap'],
    ['break', 2, 'Walk'],
  ]);
  db.close();
});
