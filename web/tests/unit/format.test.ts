import { describe, expect, it } from 'vitest';
import { formatClock, formatStorage, formatTime, splitMinutes, UNKNOWN } from '../../src/lib/format';

describe('formatting degrades instead of crashing', () => {
  it('formats elapsed time', () => {
    expect(formatClock(0)).toBe('00:00');
    expect(formatClock(83.9)).toBe('01:23');
    expect(formatClock(3723)).toBe('1:02:03');
  });

  it('formats storage', () => {
    expect(formatStorage(58_400_000)).toBe('58.4 GB');
    expect(formatStorage(240_000_000)).toBe('240 GB');
    expect(formatStorage(812_000)).toBe('812 MB');
    expect(formatStorage(0)).toBe('0 MB');
  });

  it('splits remaining time', () => {
    expect(splitMinutes(9_240)).toEqual({ hours: 2, minutes: 34 });
    expect(splitMinutes(59)).toEqual({ hours: 0, minutes: 0 });
  });

  it.each([undefined, null, NaN, -1, Infinity])('returns a placeholder for %s', (bad) => {
    expect(formatClock(bad)).toBe(UNKNOWN);
    expect(formatStorage(bad)).toBe(UNKNOWN);
    expect(splitMinutes(bad)).toBeNull();
  });

  it('formats wall-clock time and tolerates an invalid date', () => {
    expect(formatTime(new Date(2026, 0, 2, 14, 3, 7).getTime())).toBe('14:03:07');
    expect(formatTime(NaN)).toBe(UNKNOWN);
  });
});
