/**
 * @vitest-environment jsdom
 * 自作ガントチャートの表示のテスト
 **/
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_TASK_FILTER } from '../../../constants/gantt';
import { resetOwners, setOwners } from '../../../utils/ownerStore';
import type { Occurrence, Task } from '../../../types/gantt';
import { CustomGantt, type CustomGanttProps } from '../CustomGantt';
import type { CustomGanttActions } from '../ganttCommands';
import { clearOpenState, commonGanttProps, fixToday, TEST_OPEN_STATE_KEY } from './customGanttTestProps';

const TODAY = new Date(2026, 10, 28);

function makeTask(id: number, overrides: Partial<Task> = {}): Task {
  return {
    id,
    text: `T${id}`,
    start_date: '2026-11-24 00:00:00',
    end_date: '2026-11-26 00:00:00',
    duration: 2,
    progress: 0,
    parent: 0,
    kind_task: 1,
    owner_id: 0,
    sortorder: id,
    ...overrides,
  };
}

const tasks: Task[] = [
  makeTask(1, { text: '設計', kind_task: 2, sortorder: 0 }),
  makeTask(2, { text: '共通部品', kind_task: 2, sortorder: 1 }),
  makeTask(3, { text: '図面A', kind_task: 4, parent: 1, sortorder: 0 }),
  makeTask(4, { text: '作成', parent: 3, sortorder: 0, progress: 1, start_date: '2026-11-24 00:00:00', end_date: '2026-11-26 00:00:00' }),
  makeTask(5, { text: 'サイン', parent: 3, sortorder: 1, owner_id: 20, start_date: '2026-11-26 00:00:00', end_date: '2026-11-30 00:00:00' }),
  makeTask(6, { text: '関連部署', parent: 3, sortorder: 2, owner_id: 30, start_date: '2026-11-27 00:00:00', end_date: '2026-12-01 00:00:00' }),
  makeTask(7, { text: 'ボルト', parent: 1, sortorder: 1 }),
];

const occurrences: Occurrence[] = [
  { id: 1, parent_id: 1, child_id: 7, sortorder: 1, find_no: '10', note: null, is_primary: true },
  { id: 2, parent_id: 2, child_id: 7, sortorder: 0, find_no: '20', note: '共通部品側のメモ', is_primary: false },
];

/** 保存の関数（表示のテストなので、呼ばれても何もしない） */
const noopActions = new Proxy({} as Record<string | symbol, unknown>, {
  get: (target, key) => (target[key] ??= vi.fn().mockResolvedValue(undefined)),
}) as unknown as CustomGanttActions;

function renderGantt(overrides: Partial<CustomGanttProps> = {}) {
  const props: CustomGanttProps = {
    tasks,
    occurrences,
    timeScale: 'month',
    displaySize: 100,
    filter: { ...DEFAULT_TASK_FILTER, periodMode: 'all', showCompleted: true },
    synonyms: [],
    holidays: [],
    businessTrips: [],
    gridCollapsed: false,
    gridWidth: 380,
    isPrintMode: false,
    expandAllTrigger: 0,
    collapseAllTrigger: 0,
    ...commonGanttProps(),
    actions: noopActions,
    ...overrides,
  };
  return { props, ...render(<CustomGantt {...props} />) };
}

function gridRow(key: string): HTMLElement {
  return document.querySelector(`.cg-grid [data-row-key="${key}"]`) as HTMLElement;
}

function gridRowKeys(): string[] {
  return [...document.querySelectorAll('.cg-grid .cg-row')].map((row) => row.getAttribute('data-row-key') ?? '');
}

beforeEach(() => {
  fixToday(TODAY);
  clearOpenState();
  setOwners([
    { id: 0, label: '自分', color: null, sortorder: 0 },
    { id: 20, label: 'サイン取', color: '#F0E68CCC', sortorder: 1 },
    { id: 30, label: '他', color: null, sortorder: 2 },
  ]);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  resetOwners();
});

describe('CustomGantt', () => {
  it('複数の親を持つタスクを、それぞれの親の下に出し、No. 列にタスクIDを出すこと', () => {
    renderGantt();

    expect(gridRowKeys()).toEqual(['1', '1/3', '1/7', '2', '2/7']);
    const number = (key: string) => (gridRow(key).querySelector('.cg-col-number') as HTMLElement).textContent;
    // どの親の下でも同じタスクなので、同じID
    expect(number('1/7')).toBe('7');
    expect(number('2/7')).toBe('7');
    expect(screen.getAllByText('⧉2')).toHaveLength(2);
    expect(gridRow('2/7').title).toContain('共通部品側のメモ');
  });

  it('タスク名が列の幅で切れているときだけ、マウスを載せると名前の全体をツールチップに出すこと', () => {
    renderGantt();
    const row = gridRow('2/7');
    const text = row.querySelector('.cg-text') as HTMLElement;
    // jsdom には幅がないので、収まっているか切れているかを幅で決める
    Object.defineProperty(text, 'clientWidth', { configurable: true, value: 100 });
    Object.defineProperty(text, 'scrollWidth', { configurable: true, value: 100 });
    fireEvent.mouseEnter(row);
    expect(row.title).not.toContain('ボルト');
    expect(row.title).toContain('共通部品側のメモ');

    Object.defineProperty(text, 'scrollWidth', { configurable: true, value: 180 });
    fireEvent.mouseEnter(row);
    expect(row.title.split('\n')[0]).toBe('ボルト');
    expect(row.title).toContain('共通部品側のメモ');

    // メモも場所の数もない行で、名前が収まっていればツールチップを出さない
    const single = gridRow('1');
    fireEvent.mouseEnter(single);
    expect(single.hasAttribute('title')).toBe(false);
  });

  it('⧉ をクリックすると置いてある場所の一覧を出し、選ぶとその行へ移って選ぶこと', () => {
    // 設計（1）を閉じておき、共通部品（2）の下の行から、設計の下の場所へ移る
    window.localStorage.setItem('test_collapsed', JSON.stringify({ defaultExpanded: null, overrides: [['1', false]] }));
    renderGantt({ openStateStorageKey: 'test_collapsed' });
    expect(gridRowKeys()).toEqual(['1', '2', '2/7']);

    fireEvent.click(gridRow('2/7').querySelector('.cg-multi') as HTMLElement);
    const menu = document.querySelector('.gantt-context-menu') as HTMLElement;
    expect(menu.textContent).toContain('[1] 設計');
    expect(menu.textContent).toContain('[2] 共通部品（この行）');

    fireEvent.click(screen.getByText('[1] 設計'));
    expect(gridRowKeys()).toEqual(['1', '1/3', '1/7', '2', '2/7']);
    expect(gridRow('1/7').className).toContain('selected');
  });

  it('工程行は1行にまとめ、オーナー列に今の担当を出すこと', () => {
    renderGantt();

    expect(gridRow('1/3').textContent).toContain('サイン取');
    const steps = [...document.querySelectorAll('.cg-timeline [data-row-key="1/3"] .cg-step')] as HTMLElement[];
    expect(steps.map((step) => step.textContent)).toEqual(['作成', 'サイン', '関連部署']);
    expect(steps[0].classList.contains('done')).toBe(true);
    expect(steps[1].classList.contains('current')).toBe(true);
    // 工程の色はオーナーの色。重なる工程は2段目に置き、行の高さを2段分にする
    expect(steps[1].style.background).not.toBe('');
    expect(Number.parseInt(steps[2].style.top, 10)).toBeGreaterThan(Number.parseInt(steps[1].style.top, 10));
    expect(gridRow('1/3').style.height).toBe('54px');
  });

  it('行を選ぶと、ほかの場所にある同じタスクも強調すること', () => {
    renderGantt();

    fireEvent.click(gridRow('1/7'));

    expect(gridRow('1/7').classList.contains('selected')).toBe(true);
    expect(gridRow('2/7').classList.contains('same-task')).toBe(true);
    expect(gridRow('1').classList.contains('same-task')).toBe(false);
  });

  it('展開の印で、その場所だけを折りたたむこと', () => {
    renderGantt();

    fireEvent.click(gridRow('1').querySelector('.cg-toggle') as HTMLElement);

    expect(gridRowKeys()).toEqual(['1', '2', '2/7']);
  });

  it('開け閉めを覚えて、次に開いたときも同じ開き方で出すこと（壊れた値は無視する）', () => {
    renderGantt();
    fireEvent.click(gridRow('1').querySelector('.cg-toggle') as HTMLElement);
    expect(gridRowKeys()).toEqual(['1', '2', '2/7']);
    cleanup();

    renderGantt();
    expect(gridRowKeys()).toEqual(['1', '2', '2/7']);
    cleanup();

    // 全折りたたみも覚える
    const second = renderGantt();
    second.rerender(<CustomGantt {...second.props} collapseAllTrigger={1} />);
    cleanup();
    renderGantt();
    expect(gridRowKeys()).toEqual(['1', '2']);
    cleanup();

    window.localStorage.setItem(TEST_OPEN_STATE_KEY, '{broken');
    renderGantt();
    expect(gridRowKeys()).toEqual(['1', '1/3', '1/7', '2', '2/7']);
  });

  it('全折りたたみ・全展開のボタンに従うこと', () => {
    const { props, rerender } = renderGantt();

    rerender(<CustomGantt {...props} collapseAllTrigger={1} />);
    expect(gridRowKeys()).toEqual(['1', '2']);

    rerender(<CustomGantt {...props} collapseAllTrigger={1} expandAllTrigger={1} />);
    expect(gridRowKeys()).toEqual(['1', '1/3', '1/7', '2', '2/7']);
  });

  it('オーナーで絞り込むと、工程行は今の担当で判定すること', () => {
    renderGantt({ filter: { ...DEFAULT_TASK_FILTER, periodMode: 'all', showCompleted: true, owner: '自分' } });

    expect(gridRowKeys()).toEqual(['1', '1/7', '2', '2/7']); // 図面A はサイン取に回っている
  });

  it('タスクのバーには、右側にIDと名前と、その場所の親を出すこと', () => {
    renderGantt();

    const labels = [...document.querySelectorAll('.cg-side-label')].map((label) => label.textContent);
    expect(labels).toContain('[7] ボルト > [1] 設計');
    expect(labels).toContain('[7] ボルト > [2] 共通部品');
  });

  it('土日を塗り、今日の線を引くこと', () => {
    renderGantt();

    expect(document.querySelectorAll('.cg-day.weekend').length).toBeGreaterThan(0);
    expect(document.querySelector('.cg-today')).not.toBeNull();
  });

  it('出張日は土日より優先して塗ること', () => {
    renderGantt({ businessTrips: [{ date: '2026-11-28', type: 'normal_trip' }] }); // 土曜

    expect(document.querySelectorAll('.cg-day.business-trip-normal')).toHaveLength(1);
  });

  it('タスクリストを閉じたときと印刷モードでは、タスクリストを出さないこと', () => {
    renderGantt({ gridCollapsed: true });
    expect(document.querySelector('.cg-grid')).toBeNull();
    cleanup();

    renderGantt({ isPrintMode: true });
    expect(document.querySelector('.cg-grid')).toBeNull();
    expect([...document.querySelectorAll('.cg-side-label')].map((label) => label.textContent)).toContain('ボルト');
  });
});

describe('タスクリストの行のクリックと列の幅', () => {
  const PX = 30; // 月の段の1日の幅

  it('タスクリストの文字の大きさは、設定の値に表示サイズを掛けたものにし、チャートの中の文字は変えないこと', () => {
    renderGantt({ listFontSize: 10, displaySize: 150 });
    const root = document.querySelector('.custom-gantt') as HTMLElement;

    expect(root.style.getPropertyValue('--cg-grid-font-size')).toBe('15px');
    expect(root.style.getPropertyValue('--cg-font-size')).toBe('18px');
    expect(root.style.getPropertyValue('--cg-bar-font-size')).toBe('15px');
  });

  it('タスクリストの文字の大きさを渡さなければ、これまでどおり 12px にすること', () => {
    renderGantt();

    expect((document.querySelector('.custom-gantt') as HTMLElement).style.getPropertyValue('--cg-grid-font-size')).toBe('12px');
  });

  it('行をクリックしたら、バーの始まりが見えるようにタイムラインを横へスクロールすること（見えていれば動かさない）', () => {
    renderGantt({
      tasks: tasks.map((task) =>
        task.id === 7 ? { ...task, start_date: '2026-12-24 00:00:00', end_date: '2026-12-25 00:00:00' } : task),
    });
    const scroller = document.querySelector('.cg-scroll') as HTMLElement;
    // タスクリスト 380px ＋ タイムライン 600px が見えている
    Object.defineProperty(scroller, 'clientWidth', { value: 380 + 600, configurable: true });
    const before = scroller.scrollLeft; // 今日（11/28）の7日前（11/21）が左端

    // 図面A（最初の工程は 11/24）は見えているので動かさない
    fireEvent.click(gridRow('1/3'));
    expect(scroller.scrollLeft).toBe(before);

    // ボルト（12/24）は見えていないので、その2日前を左端にする（11/21 から 33日 - 2日）
    fireEvent.click(gridRow('1/7'));
    expect(scroller.scrollLeft).toBe(before + 31 * PX);
  });

  it('工程のある行をクリックしたら、終わった工程は無視して、まだ終わっていない工程の一番早い開始日へスクロールすること', () => {
    renderGantt({
      tasks: tasks.map((task) =>
        task.id === 4 ? { ...task, progress: 1, start_date: '2026-10-01 00:00:00', end_date: '2026-10-02 00:00:00' }
          : task.id === 5 ? { ...task, start_date: '2026-12-22 00:00:00', end_date: '2026-12-24 00:00:00' }
            : task.id === 6 ? { ...task, start_date: '2026-12-20 00:00:00', end_date: '2026-12-23 00:00:00' }
              : task),
    });
    const scroller = document.querySelector('.cg-scroll') as HTMLElement;
    Object.defineProperty(scroller, 'clientWidth', { value: 380 + 600, configurable: true });
    const before = scroller.scrollLeft; // 11/21 が左端

    // 終わった「作成」（10/1）ではなく、まだの「関連部署」（12/20）の2日前を左端にする（11/21 から 29日 - 2日）
    fireEvent.click(gridRow('1/3'));
    expect(scroller.scrollLeft).toBe(before + 27 * PX);
  });

  it('工程がすべて終わっていたら、今までどおり最初の工程へスクロールすること', () => {
    renderGantt({
      tasks: tasks.map((task) =>
        task.id === 4 ? { ...task, progress: 1, start_date: '2026-12-24 00:00:00', end_date: '2026-12-25 00:00:00' }
          : task.id === 5 || task.id === 6 ? { ...task, progress: 1, start_date: '2026-12-28 00:00:00', end_date: '2026-12-30 00:00:00' }
            : task),
    });
    const scroller = document.querySelector('.cg-scroll') as HTMLElement;
    Object.defineProperty(scroller, 'clientWidth', { value: 380 + 600, configurable: true });
    const before = scroller.scrollLeft;

    fireEvent.click(gridRow('1/3'));
    expect(scroller.scrollLeft).toBe(before + 31 * PX); // 12/24 の2日前
  });

  it('見出しの右端をドラッグすると、列の幅とタスクリストの幅を変え、並べ替えはしないこと', () => {
    localStorage.removeItem('gantt_columnWidths');
    const onGridWidthChange = vi.fn();
    renderGantt({ onGridWidthChange });
    const resizer = (label: string) => screen.getByRole('separator', { name: `${label} の幅` });
    const drag = (element: HTMLElement, dx: number) => {
      fireEvent.pointerDown(element, { clientX: 100, button: 0 });
      act(() => {
        window.dispatchEvent(new PointerEvent('pointermove', { clientX: 100 + dx }));
        window.dispatchEvent(new PointerEvent('pointerup', { clientX: 100 + dx }));
      });
    };

    // No. を 30px 広げる → No. 列は 74px、全体も 30px 広げる（Task name の幅は保つ）
    drag(resizer('No.'), 30);
    expect((gridRow('1/7').querySelector('.cg-col-number') as HTMLElement).style.width).toBe('74px');
    expect(onGridWidthChange).toHaveBeenLastCalledWith(410);
    expect(JSON.parse(localStorage.getItem('gantt_columnWidths') ?? '{}')).toEqual({ number: 74, owner: 60 });

    // Task name を 50px 狭める → 全体の幅だけ変える
    drag(resizer('Task name'), -50);
    expect(onGridWidthChange).toHaveBeenLastCalledWith(330);

    // ドラッグのあとの見出しのクリックでは並べ替えない
    fireEvent.click(resizer('No.'));
    expect(screen.getByText('No.').closest('[role="columnheader"]')?.getAttribute('aria-sort')).toBe('none');
    localStorage.removeItem('gantt_columnWidths');
  });
});
