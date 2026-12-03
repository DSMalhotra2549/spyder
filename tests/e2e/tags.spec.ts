/// <reference lib="dom" />
// P108: Non-productive work and Time waste. The prompt has one button per tag; non-productive work is work time
// that's never productive and can be rated; time waste is neither work nor break and has its own stat.
import { expect, test } from '@playwright/test';
import { join } from 'node:path';
import { dateKey } from '../../src/core/schedule';
import { Db } from '../../src/main/db/db';
import { dayVM } from '../../src/main/report';
import { loadSettings } from '../../src/main/settings';
import { statTexts } from '../../src/renderer/dashboard/stats';
import { launch, shot, type Launched } from './helpers';

let s: Launched | undefined;
test.afterEach(async () => {
  await s?.close().catch(() => undefined);
  s = undefined;
});

type Row = { name: string | null; kind: string; tag: string | null; efficiency: number | null };
const blocks = (l: Launched) =>
  l.db().prepare('SELECT name, kind, tag, efficiency FROM sessions WHERE deleted_ms IS NULL ORDER BY started_ms').all() as Row[];

test('the prompt saves Work, Non-productive, Time waste or Break; Today counts them apart (P108)', async () => {
  s = await launch({ scale: 1 });
  await s.widget.evaluate(() => window.spyder.openDashboard('today'));
  await s.dashboard.getByTestId('sidebar-start').click();
  await expect.poll(async () => ((await s!.debug.state()).host as { engine: { loop: unknown } }).engine.loop).not.toBeNull();
  const p = s.prompt;

  // Non-productive work needs an answer, and keeps the efficiency picked.
  await s.debug.advance(900);
  await expect(p.getByTestId('prompt-account')).toBeVisible();
  await expect(p.getByTestId('account-save')).toHaveText('Work');
  await p.getByTestId('account-nonprod').click();
  await expect(p.getByTestId('prompt-account')).toContainText('Say what you did, or pick Break');
  await p.getByLabel('Answer').fill('Filling expense forms');
  await p.getByTestId('account-efficiency').locator('[data-value="50"]').click();
  await shot(p, 'prompt-tags');
  await p.getByTestId('account-nonprod').click();
  await expect.poll(() => blocks(s!)[0]).toEqual({ name: 'Filling expense forms', kind: 'open', tag: 'nonprod', efficiency: 50 });

  // Time waste needs no answer and reads its tag.
  await s.debug.advance(900);
  await expect(p.getByTestId('prompt-account')).toBeVisible();
  await p.getByTestId('account-waste').click();
  await expect.poll(() => blocks(s!)[1]).toEqual({ name: 'Break', kind: 'break', tag: 'waste', efficiency: null });

  // "Each separately" has the same tags as toggles.
  await s.debug.advance(1800);
  await p.getByTestId('account-mode').locator('[data-value=each]').click();
  const rows = p.getByTestId('account-row');
  await rows.nth(0).getByTestId('account-row-waste').click();
  await rows.nth(0).getByLabel('Answer').fill('Scrolling');
  await rows.nth(1).getByLabel('Answer').fill('Writing the spec');
  await p.getByTestId('account-save').click();
  await expect.poll(() => blocks(s!).slice(2, 4)).toEqual([
    { name: 'Scrolling', kind: 'break', tag: 'waste', efficiency: null },
    { name: 'Writing the spec', kind: 'open', tag: null, efficiency: null },
  ]);

  // Today: the tags show in the log, the stat row has Time waste, and the numbers match the report.
  const d = s.dashboard;
  await d.evaluate(() => window.spyder.openDashboard('today'));
  const row = (answer: string) => d.getByTestId('block-row').filter({ has: d.getByTestId('block-answer').getByText(answer, { exact: true }) });
  await expect(row('Filling expense forms').getByTestId('block-tag')).toHaveValue('nonprod');
  await expect(row('Filling expense forms').getByTestId('block-efficiency')).toBeVisible();
  await expect(row('Time waste').getByTestId('block-tag')).toHaveValue('waste');
  await expect(row('Time waste').getByTestId('block-efficiency')).toHaveCount(0);

  const nowMs = (await s.debug.state()).now as number;
  const db = new Db(join(s.dataDir, 'spyder.db'));
  const vm = (() => {
    try {
      return dayVM(db, dateKey(nowMs), nowMs, loadSettings(db));
    } finally {
      db.close();
    }
  })();
  expect(vm.summary.nonProductiveSec).toBeGreaterThanOrEqual(15 * 60 - 1);
  expect(vm.summary.wasteSec).toBeGreaterThanOrEqual(30 * 60 - 1);
  // Non-productive work counts as work, never as productive time.
  expect(vm.summary.productiveSec).toBeLessThanOrEqual(vm.summary.workSec - vm.summary.nonProductiveSec);
  const t = statTexts(vm.summary, vm.streak);
  await expect(d.getByTestId('stat-waste')).toHaveText(t.waste);
  await expect(d.getByTestId('stat-waste-sub')).toHaveText(t.wasteSub);
  await expect(d.getByTestId('stat-work')).toHaveText(t.work);

  // A block can be re-tagged from Today; Time waste drops its rating.
  await row('Filling expense forms').getByTestId('block-tag').selectOption('waste');
  await expect(d.getByTestId('toast')).toContainText('“Filling expense forms” is now time waste');
  expect(blocks(s)[0]).toEqual({ name: 'Filling expense forms', kind: 'break', tag: 'waste', efficiency: null });
  await d.mouse.move(0, 0);
  await shot(d, 'today-tags');
});

