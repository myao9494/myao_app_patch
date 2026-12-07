/** 付箋の「期日: 12/10(木)」の読み書き */
import { describe, expect, it } from 'vitest';

import { formatDue, localDateString, parseDue } from './dueDate';

const TODAY = '2026-12-06';

describe('parseDue: 書いた期日を YYYY-MM-DD にする', () => {
  it('月/日 は今日にいちばん近い年（12 月に書いた 1/5 は来年）', () => {
    expect(parseDue('12/10', TODAY)).toEqual({ ok: true, date: '2026-12-10' });
    expect(parseDue('1/5', TODAY)).toEqual({ ok: true, date: '2027-01-05' });
    expect(parseDue('11/30', TODAY)).toEqual({ ok: true, date: '2026-11-30' });
  });

  it('年付き・曜日付き・「月日」・全角の数字も読む', () => {
    expect(parseDue('2027/1/5', TODAY)).toEqual({ ok: true, date: '2027-01-05' });
    expect(parseDue('2027-01-05', TODAY)).toEqual({ ok: true, date: '2027-01-05' });
    expect(parseDue('12/10(木)', TODAY)).toEqual({ ok: true, date: '2026-12-10' });
    expect(parseDue('12/10（木）', TODAY)).toEqual({ ok: true, date: '2026-12-10' });
    expect(parseDue('12月10日', TODAY)).toEqual({ ok: true, date: '2026-12-10' });
    expect(parseDue('１２/１０', TODAY)).toEqual({ ok: true, date: '2026-12-10' });
  });

  it('空なら期日なし。読めない・ありえない日付は読めない', () => {
    expect(parseDue('', TODAY)).toEqual({ ok: true, date: null });
    expect(parseDue('  ', TODAY)).toEqual({ ok: true, date: null });
    expect(parseDue('あさって', TODAY)).toEqual({ ok: false });
    expect(parseDue('2/30', TODAY)).toEqual({ ok: false });
    expect(parseDue('13/1', TODAY)).toEqual({ ok: false });
  });

  it('前回そろえた期日と月日が同じなら、その年のまま（半年たって年の推測が変わっても書き戻さない）', () => {
    expect(parseDue('1/5(火)', '2027-08-01', '2027-01-05')).toEqual({ ok: true, date: '2027-01-05' });
    expect(parseDue('1/5(火)', '2027-08-01')).toEqual({ ok: true, date: '2028-01-05' });
  });
});

describe('formatDue: 付箋に書く形', () => {
  it('月/日 と曜日。月/日 で読み直して同じ日になるときだけ年を省く', () => {
    expect(formatDue('2026-12-10', TODAY)).toBe('12/10(木)');
    expect(formatDue('2027-01-05', TODAY)).toBe('1/5(火)');
    expect(formatDue('2027-07-01', TODAY)).toBe('2027/7/1(木)');
    expect(formatDue('2026-01-05', TODAY)).toBe('2026/1/5(月)');
  });

  it('書いた形を読み直すと元の日付に戻る', () => {
    for (const date of ['2026-12-10', '2027-01-05', '2027-07-01', '2026-01-05', '2026-06-07']) {
      expect(parseDue(formatDue(date, TODAY), TODAY)).toEqual({ ok: true, date });
    }
  });
});

describe('localDateString', () => {
  it('この PC の日付で YYYY-MM-DD', () => {
    expect(localDateString(new Date(2026, 11, 6, 23, 59).getTime())).toBe('2026-12-06');
  });
});
