import { describe, expect, it } from 'vitest';
import { T } from './engine.testkit';
import { sleepView } from './promptView';
import { resolveSleep } from './sleep';

describe('a night’s sleep (P106)', () => {
  it('a bedtime before midnight belongs to the night before the wake time', () => {
    expect(resolveSleep(T(10, 5), 23 * 60 + 30, 9 * 60)).toEqual({ bedMs: T(23, 30, 0, 23), wakeMs: T(9) });
  });

  it('a bedtime after midnight is the same day as the wake time', () => {
    expect(resolveSleep(T(14, 21), 2 * 60 + 40, 11 * 60)).toEqual({ bedMs: T(2, 40), wakeMs: T(11) });
  });

  it('a wake time well after the computer came on is the day before', () => {
    // Computer on at 00:30 after sleeping 15:00–23:00.
    expect(resolveSleep(T(0, 30), 15 * 60, 23 * 60)).toEqual({ bedMs: T(15, 0, 0, 23), wakeMs: T(23, 0, 0, 23) });
  });

  it('a wake time just after midnight within slack counts as the next day', () => {
    expect(resolveSleep(T(23, 30), 15 * 60, 0)).toEqual({ bedMs: T(15), wakeMs: T(0, 0, 0, 25) });
  });

  it('the card shows when the computer was off', () => {
    expect(sleepView('x', T(2, 28), T(14, 21))).toMatchObject({ view: 'sleep', title: 'How did you sleep?', body: 'Computer off 02:28–14:21' });
  });
});
