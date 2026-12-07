import { describe, expect, it } from 'vitest';
import { describeShift, formatDayWithWeekday, resolveStartInput, shiftDay, shiftDaysOf } from '../dayInput';

const ymd = (date: Date | null) => (date ? formatDayWithWeekday(date).slice(0, 10) : null);
const day = (text: string) => new Date(`${text}T00:00:00`);

describe('resolveStartInput（開始日の欄）', () => {
  it('年月日・月日を読むこと（月日は今の開始日にいちばん近い年）', () => {
    expect(ymd(resolveStartInput('2027-02-03', day('2026-12-04')))).toBe('2027-02-03');
    expect(ymd(resolveStartInput('2027/2/3', day('2026-12-04')))).toBe('2027-02-03');
    expect(ymd(resolveStartInput('2027年2月3日', day('2026-12-04')))).toBe('2027-02-03');
    expect(ymd(resolveStartInput('20270203', day('2026-12-04')))).toBe('2027-02-03');
    expect(ymd(resolveStartInput('２０２７－０２－０３', day('2026-12-04')))).toBe('2027-02-03');
    expect(ymd(resolveStartInput('1/5', day('2026-12-20')))).toBe('2027-01-05');
    expect(ymd(resolveStartInput('12月30日', day('2027-01-03')))).toBe('2026-12-30');
  });

  it('日数・読めない・ありえない日付は null（日数は、ずらす日数の欄で入れる）', () => {
    expect(resolveStartInput('', day('2026-12-04'))).toBeNull();
    expect(resolveStartInput('365', day('2026-12-04'))).toBeNull();
    expect(resolveStartInput('abc', day('2026-12-04'))).toBeNull();
    expect(resolveStartInput('2027-02-30', day('2026-12-04'))).toBeNull();
    expect(resolveStartInput('13/1', day('2026-12-04'))).toBeNull();
  });
});

describe('ずらす日数', () => {
  it('日数の入力を数にすること', () => {
    expect(shiftDaysOf('365')).toBe(365);
    expect(shiftDaysOf('365日')).toBe(365);
    expect(shiftDaysOf('+3')).toBe(3);
    expect(shiftDaysOf('-7日')).toBe(-7);
    expect(shiftDaysOf('３６５')).toBe(365);
    expect(shiftDaysOf('1/5')).toBeNull();
    expect(shiftDaysOf('99999')).toBeNull();
  });

  it('来年の同じ時期へは 365 日（年をまたいでも）', () => {
    expect(ymd(shiftDay(day('2026-12-04'), 365))).toBe('2027-12-04');
    expect(ymd(shiftDay(day('2026-12-30'), 3))).toBe('2027-01-02');
    expect(ymd(shiftDay(day('2026-12-04'), -7))).toBe('2026-11-27');
  });

  it('何日後 / 前かの説明', () => {
    expect(describeShift(365)).toBe('365日後');
    expect(describeShift(-7)).toBe('7日前');
    expect(describeShift(0)).toBe('そのまま');
  });
});
