/**
 * 「タスクの編集」画面の開始日・ずらす日数・期間（gantt_react_myao の編集画面・期間設定と同じ読み方と数え方）
 */
import { describe, expect, it } from 'vitest';

import {
  daysBetween,
  describeShift,
  dueFromPeriod,
  durationOf,
  formatDayWithWeekday,
  readPeriod,
  resolveStartInput,
  shiftDate,
  shiftDaysOf,
  startFromShift,
  shiftTextFor,
} from './taskPeriod';

describe('resolveStartInput（開始日の欄。ガントと同じ書き方を読む）', () => {
  it('年月日・月日を読む（月日は基準の日にいちばん近い年）', () => {
    expect(resolveStartInput('2027-02-03', '2026-12-04')).toBe('2027-02-03');
    expect(resolveStartInput('2027/2/3', '2026-12-04')).toBe('2027-02-03');
    expect(resolveStartInput('2027年2月3日', '2026-12-04')).toBe('2027-02-03');
    expect(resolveStartInput('20270203', '2026-12-04')).toBe('2027-02-03');
    expect(resolveStartInput('２０２７－０２－０３', '2026-12-04')).toBe('2027-02-03');
    expect(resolveStartInput('1/5', '2026-12-20')).toBe('2027-01-05');
    expect(resolveStartInput('12月30日', '2027-01-03')).toBe('2026-12-30');
    expect(resolveStartInput('1.5', '2026-12-20')).toBe('2027-01-05');
  });

  it('日数・読めない・ありえない日付は null（日数は、ずらす日数の欄で入れる）', () => {
    expect(resolveStartInput('', '2026-12-04')).toBeNull();
    expect(resolveStartInput('365', '2026-12-04')).toBeNull();
    expect(resolveStartInput('abc', '2026-12-04')).toBeNull();
    expect(resolveStartInput('2027-02-30', '2026-12-04')).toBeNull();
    expect(resolveStartInput('13/1', '2026-12-04')).toBeNull();
  });
});

describe('ずらす日数', () => {
  it('日数の入力を数にする（全角・「日」・符号も読む）', () => {
    expect(shiftDaysOf('365')).toBe(365);
    expect(shiftDaysOf('365日')).toBe(365);
    expect(shiftDaysOf('+3')).toBe(3);
    expect(shiftDaysOf('-7日')).toBe(-7);
    expect(shiftDaysOf('－７')).toBe(-7);
    expect(shiftDaysOf('３６５')).toBe(365);
    expect(shiftDaysOf('1/5')).toBeNull();
    expect(shiftDaysOf('99999')).toBeNull();
  });

  it('暦の日数でずらす（土日も数える。来年の同じ日は 365 日）', () => {
    expect(shiftDate('2026-12-04', 365)).toBe('2027-12-04');
    expect(shiftDate('2026-12-30', 3)).toBe('2027-01-02');
    expect(shiftDate('2026-12-11', 1)).toBe('2026-12-12'); // 金 → 土
    expect(daysBetween('2027-12-04', '2026-12-04')).toBe(365);
  });

  it('ずらす日数の欄 → 開始日の欄、開始日の欄 → ずらす日数の欄（どちらも開いたときの開始日が起点）', () => {
    expect(startFromShift('2026-12-07', '3')).toBe('2026-12-10');
    expect(startFromShift('2026-12-07', '')).toBe('2026-12-07');
    expect(startFromShift('2026-12-07', 'x')).toBeNull();
    expect(shiftTextFor('2026-12-07', '12/10')).toBe('3');
    expect(shiftTextFor('2026-12-07', '2026-12-07')).toBe('');
    expect(shiftTextFor('2026-12-07', '読めない')).toBeNull();
  });

  it('説明と曜日つきの日付', () => {
    expect(describeShift(365)).toBe('365日後');
    expect(describeShift(-7)).toBe('7日前');
    expect(describeShift(0)).toBe('そのまま');
    expect(formatDayWithWeekday('2027-01-05')).toBe('2027-01-05（火）');
  });
});

describe('期間（ガントと同じ: 暦の日数で、土日も数える。終了日 = 開始日 + 期間 - 1 = Redmine の期日）', () => {
  it('開始日と期日から期間を出す', () => {
    expect(durationOf('2026-12-07', '2026-12-11')).toBe(5);
    expect(durationOf('2026-12-07', '2026-12-07')).toBe(1);
    // 金曜に始めて翌週の月曜まで = 土日も数えて 4 日
    expect(durationOf('2026-12-11', '2026-12-14')).toBe(4);
    expect(durationOf(null, '2026-12-14')).toBeNull();
    expect(durationOf('2026-12-07', null)).toBeNull();
    expect(durationOf('2026-12-14', '2026-12-07')).toBeNull(); // 期日が開始日より前
  });

  it('開始日と期間から期日を出す（土日に掛かっても、休みを飛ばさない）', () => {
    expect(dueFromPeriod('2026-12-07', 5)).toBe('2026-12-11');
    expect(dueFromPeriod('2026-12-11', 4)).toBe('2026-12-14');
    expect(dueFromPeriod('2026-12-12', 1)).toBe('2026-12-12'); // 土曜の 1 日だけ
  });
});

describe('readPeriod（欄の文字から、書き込む開始日・期日を決める）', () => {
  const initial = { start: '2026-12-07', due: '2026-12-11' };

  it('欄を変えていなければ日付は書かない', () => {
    expect(readPeriod(initial, { startText: '2026-12-07', shiftText: '', durationText: '5' })).toEqual({
      ok: true, start: '2026-12-07', due: '2026-12-11', touched: false,
    });
  });

  it('開始日をずらすと期間は保ち、期日も同じだけ動く', () => {
    expect(readPeriod(initial, { startText: '2026-12-14', shiftText: '7', durationText: '5' })).toEqual({
      ok: true, start: '2026-12-14', due: '2026-12-18', touched: true,
    });
  });

  it('期間を変えると期日だけが動く', () => {
    expect(readPeriod(initial, { startText: '2026-12-07', shiftText: '', durationText: '１０' })).toEqual({
      ok: true, start: '2026-12-07', due: '2026-12-16', touched: true,
    });
  });

  it('期間を空にすると期日なし、開始日も空にすると開始日なし', () => {
    expect(readPeriod(initial, { startText: '2026-12-07', shiftText: '', durationText: '' })).toMatchObject({
      ok: true, start: '2026-12-07', due: null, touched: true,
    });
    expect(readPeriod(initial, { startText: '', shiftText: '', durationText: '' })).toMatchObject({
      ok: true, start: null, due: null, touched: true,
    });
  });

  it('読めない入力は理由を返す', () => {
    expect(readPeriod(initial, { startText: 'abc', shiftText: '', durationText: '5' })).toMatchObject({ ok: false, field: 'start' });
    expect(readPeriod(initial, { startText: '2026-12-07', shiftText: 'x', durationText: '5' })).toMatchObject({ ok: false, field: 'shift' });
    expect(readPeriod(initial, { startText: '2026-12-07', shiftText: '', durationText: '0' })).toMatchObject({ ok: false, field: 'duration' });
    expect(readPeriod(initial, { startText: '2026-12-07', shiftText: '', durationText: '1.5' })).toMatchObject({ ok: false, field: 'duration' });
    // 期間は開始日がないと数えられない
    expect(readPeriod(initial, { startText: '', shiftText: '', durationText: '3' })).toMatchObject({ ok: false, field: 'duration' });
  });

  it('開始日のないチケットは、欄を触らなければ Redmine の期日を変えない', () => {
    const noStart = { start: null, due: '2026-12-11' };
    expect(readPeriod(noStart, { startText: '', shiftText: '', durationText: '' })).toEqual({
      ok: true, start: null, due: '2026-12-11', touched: false,
    });
    expect(readPeriod(noStart, { startText: '2026-12-10', shiftText: '', durationText: '2' })).toMatchObject({
      ok: true, start: '2026-12-10', due: '2026-12-11', touched: true,
    });
  });
});
