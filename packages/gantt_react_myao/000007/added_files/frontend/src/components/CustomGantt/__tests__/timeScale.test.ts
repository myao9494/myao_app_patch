/**
 * 自作ガントチャートの時間目盛りのテスト
 **/
import { describe, expect, it } from 'vitest';
import { cellsInRange, defaultDisplayRange, isoWeekNumber, TimelineScale } from '../timeScale';

const start = new Date(2026, 10, 1); // 2026-11-01
const end = new Date(2027, 1, 1); // 2027-02-01

describe('TimelineScale', () => {
  it('月の段では1日30pxで、開始日が0になること', () => {
    const scale = new TimelineScale('month', start, end);

    expect(scale.pxPerDay).toBe(30);
    expect(scale.dateToX(start)).toBe(0);
    expect(scale.dateToX(new Date(2026, 10, 2))).toBe(30);
    expect(scale.dateToX(new Date(2026, 10, 2, 12))).toBe(45); // 時刻は日の割合
    expect(scale.width).toBe(92 * 30); // 11月30日 + 12月31日 + 1月31日
  });

  it('表示倍率を掛けた幅になること', () => {
    expect(new TimelineScale('day', start, end, 1.5).pxPerDay).toBe(120);
  });

  it('横位置から、その日の0時を返すこと', () => {
    const scale = new TimelineScale('month', start, end);

    expect(scale.xToDate(0)).toEqual(start);
    expect(scale.xToDate(59)).toEqual(new Date(2026, 10, 2));
  });

  it('夏時間の切り替わりがあっても、1日の幅が変わらないこと', () => {
    // 日本に夏時間はないが、どのタイムゾーンで動かしても日付の差だけで位置が決まること
    const scale = new TimelineScale('month', new Date(2026, 0, 1), new Date(2027, 0, 1));
    expect(scale.dateToX(new Date(2026, 3, 1)) - scale.dateToX(new Date(2026, 2, 1))).toBe(31 * 30);
  });

  it('月の段は「月・日・曜日」の3段で、マスの位置と名前が合っていること', () => {
    const scale = new TimelineScale('month', start, end);

    expect(scale.headerRows).toHaveLength(3);
    const [months, days, weekdays] = scale.headerRows;
    expect(months.map((cell) => cell.label)).toEqual(['November, 2026', 'December, 2026', 'January, 2027']);
    expect(months[1]).toMatchObject({ x: 30 * 30, width: 31 * 30 });
    expect(days[0]).toMatchObject({ label: '1', x: 0, width: 30 });
    expect(weekdays[0].label).toBe('Sun'); // 2026-11-01 は日曜
    expect(scale.bottomRow).toBe(weekdays);
  });

  it('四半期の段は週ごとのマスで、表示範囲の端で切ること', () => {
    const scale = new TimelineScale('quarter', start, end);
    const weeks = scale.headerRows[2];

    // 2026-11-01（日）を含む週は 10/26（月）から始まるが、表示範囲の開始で切る
    expect(weeks[0]).toMatchObject({ label: '#44', x: 0 });
    expect(weeks[0].width).toBeCloseTo(26 / 7);
    expect(weeks[1].x).toBeCloseTo(26 / 7);
    expect(weeks[1].width).toBeCloseTo(26);
  });

  it('年の段は「年・月」の2段であること', () => {
    const scale = new TimelineScale('year', start, end);

    expect(scale.headerRows.map((row) => row.map((cell) => cell.label))).toEqual([
      ['2026', '2027'],
      ['November', 'December', 'January'],
    ]);
  });

  it('日の段は日付と曜日を1マスに出すこと', () => {
    const scale = new TimelineScale('day', start, end);

    expect(scale.headerRows[1][0].label).toBe('1 Sun');
  });

  it('範囲にかかる日だけを返すこと', () => {
    const scale = new TimelineScale('month', start, end);

    expect(scale.daysInRange(45, 100)).toEqual([new Date(2026, 10, 2), new Date(2026, 10, 3), new Date(2026, 10, 4)]);
    expect(scale.daysInRange(-1000, 10)).toEqual([start]);
  });
});

describe('isoWeekNumber', () => {
  it.each([
    [new Date(2026, 0, 1), 1], // 木曜
    [new Date(2026, 11, 28), 53],
    [new Date(2027, 0, 1), 53], // 金曜は前の年の最後の週
    [new Date(2027, 0, 4), 1],
  ])('%s は第%i週', (date, week) => {
    expect(isoWeekNumber(date)).toBe(week);
  });
});

describe('cellsInRange', () => {
  it('範囲にかかるマスだけを返すこと', () => {
    const cells = [0, 1, 2, 3, 4].map((index) => ({ key: String(index), label: '', x: index * 10, width: 10 }));

    expect(cellsInRange(cells, 15, 31).map((cell) => cell.key)).toEqual(['1', '2', '3']);
    expect(cellsInRange(cells, 100, 200)).toEqual([]);
  });
});

describe('defaultDisplayRange', () => {
  it('今日の1年前から1年後までにすること', () => {
    expect(defaultDisplayRange(new Date(2026, 10, 28, 15))).toEqual({
      start: new Date(2025, 10, 28),
      end: new Date(2027, 10, 28),
    });
  });
});
