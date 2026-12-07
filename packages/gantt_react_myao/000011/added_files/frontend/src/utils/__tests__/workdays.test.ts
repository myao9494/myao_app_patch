/**
 * 稼働日の計算のテスト（バックエンドの tests/test_workdays.py と同じ例）。
 * 2024-01-05 は金曜、2024-01-06/07 は土日、2024-01-08（月）を休日にする。
 */
import { afterEach, describe, expect, it } from 'vitest';
import { countWorkdays, endAfterWorkdays, isWorkday, rollForwardToWorkday, setWeekendsOff } from '../workdays';

const HOLIDAYS = new Set(['2024-01-08']);
const day = (d: number) => new Date(2024, 0, d);

describe('workdays', () => {
  it('土日と休日は稼働日でないこと', () => {
    expect(isWorkday(day(5), HOLIDAYS)).toBe(true);
    expect(isWorkday(day(6), HOLIDAYS)).toBe(false);
    expect(isWorkday(day(7), HOLIDAYS)).toBe(false);
    expect(isWorkday(day(8), HOLIDAYS)).toBe(false);
    expect(isWorkday(day(9), HOLIDAYS)).toBe(true);
  });

  it('休みなら次の稼働日へ進めること', () => {
    expect(rollForwardToWorkday(day(5), HOLIDAYS)).toEqual(day(5));
    expect(rollForwardToWorkday(day(6), HOLIDAYS)).toEqual(day(9));
  });

  it('稼働日の日数から終了日（最終日の翌日）を求めること', () => {
    expect(endAfterWorkdays(day(5), 3, HOLIDAYS)).toEqual(day(11));
    expect(endAfterWorkdays(day(5), 1, HOLIDAYS)).toEqual(day(6));
    expect(endAfterWorkdays(day(6), 1, HOLIDAYS)).toEqual(day(10)); // 開始日が休みなら次の稼働日から
  });

  it('期間に含まれる稼働日を数えること', () => {
    expect(countWorkdays(day(5), day(11), HOLIDAYS)).toBe(3);
    expect(countWorkdays(day(6), day(9), HOLIDAYS)).toBe(0);
    expect(countWorkdays(day(11), day(5), HOLIDAYS)).toBe(0);
  });

  it('すべての日が休日なら、探し続けずにエラーにすること', () => {
    const everyDay = new Set<string>();
    for (let offset = 0; offset < 3700; offset += 1) {
      const date = new Date(2024, 0, 1 + offset);
      everyDay.add(`${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`);
    }
    expect(() => rollForwardToWorkday(day(1), everyDay)).toThrow();
  });
});

describe('土日も稼働日にする（setWeekendsOff(false)）', () => {
  afterEach(() => setWeekendsOff(true));

  it('土日を稼働日として数える（休日は休みのまま）', () => {
    setWeekendsOff(false);
    const holidays = new Set(['2024-01-08']);
    expect(isWorkday(new Date(2024, 0, 6), holidays)).toBe(true);
    expect(isWorkday(new Date(2024, 0, 8), holidays)).toBe(false);
    // 金曜から3稼働日: 金・土・日 → 終了日は月曜
    expect(endAfterWorkdays(new Date(2024, 0, 5), 3, holidays)).toEqual(new Date(2024, 0, 8));
    setWeekendsOff(true);
    expect(isWorkday(new Date(2024, 0, 6), holidays)).toBe(false);
  });
});
