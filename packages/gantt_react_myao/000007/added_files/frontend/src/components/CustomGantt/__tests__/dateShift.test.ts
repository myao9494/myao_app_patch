/**
 * ドラッグで使う日付計算のテスト
 **/
import { describe, expect, it } from 'vitest';
import { draggedPeriod, draggedStepPeriod, shiftDateTime } from '../dateShift';

const period = { start_date: '2026-11-24 00:00:00', end_date: '2026-11-27 00:00:00' };

describe('shiftDateTime', () => {
  it('暦の日数でずらし、時刻はそのまま保つこと', () => {
    expect(shiftDateTime('2026-11-30 07:55:54', 2)).toBe('2026-12-02 07:55:54');
    expect(shiftDateTime('2026-01-01 00:00:00', -1)).toBe('2025-12-31 00:00:00');
  });
});

describe('draggedPeriod', () => {
  it('move は両端をずらすこと', () => {
    expect(draggedPeriod(period, 'move', 3)).toEqual({ start_date: '2026-11-27 00:00:00', end_date: '2026-11-30 00:00:00' });
  });

  it('start と end は片方の端だけをずらすこと', () => {
    expect(draggedPeriod(period, 'start', -2)).toEqual({ start_date: '2026-11-22 00:00:00', end_date: period.end_date });
    expect(draggedPeriod(period, 'end', 1)).toEqual({ start_date: period.start_date, end_date: '2026-11-28 00:00:00' });
  });

  it('端をずらしても、期間は最低1日残すこと', () => {
    expect(draggedPeriod(period, 'start', 10)).toEqual({ start_date: '2026-11-26 00:00:00', end_date: period.end_date });
    expect(draggedPeriod(period, 'end', -10)).toEqual({ start_date: period.start_date, end_date: '2026-11-25 00:00:00' });
  });
});

describe('draggedStepPeriod（工程の移動は稼働日数を保つ）', () => {
  // 2026-11-26 は木曜。木・金の2稼働日の工程
  const step = { start_date: '2026-11-26 00:00:00', end_date: '2026-11-28 00:00:00' };
  const none = new Set<string>();

  it('土日をまたいで動かしても、稼働日数を保つこと', () => {
    // 金曜へ: 金・月の2稼働日
    expect(draggedStepPeriod(step, 'move', 1, none)).toEqual({
      start_date: '2026-11-27 00:00:00', end_date: '2026-12-01 00:00:00',
    });
  });

  it('休みの日にも置けること（稼働日数を数えるときだけ休みを省く）', () => {
    // 土曜へ → 土曜から始め、稼働日の月・火の2日を数えて水曜の0時まで
    expect(draggedStepPeriod(step, 'move', 2, none)).toEqual({
      start_date: '2026-11-28 00:00:00', end_date: '2026-12-02 00:00:00',
    });
    // 月曜の1日の工程を日曜へ → 日曜から始め、稼働日の月曜の1日まで
    const monday = { start_date: '2026-11-30 00:00:00', end_date: '2026-12-01 00:00:00' };
    expect(draggedStepPeriod(monday, 'move', -1, none)).toEqual({
      start_date: '2026-11-29 00:00:00', end_date: '2026-12-01 00:00:00',
    });
  });

  it('休みの日だけの工程（稼働日が 0）は、暦の日数のまま動かすこと', () => {
    const weekend = { start_date: '2026-11-28 00:00:00', end_date: '2026-11-30 00:00:00' };
    expect(draggedStepPeriod(weekend, 'move', 1, none)).toEqual(draggedPeriod(weekend, 'move', 1));
  });

  it('休日も休みとして数えること', () => {
    // 金曜へ。月曜（11/30）が休日なので、金・火の2稼働日
    expect(draggedStepPeriod(step, 'move', 1, new Set(['2026-11-30']))).toEqual({
      start_date: '2026-11-27 00:00:00', end_date: '2026-12-02 00:00:00',
    });
  });

  it('端のドラッグは、暦の日数で変えること（draggedPeriod と同じ）', () => {
    expect(draggedStepPeriod(step, 'end', 1, none)).toEqual(draggedPeriod(step, 'end', 1));
    expect(draggedStepPeriod(step, 'start', -1, none)).toEqual(draggedPeriod(step, 'start', -1));
  });
});
