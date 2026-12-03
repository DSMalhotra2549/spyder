// P106: a night's sleep. The engine records a gap of 4 h or more; the prompt asks about it once, today only.
import { resolveSleep, type DaySleep, type SleepQuality } from '../core/sleep';
import { addDays, dayStartFromKey, startOfDay } from '../core/schedule';
import type { Db } from './db/db';

export interface SleepAsk {
  id: string;
  offStartMs: number;
  offEndMs: number;
}

/** The latest gap today that hasn't been answered or skipped. */
export function pendingSleep(db: Db, nowMs: number): SleepAsk | null {
  const r = db.get<{ id: string; off_start_ms: number; off_end_ms: number }>(
    'SELECT id, off_start_ms, off_end_ms FROM sleep WHERE answered_ms IS NULL AND off_end_ms >= ? ORDER BY off_end_ms DESC LIMIT 1',
    startOfDay(nowMs),
  );
  return r ? { id: r.id, offStartMs: r.off_start_ms, offEndMs: r.off_end_ms } : null;
}

export interface SleepAnswer {
  bedMin: number;
  wakeMin: number;
  quality: SleepQuality | null;
}

/** Save (times and quality) or Skip (null). Either way it isn't asked again. */
export function saveSleep(db: Db, id: string, a: SleepAnswer | null, nowMs: number): boolean {
  const row = db.get<{ off_end_ms: number }>('SELECT off_end_ms FROM sleep WHERE id = ?', id);
  if (!row) return false;
  const t = a && resolveSleep(row.off_end_ms, a.bedMin, a.wakeMin);
  db.run(
    'UPDATE sleep SET bed_ms = ?, wake_ms = ?, quality = ?, answered_ms = ? WHERE id = ?',
    t?.bedMs ?? null, t?.wakeMs ?? null, a?.quality ?? null, nowMs, id,
  );
  return true;
}

/** The night that ended on `date` (woke up that day), if it was answered. */
export function sleepOn(db: Db, date: string): DaySleep | null {
  const from = dayStartFromKey(date);
  const r = db.get<{ bed_ms: number; wake_ms: number; quality: SleepQuality | null }>(
    'SELECT bed_ms, wake_ms, quality FROM sleep WHERE wake_ms >= ? AND wake_ms < ? ORDER BY wake_ms DESC LIMIT 1',
    from,
    addDays(from, 1),
  );
  return r ? { bedMs: r.bed_ms, wakeMs: r.wake_ms, quality: r.quality } : null;
}
