/** 定期タスクの枠（1月〜12月）: 並べ方・どの月の箱に入っているか・次の開始日と期日 */
import { describe, expect, it } from 'vitest';

import { buildBoardElements, cellRectFor, centerOf } from './boardLayout';
import {
  addMonthBlock,
  growMonthBox,
  findMonthAt,
  hasMonthBlock,
  MONTH_BLOCK_TITLE,
  monthBoxFor,
  nextRecurringStart,
  shiftDue,
} from './recurring';
import { createTaskElements, tasksOutsideBoard } from './taskSticky';
import { SAMPLE_CONFIG } from './testFixtures';
import type { SceneElement } from './types';

const TODAY = '2026-12-06';
const center = (el: SceneElement) => ({ x: el.x + el.width / 2, y: el.y + el.height / 2 });
const boxes = (elements: readonly SceneElement[]) => elements.filter((el) => el.customData?.wip?.kind === 'month' && !el.isDeleted);

describe('定期タスクの枠を描く', () => {
  // ボードを描くと、枠と一緒に定期タスクの枠も描く（パネルの「ボードを描く」）
  const board = addMonthBlock(buildBoardElements(SAMPLE_CONFIG));

  it('ボードには、Done の右に 1月〜12月の箱（3 つずつ 4 段。1 段が四半期）と見出しがある', () => {
    const done = cellRectFor(board, 'yamada', 'done')!;
    const lanesBottom = cellRectFor(board, 'sato', 'done')!;
    const months = boxes(board);
    expect(months.map((el) => el.customData!.wip.month)).toEqual([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    const jan = monthBoxFor(board, 1)!;
    const mar = monthBoxFor(board, 3)!;
    const apr = monthBoxFor(board, 4)!;
    const dec = monthBoxFor(board, 12)!;
    expect(jan.x).toBeGreaterThan(done.x + done.width);
    expect(mar.x).toBeGreaterThan(jan.x);
    expect(mar.y).toBe(jan.y);
    expect(apr.x).toBe(jan.x);
    expect(apr.y).toBeGreaterThan(jan.y);
    // 人の段と同じ高さの範囲に収める（段の高さを変えたときに一緒に動く範囲）
    expect(jan.y).toBe(done.y);
    expect(dec.y + dec.height).toBe(lanesBottom.y + lanesBottom.height);
    // 箱には付箋（幅 300）が入る
    expect(jan.width).toBeGreaterThanOrEqual(320);
    // 月の名前と見出し
    const texts = board.filter((el) => el.type === 'text' && el.customData?.wip?.kind === 'monthLabel');
    expect(texts.map((el) => el.text)).toEqual([MONTH_BLOCK_TITLE, ...Array.from({ length: 12 }, (_, i) => `${i + 1}月`)]);
  });

  it('箱は 1 つずつ鍵をかけない四角で、人がマウスで大きさを変えられる。「1月」の字は箱に入れる（箱と一緒に動く）。見出しは鍵をかける', () => {
    const jan = monthBoxFor(board, 1)!;
    const label = board.find((el) => el.id === `${jan.id}-text`)!;
    expect(boxes(board).every((el) => !el.locked)).toBe(true);
    expect(label).toMatchObject({ text: '1月', containerId: jan.id, verticalAlign: 'top', textAlign: 'left' });
    expect(jan.boundElements).toEqual([{ type: 'text', id: label.id }]);
    expect(board.find((el) => el.text === MONTH_BLOCK_TITLE)!.locked).toBe(true);
  });

  it('今のボードに後から足せる（足してあれば何もしない）。消した後でも足し直せる', () => {
    const old = buildBoardElements(SAMPLE_CONFIG);
    expect(hasMonthBlock(old)).toBe(false);
    const added = addMonthBlock(old);
    expect(hasMonthBlock(added)).toBe(true);
    expect(boxes(added).map((el) => el.id)).toEqual(boxes(board).map((el) => el.id));
    expect(addMonthBlock(added)).toBe(added);
    // 鍵をかけない箱は、付箋より後ろ（配列の先頭）。前にあると、付箋をつかんだつもりで箱が動く
    const withTask = [...old, ...createTaskElements({ x: 0, y: 0, subject: '件名', color: '#fff' })];
    const order = addMonthBlock(withTask).map((el) => el.customData?.wip?.kind);
    expect(order.lastIndexOf('month')).toBeLessThan(order.indexOf('task'));

    const deleted = added.map((el) => (el.customData?.wip?.kind === 'month' ? { ...el, isDeleted: true } : el));
    const again = addMonthBlock(deleted);
    expect(boxes(again)).toHaveLength(12);
    expect(boxes(again)[0].version).toBeGreaterThan(boxes(deleted.filter((el) => el.customData?.wip?.kind === 'month'))[0]?.version ?? 0);
  });

  it('点が入っている月の箱。箱に入ったタスクは「ボードの外」ではない', () => {
    const may = monthBoxFor(board, 5)!;
    expect(findMonthAt(board, center(may).x, center(may).y)).toBe(5);
    expect(findMonthAt(board, monthBoxFor(board, 4)!.x - 30, may.y + 10)).toBeNull(); // Done との間
    const [rect, text] = createTaskElements({
      x: may.x + 20, y: may.y + 20, subject: '固定資産税', color: '#ffd8a8',
      issue: { id: 9, subject: '固定資産税', projectId: 1, projectName: 'チーム', assigneeId: 5, assigneeName: null, statusId: 1, statusName: '新規', updatedOn: null, url: '', startDate: null, dueDate: null },
      placed: { member: 'yamada', column: 'todo' },
    });
    expect(tasksOutsideBoard([...board, rect, text])).toEqual([]);
  });
});

describe('月の箱を大きくする（growMonthBox。縮めるのは人が手で）', () => {
  const board = addMonthBlock(buildBoardElements(SAMPLE_CONFIG));
  const get = (elements: readonly SceneElement[], month: number) => monthBoxFor(elements, month)!;
  const taskIn = (month: number, id: number) => {
    const box = get(board, month);
    return createTaskElements({ x: box.x + 20, y: box.y + 50, subject: `件名${id}`, color: '#fff' });
  };

  it('右へ広げると、同じ段の右の箱を中身ごとずらす（ほかの段は動かさない）', () => {
    const feb = taskIn(2, 1);
    const grown = growMonthBox([...board, ...feb], get(board, 1).id, { width: get(board, 1).width + 100 });
    expect(get(grown, 1).width).toBe(get(board, 1).width + 100);
    expect(get(grown, 2).x).toBe(get(board, 2).x + 100);
    expect(get(grown, 3).x).toBe(get(board, 3).x + 100);
    expect(get(grown, 4).x).toBe(get(board, 4).x);
    // 2 月の箱の付箋と、その文字・「2月」の字も一緒に動く
    expect(grown.find((el) => el.id === feb[0].id)!.x).toBe(feb[0].x + 100);
    expect(grown.find((el) => el.id === feb[1].id)!.x).toBe(feb[1].x + 100);
    expect(grown.find((el) => el.id === `${get(board, 2).id}-text`)!.x).toBe(board.find((el) => el.id === `${get(board, 2).id}-text`)!.x + 100);
    expect(findMonthAt(grown, centerOf(grown.find((el) => el.id === feb[0].id)!).x, centerOf(grown.find((el) => el.id === feb[0].id)!).y)).toBe(2);
  });

  it('下へ伸ばすと、下の段の箱をすべて中身ごと下げる（段がそろったまま。重ならない）', () => {
    const jul = taskIn(7, 2);
    const grown = growMonthBox([...board, ...jul], get(board, 5).id, { height: get(board, 5).height + 200 });
    expect(get(grown, 5).height).toBe(get(board, 5).height + 200);
    for (const month of [4, 6]) expect(get(grown, month)).toMatchObject({ y: get(board, month).y, height: get(board, month).height });
    for (const month of [7, 8, 9, 10, 11, 12]) expect(get(grown, month).y).toBe(get(board, month).y + 200);
    expect(grown.find((el) => el.id === jul[0].id)!.y).toBe(jul[0].y + 200);
    expect(get(grown, 1).y).toBe(get(board, 1).y);
  });

  it('今より小さい大きさは無視する（縮めない）。変えるものがなければそのまま返す', () => {
    expect(growMonthBox(board, get(board, 1).id, { width: 10, height: 10 })).toBe(board);
  });
});

describe('箱に入れたタスクの次の開始日（今の開始日の 1 年後の、その月の 1 日）', () => {
  it('今の開始日の翌年のその月の 1 日', () => {
    expect(nextRecurringStart({ month: 3, start: '2026-03-15', fromMonthBox: false, today: TODAY })).toBe('2027-03-01');
    expect(nextRecurringStart({ month: 4, start: '2026-03-15', fromMonthBox: false, today: TODAY })).toBe('2027-04-01');
  });

  it('早めに終えて入れても、今年のその月にはしない（2 月に 3 月のタスクを終えた → 来年の 3/1）', () => {
    expect(nextRecurringStart({ month: 3, start: '2027-03-01', fromMonthBox: false, today: '2027-02-20' })).toBe('2028-03-01');
  });

  it('開始日がない・古いときは、今日より後で最初に来るその月の 1 日', () => {
    expect(nextRecurringStart({ month: 3, start: null, fromMonthBox: false, today: TODAY })).toBe('2027-03-01');
    expect(nextRecurringStart({ month: 12, start: null, fromMonthBox: false, today: TODAY })).toBe('2027-12-01');
    expect(nextRecurringStart({ month: 5, start: '2024-05-10', fromMonthBox: false, today: TODAY })).toBe('2027-05-01');
  });

  it('月の箱から別の月の箱へ移したときは、もう 1 年後にしてあるので年はそのまま（今日より後にする）', () => {
    expect(nextRecurringStart({ month: 1, start: '2027-03-01', fromMonthBox: true, today: TODAY })).toBe('2027-01-01');
    expect(nextRecurringStart({ month: 12, start: '2027-03-01', fromMonthBox: true, today: TODAY })).toBe('2027-12-01');
    expect(nextRecurringStart({ month: 11, start: '2026-12-01', fromMonthBox: true, today: TODAY })).toBe('2027-11-01');
  });
});

describe('期日は開始日と同じだけずらす（開始日から期日までの日数を保つ）', () => {
  it('開始日から期日までの日数を保つ', () => {
    expect(shiftDue({ due: '2026-03-20', start: '2026-03-01', nextStart: '2027-03-01' })).toBe('2027-03-20');
    expect(shiftDue({ due: '2026-03-20', start: '2026-03-15', nextStart: '2027-03-01' })).toBe('2027-03-06');
    expect(shiftDue({ due: '2027-01-10', start: '2026-12-20', nextStart: '2027-12-01' })).toBe('2027-12-22');
  });

  it('期日がなければなし。開始日がなければ、同じ月日で新しい開始日以降の最初の日', () => {
    expect(shiftDue({ due: null, start: '2026-03-01', nextStart: '2027-03-01' })).toBeNull();
    expect(shiftDue({ due: '2026-03-20', start: null, nextStart: '2027-03-01' })).toBe('2027-03-20');
    expect(shiftDue({ due: '2026-02-10', start: null, nextStart: '2027-03-01' })).toBe('2028-02-10');
  });

  it('期日が開始日より前になっていたら、新しい開始日にする（Redmine は受け付けないので）', () => {
    expect(shiftDue({ due: '2026-02-01', start: '2026-03-01', nextStart: '2027-03-01' })).toBe('2027-03-01');
  });
});

describe('始める時期が来た定期タスクの印', () => {
  it('箱のタスクで開始日が来たものに印を付ける（今月の箱は「今月の定期タスク」、過ぎた月は「始める時期を過ぎています」）', async () => {
    const { computeView, DEFAULT_FILTER } = await import('./viewFilter');
    const board = addMonthBlock(buildBoardElements(SAMPLE_CONFIG)) as SceneElement[];
    /** syncedMonth: 同期でどの月の箱に入れたか（null はまだ同期していない） */
    const inBox = (id: number, month: number, startDate: string | null, syncedMonth: number | null = month) => {
      const box = monthBoxFor(board, month)!;
      return createTaskElements({
        x: box.x + 20, y: box.y + 40, subject: `件名${id}`, color: '#fff',
        issue: { id, subject: `件名${id}`, projectId: 1, projectName: 'チーム', assigneeId: 6, assigneeName: null, statusId: 1, statusName: '新規', updatedOn: null, url: '', startDate, dueDate: null },
        placed: syncedMonth === null ? { member: 'sato', column: 'done' } : { member: null, column: 'month', month: syncedMonth },
      });
    };
    const result = computeView(
      [
        ...board,
        ...inBox(1, 12, '2026-12-01'), // 今月始まる
        ...inBox(2, 12, '2027-12-01'), // 今年の分は終えて、来年の分として入れ直した
        ...inBox(3, 11, '2026-11-01'), // 先月始めるはずだった
        ...inBox(4, 1, '2027-01-01'), // まだ先
        ...inBox(5, 2, null), // 開始日がない（同期で決まる）
        ...inBox(6, 10, '2026-10-01', null), // Done から入れたばかりで、まだ同期していない（同期で来年の 10/1 になる）
        ...inBox(7, 9, '2026-08-01', 8), // 8 月の箱から 9 月の箱へ移したばかり（まだ同期していない）
      ],
      SAMPLE_CONFIG, DEFAULT_FILTER, TODAY, Date.parse('2026-12-06T09:00:00Z'),
    );
    expect(result.marks.map((mark) => `${mark.rectId}:${mark.kind}:${mark.label}`)).toEqual([
      'wip-redmine-1:thisMonth:今月の定期タスク',
      'wip-redmine-3:thisMonth:11月の定期タスク（始める時期を過ぎています）',
    ]);
  });
});
