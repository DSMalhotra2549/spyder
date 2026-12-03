/// <reference lib="dom" />
// P106: a gap of 4 h or more is a night's sleep: no "Computer asleep or off" block; the prompt asks when the user went
// to sleep and got up, and how well, and Today shows it.
import { expect, test } from '@playwright/test';
import { launch, shot, type Launched } from './helpers';

let s: Launched | undefined;
test.afterEach(async () => {
  await s?.close().catch(() => undefined);
  s = undefined;
});

const at = (hhmm: string) => new Date(`2026-11-24T${hhmm}:00`).getTime();
type SleepRow = { bed_ms: number | null; wake_ms: number | null; quality: string | null; answered_ms: number | null };
const sleeps = (l: Launched) => l.db().prepare('SELECT bed_ms, wake_ms, quality, answered_ms FROM sleep').all() as unknown as SleepRow[];

/** Track from startup from 01:00, then asleep until 14:21 (work hours 10–17): the morning isn't asked about. */
async function wakeAfterNight(): Promise<Launched> {
  const l = await launch({ now: '2026-11-24T01:00:00', env: { SPYDER_DEFAULTS: JSON.stringify({ trackFromStartup: true }) } });
  await expect.poll(async () => ((await l.debug.state()).host as { engine: { loop: unknown } }).engine.loop).not.toBeNull();
  await l.debug.simulateSuspend();
  await l.debug.setNow(at('14:21'));
  await l.debug.simulateResume();
  return l;
}

test('after a night the sleep card asks bedtime, wake time and quality; Today shows it (P106)', async () => {
  s = await wakeAfterNight();
  const p = s.prompt.getByTestId('prompt-sleep');
  await expect(p).toContainText('How did you sleep?');
  await expect(p).toContainText('Computer off 01:00–14:21');
  await expect(s.prompt.getByTestId('prompt-account')).toHaveCount(0);
  const gaps = s.db().prepare("SELECT COUNT(*) AS n FROM sessions WHERE name = 'Computer asleep or off'").get() as { n: number };
  expect(gaps.n).toBe(0);
  // It starts from when the computer was off.
  await expect(p.getByTestId('sleep-bed')).toHaveValue('01:00');
  await expect(p.getByTestId('sleep-wake')).toHaveValue('14:21');

  await p.getByTestId('sleep-bed').fill('02:40');
  await p.getByTestId('sleep-wake').fill('11:00');
  await p.getByTestId('sleep-quality').locator('[data-value="good"]').click();
  await shot(s.prompt, 'prompt-sleep');
  await p.getByTestId('sleep-save').click();

  await expect(p).toHaveCount(0);
  expect(sleeps(s)).toMatchObject([{ bed_ms: at('02:40'), wake_ms: at('11:00'), quality: 'good' }]);

  const d = s.dashboard;
  await d.evaluate(() => window.spyder.openDashboard('today'));
  const tile = d.getByTestId('stat-sleep');
  await expect(tile).toHaveText('8h 20m');
  await expect(d.getByTestId('stat-sleep-sub')).toHaveText('02:40–11:00 · Good');
  await shot(d, 'today-sleep');
});

test('Skip leaves no sleep and isn’t asked again (P106)', async () => {
  s = await wakeAfterNight();
  const p = s.prompt.getByTestId('prompt-sleep');
  await p.getByTestId('sleep-skip').click();
  await expect(p).toHaveCount(0);
  expect(sleeps(s)).toMatchObject([{ bed_ms: null, wake_ms: null, quality: null }]);
  expect(sleeps(s)[0].answered_ms).not.toBeNull();
  const d = s.dashboard;
  await d.evaluate(() => window.spyder.openDashboard('today'));
  await d.getByTestId('block-log').waitFor();
  await expect(d.getByTestId('stat-sleep')).toHaveCount(0);
});
