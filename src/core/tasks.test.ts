import { describe, expect, it } from 'vitest';
import { joinTasks, splitTasks } from './tasks';

describe('several tasks in one block (P105)', () => {
  it('joins tasks with " + ", dropping empty ones, and splits them back', () => {
    expect(joinTasks(['Email ', '', ' Call'])).toBe('Email + Call');
    expect(splitTasks('Email + Call')).toEqual(['Email', 'Call']);
    expect(splitTasks('Email')).toEqual(['Email']);
    expect(splitTasks('')).toEqual([]);
    // Only the spaced separator splits.
    expect(splitTasks('C++ and R+D')).toEqual(['C++ and R+D']);
  });
});
