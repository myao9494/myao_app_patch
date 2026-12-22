import { describe, expect, it } from 'vitest';
import { parseGridDate } from './gridDates';

describe('parseGridDate', () => {
  it('Univer が日付から変えた通し番号を、年月日に戻すこと（時刻は省く）', () => {
    expect(parseGridDate(46023)).toBe('2026-01-01');
    expect(parseGridDate(46387)).toBe('2026-12-31');
    expect(parseGridDate(46387.75)).toBe('2026-12-31');
  });

  it('文字のままの日付も読むこと', () => {
    expect(parseGridDate('2026-03-14')).toBe('2026-03-14');
    expect(parseGridDate('2026-03-14 11:29:01')).toBe('2026-03-14');
    expect(parseGridDate('2026/3/4')).toBe('2026-03-04');
    expect(parseGridDate('2026年3月4日')).toBe('2026-03-04');
  });

  it('日付として読めない値は null にすること', () => {
    for (const value of ['あした', '3/4 まで', '2026-02-30', '2026-13-01', 5, 20260314, -1, true, null]) {
      expect(parseGridDate(value), String(value)).toBeNull();
    }
  });
});
