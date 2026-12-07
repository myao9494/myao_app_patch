/**
 * @vitest-environment jsdom
 * 検索パネル（F キー）のテスト: 開く・探す・行へ移る、結果のドラッグでのコピー / リレーションの配置
 */
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_TASK_FILTER } from '../../../constants/gantt';
import { resetOwners, setOwners } from '../../../utils/ownerStore';
import type { Occurrence, Task } from '../../../types/gantt';
import { CustomGantt, type CustomGanttProps } from '../CustomGantt';
import type { CustomGanttActions } from '../ganttCommands';
import { clearOpenState, commonGanttProps, fixToday } from './customGanttTestProps';

const TODAY = new Date(2026, 10, 28);
const ROW_HEIGHT = 27;

function makeTask(id: number, overrides: Partial<Task> = {}): Task {
  return {
    id, text: `T${id}`, start_date: '2026-11-24 00:00:00', end_date: '2026-11-26 00:00:00', duration: 2,
    progress: 0, parent: 0, kind_task: 1, owner_id: 0, sortorder: id, ...overrides,
  };
}

// 行: 1 / 1/3（工程行）/ 1/7 / 2 / 2/7
const tasks: Task[] = [
  makeTask(1, { text: '設計', kind_task: 2, sortorder: 0 }),
  makeTask(2, { text: '共通部品', kind_task: 2, sortorder: 1 }),
  makeTask(3, { text: '図面A', kind_task: 4, parent: 1, sortorder: 0 }),
  makeTask(4, { text: '作成', parent: 3, sortorder: 0 }),
  makeTask(7, { text: 'ボルト', parent: 1, sortorder: 1 }),
];
const occurrences: Occurrence[] = [
  { id: 1, parent_id: 1, child_id: 7, sortorder: 1, find_no: null, note: null, is_primary: true },
  { id: 2, parent_id: 2, child_id: 7, sortorder: 0, find_no: null, note: null, is_primary: false },
];

let actions: { [K in keyof CustomGanttActions]: ReturnType<typeof vi.fn> };

function renderGantt(overrides: Partial<CustomGanttProps> = {}) {
  return render(
    <CustomGantt
      tasks={tasks}
      occurrences={occurrences}
      timeScale="month"
      displaySize={100}
      filter={{ ...DEFAULT_TASK_FILTER, periodMode: 'all', showCompleted: true }}
      synonyms={[]}
      holidays={[]}
      businessTrips={[]}
      gridCollapsed={false}
      gridWidth={380}
      isPrintMode={false}
      expandAllTrigger={0}
      collapseAllTrigger={0}
      {...commonGanttProps()}
      actions={actions as unknown as CustomGanttActions}
      {...overrides}
    />,
  );
}

const gridRow = (key: string) => document.querySelector(`.cg-grid [data-row-key="${key}"]`) as HTMLElement;
const selectedKeys = () =>
  [...document.querySelectorAll('.cg-grid .cg-row.selected')].map((row) => row.getAttribute('data-row-key'));
const key = (keyName: string, init: KeyboardEventInit = {}) =>
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: keyName, bubbles: true, ...init }));
  });

beforeEach(() => {
  fixToday(TODAY);
  clearOpenState();
  actions = {
    updateTask: vi.fn().mockResolvedValue(true),
    createTask: vi.fn().mockResolvedValue(makeTask(50, { text: '新規タスク', parent: 1 })),
    deleteTask: vi.fn().mockResolvedValue(true),
    trashTask: vi.fn().mockResolvedValue(900),
    restoreTrash: vi.fn().mockResolvedValue(true),
    cloneTask: vi.fn().mockResolvedValue(makeTask(60)),
    scheduleProcessStep: vi.fn(),
    shiftProcessRow: vi.fn(),
    insertProcessStep: vi.fn(),
    reorderProcessSteps: vi.fn(),
    deleteProcessStep: vi.fn(),
    trashProcessStep: vi.fn(),
    addParent: vi.fn(),
    updateOccurrence: vi.fn().mockResolvedValue(true),
    removeOccurrence: vi.fn().mockResolvedValue(true),
    movePlaces: vi.fn().mockResolvedValue(true),
    placeTasks: vi.fn().mockResolvedValue([]),
    instantiateTemplate: vi.fn(),
    createLink: vi.fn(),
    updateLink: vi.fn().mockResolvedValue(true),
    deleteLink: vi.fn(),
  };
  setOwners([{ id: 0, label: '自分', color: null, sortorder: 0 }]);
  sessionStorage.clear();
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  resetOwners();
  vi.restoreAllMocks();
});


const PX_PER_DAY = 30;
/** 表示範囲は今日の1年前（2025-11-28）から。この横位置が 2026-11-28 の真ん中 */
const X_TODAY = 365 * PX_PER_DAY + 15;
const timelineRow = (key: string) => document.querySelector(`.cg-timeline [data-row-key="${key}"]`) as HTMLElement;
const searchInput = () => screen.getByLabelText('検索する語') as HTMLInputElement;
const hit = (taskId: number) => document.querySelector(`[data-search-task-id="${taskId}"]`) as HTMLElement;

function openPanelAndSearch(query: string) {
  key('f');
  fireEvent.change(searchInput(), { target: { value: query } });
}

/** 結果の項目を押して、(x, y) まで動かして離す。落とす先の要素は elementFromPoint で決まる */
async function dragHit(taskId: number, over: HTMLElement, x: number, y: number) {
  document.elementFromPoint = vi.fn().mockReturnValue(over);
  fireEvent.pointerDown(hit(taskId), { clientX: 2000, clientY: 0, button: 0 });
  act(() => {
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: x, clientY: y }));
  });
  await act(async () => {
    window.dispatchEvent(new PointerEvent('pointerup', { clientX: x, clientY: y }));
  });
}

describe('検索パネル', () => {
  it('F で右側に開いて入力欄にカーソルを入れ、Esc で閉じること', () => {
    renderGantt();
    expect(screen.queryByLabelText('検索する語')).toBeNull();

    key('f');
    expect(document.activeElement).toBe(searchInput());
    // 入力欄の中の F は、ふつうの文字
    fireEvent.keyDown(searchInput(), { key: 'f' });
    expect(document.activeElement).toBe(searchInput());

    fireEvent.keyDown(searchInput(), { key: 'Escape' });
    expect(screen.queryByLabelText('検索する語')).toBeNull();
  });

  it('絞り込みに関係なくすべてのタスクから探し、主の親ごとにまとめること', () => {
    renderGantt({ filter: { ...DEFAULT_TASK_FILTER, periodMode: 'all', showCompleted: true, searchText: '設計' } });
    openPanelAndSearch('部品');

    expect(screen.getByText('1 件（1 か所の親）')).toBeTruthy();
    expect(screen.getByText('（最上位）')).toBeTruthy();
    expect(hit(2).textContent).toContain('共通部品');
  });

  it('結果をクリックすると、その主の場所の行を選ぶこと', () => {
    renderGantt();
    openPanelAndSearch('ボルト');

    expect(screen.getByText('[1] 設計')).toBeTruthy();
    fireEvent.click(hit(7));
    expect(selectedKeys()).toEqual(['1/7']);
  });

  it('結果をダブルクリックすると、そのタスクの編集画面を開くこと', () => {
    renderGantt();
    openPanelAndSearch('ボルト');

    fireEvent.doubleClick(hit(7));

    expect(screen.getByRole('dialog', { name: '[7] の編集' })).toBeTruthy();
    expect(document.querySelector('.cg-hierarchy')?.textContent).toBe('[1]設計 > [7]ボルト');
  });

  it('リレーションで行の真ん中に落とすと、その行の子にすること', async () => {
    renderGantt();
    openPanelAndSearch('図面');
    fireEvent.click(screen.getByRole('radio', { name: 'リレーション' }));

    await dragHit(3, gridRow('2'), 100, 3 * ROW_HEIGHT + 13);

    expect(actions.placeTasks).toHaveBeenCalledWith('relation', [3], 2, null, 0);
  });

  it('リレーションで、すでにその親の下にある所には置かず、理由を知らせること', async () => {
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
    renderGantt();
    openPanelAndSearch('ボルト');
    fireEvent.click(screen.getByRole('radio', { name: 'リレーション' }));

    await dragHit(7, gridRow('2'), 100, 3 * ROW_HEIGHT + 13);

    expect(actions.placeTasks).not.toHaveBeenCalled();
    expect(alert).toHaveBeenCalledWith('「ボルト」は、すでにこの親の下にあります');
  });

  it('コピーでタイムラインに落とすと、落とした日を開始日にするよう日数を渡すこと（行の前に置く）', async () => {
    renderGantt();
    openPanelAndSearch('作成');
    fireEvent.click(screen.getByRole('radio', { name: 'コピー' }));

    // 作成は 2026-11-24 開始。2026-11-28 の、共通部品の行の上の方に落とす
    await dragHit(4, timelineRow('2'), X_TODAY, 3 * ROW_HEIGHT + 2);

    expect(actions.placeTasks).toHaveBeenCalledWith('copy', [4], 0, 2, 4);
  });

  it('選んだ結果をまとめて運び、行のない所に落とすと最上位の末尾に置くこと', async () => {
    renderGantt();
    key('f');
    fireEvent.click(screen.getByRole('radio', { name: 'コピー' }));
    fireEvent.change(searchInput(), { target: { value: '図面|ボルト' } });
    fireEvent.click(screen.getByTitle('正規表現を使う'));
    fireEvent.click(hit(3));
    fireEvent.click(hit(7), { shiftKey: true });

    await dragHit(3, document.querySelector('.cg-grid') as HTMLElement, 100, 20 * ROW_HEIGHT);

    expect(actions.placeTasks).toHaveBeenCalledWith('copy', [3, 7], 0, null, 0);
  });
});
