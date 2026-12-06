// P106: a night's sleep. A gap of 4 h or more in the computer being on is asked about as sleep (bedtime, wake time,
// quality) instead of becoming a "Computer asleep or off" block.
import { addDays, atMinute } from './schedule';

/** A gap at least this long is sleep, not a nap (P106). */
export const SLEEP_MIN_MS = 4 * 3_600_000;

export const SLEEP_QUALITIES = ['poor', 'ok', 'good', 'great'] as const;
export type SleepQuality = (typeof SLEEP_QUALITIES)[number];
export const QUALITY_LABEL: Record<SleepQuality, string> = { poor: 'Poor', ok: 'OK', good: 'Good', great: 'Great' };
export const isSleepQuality = (v: unknown): v is SleepQuality => SLEEP_QUALITIES.includes(v as SleepQuality);

/** An answered night, as Today shows it. */
export interface DaySleep {
  bedMs: number;
  wakeMs: number;
  quality: SleepQuality | null;
}

/** Wake time typed a little after the computer came on still counts as that morning. */
const WAKE_SLACK_MS = 3_600_000;

/**
 * Turns the card's two times of day into instants: the wake time is its latest occurrence by when the computer came on
 * (`offEndMs`), and the bedtime its latest occurrence before the wake time, so a night across midnight works.
 */
export function resolveSleep(offEndMs: number, bedMin: number, wakeMin: number): { bedMs: number; wakeMs: number } {
  let wakeMs = atMinute(offEndMs, wakeMin);
  const nextWakeMs = atMinute(addDays(offEndMs, 1), wakeMin);
  if (nextWakeMs <= offEndMs + WAKE_SLACK_MS) wakeMs = nextWakeMs;
  else if (wakeMs > offEndMs + WAKE_SLACK_MS) wakeMs = atMinute(addDays(offEndMs, -1), wakeMin);
  let bedMs = atMinute(wakeMs, bedMin);
  if (bedMs >= wakeMs) bedMs = atMinute(addDays(wakeMs, -1), bedMin);
  return { bedMs, wakeMs };
}
