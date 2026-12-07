/**
 * @vitest-environment jsdom
 * ガントチャートのテスト: 行のドラッグ（並べ替え・親の付け替え）・複数選択・キーボード・元に戻す
 **/
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_TASK_FILTER } from '../../../constants/gantt';
import { resetOwners, setOwners } from '../../../utils/ownerStore';
import type { Occurrence, Task } from '../../../types/gantt';
import { CustomGantt, type CustomGanttProps } from '../CustomGantt';
import type { CustomGanttActions } from '../ganttCommands';
import { placeMovesFor, resolveDrop } from '../useRowDrag';
import { buildOccurrenceTree, buildRows } from '../rowModel';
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

/** 行を押して、縦に y まで動かして離す（タスクリストの上端は 0） */
async function dragRow(rowKey: string, fromY: number, toY: number) {
  fireEvent.pointerDown(gridRow(rowKey), { clientY: fromY, button: 0 });
  act(() => {
    window.dispatchEvent(new PointerEvent('pointermove', { clientY: toY }));
  });
  await act(async () => {
    window.dispatchEvent(new PointerEvent('pointerup', { clientY: toY }));
  });
}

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

describe('落とす位置の決め方', () => {
  const tree = buildOccurrenceTree(tasks, occurrences);
  const rows = buildRows(tree, { visibleTaskIds: null, expandedOverrides: new Map(), defaultExpanded: null, processRowStates: new Map() });
  const row = (rowKey: string) => rows.find((candidate) => candidate.key === rowKey)!;

  it('前・中・後ろから、移す先の親と「この子の前」を決めること', () => {
    expect(resolveDrop(row('1/7'), 'before', tree, new Set())).toEqual({ toParentId: 1, beforeChildId: 7 });
    expect(resolveDrop(row('2'), 'into', tree, new Set())).toEqual({ toParentId: 2, beforeChildId: null });
    expect(resolveDrop(row('1/3'), 'after', tree, new Set())).toEqual({ toParentId: 1, beforeChildId: 7 });
    // 次の子も一緒に動かすなら、その次へ
    expect(resolveDrop(row('1/3'), 'after', tree, new Set([7]))).toEqual({ toParentId: 1, beforeChildId: null });
  });

  it('祖先と一緒に動く行は除き、元の次の子を覚えること', () => {
    expect(placeMovesFor([row('1'), row('1/3'), row('2/7')], tree)).toEqual([
      { childId: 1, fromParentId: 0, nextSiblingId: 2 },
      { childId: 7, fromParentId: 2, nextSiblingId: null },
    ]);
  });
});

describe('キーボードでの行の移動（Alt + 矢印）', () => {
  const altKey = (key: string) => fireEvent.keyDown(window, { key, altKey: true });

  it('Alt + ↑ で、選んでいる行を同じ親の中で1つ上（兄弟の前）へ動かすこと', async () => {
    renderGantt();
    fireEvent.click(gridRow('1/7'));

    await act(async () => altKey('ArrowUp'));

    expect(actions.movePlaces).toHaveBeenCalledWith([{ child_id: 7, from_parent_id: 1 }], 1, 3);
  });

  it('Alt + ← で親の外へ出し、Alt + → でプロジェクトの子にすること', async () => {
    renderGantt();
    fireEvent.click(gridRow('1/7'));
    await act(async () => altKey('ArrowLeft'));
    expect(actions.movePlaces).toHaveBeenLastCalledWith([{ child_id: 7, from_parent_id: 1 }], 0, 2);

    // 2（共通部品）の子 2/7 は先頭なので、字下げできる兄弟がない
    actions.movePlaces.mockClear();
    fireEvent.click(gridRow('2/7'));
    await act(async () => altKey('ArrowRight'));
    expect(actions.movePlaces).not.toHaveBeenCalled();
  });
});

describe('行のドラッグ', () => {
  it('行の真ん中に落とすと、その行の子の末尾へ移すこと', async () => {
    renderGantt();

    await dragRow('1/3', ROW_HEIGHT + 10, 3 * ROW_HEIGHT + 13); // 図面A を 共通部品 の真ん中へ

    expect(actions.movePlaces).toHaveBeenCalledWith([{ child_id: 3, from_parent_id: 1 }], 2, null);
  });

  it('行の上の方に落とすと、その行の前へ移すこと', async () => {
    renderGantt();

    await dragRow('2', 3 * ROW_HEIGHT + 10, 2); // 共通部品 を 設計 の前へ

    expect(actions.movePlaces).toHaveBeenCalledWith([{ child_id: 2, from_parent_id: 0 }], 0, 1);
  });

  it('開いている親のすぐ下に落とすと、その親の最初の子にすること', async () => {
    renderGantt();

    // 共通部品（2）を 設計（1。開いている）の行の下の端へ → 図面A（3）の前
    await dragRow('2', 3 * ROW_HEIGHT + 10, ROW_HEIGHT - 2);

    expect(actions.movePlaces).toHaveBeenCalledWith([{ child_id: 2, from_parent_id: 0 }], 1, 3);
  });

  it('閉じたプロジェクトのすぐ下に落とすと、そのプロジェクトの子にして行を開くこと', async () => {
    // 共通部品（2）を閉じておく。行: 1 / 1/3 / 1/7 / 2
    window.localStorage.setItem('test_collapsed', JSON.stringify({ defaultExpanded: null, overrides: [['2', false]] }));
    renderGantt({ openStateStorageKey: 'test_collapsed' });
    expect(gridRow('2/7')).toBeNull();

    // ボルト（1/7）を 共通部品 の行の下の端へ
    await dragRow('1/7', 2 * ROW_HEIGHT + 10, 4 * ROW_HEIGHT - 2);

    expect(actions.movePlaces).toHaveBeenCalledWith([{ child_id: 7, from_parent_id: 1 }], 2, null);
    expect(gridRow('2/7')).not.toBeNull();
  });

  it('自分の子孫の場所には落とせないこと。少し動かしただけではドラッグにしないこと', async () => {
    renderGantt();

    await dragRow('1', 10, 2 * ROW_HEIGHT + 13); // 設計 を自分の子の ボルト へ
    await dragRow('1/7', 2 * ROW_HEIGHT + 10, 2 * ROW_HEIGHT + 12);

    expect(actions.movePlaces).not.toHaveBeenCalled();
  });

  it('選択中の行をつかむと、選択中の行をまとめて動かし、元に戻せること', async () => {
    renderGantt();
    fireEvent.click(gridRow('1/3'));
    fireEvent.click(gridRow('1/7'), { metaKey: true });

    await dragRow('1/3', ROW_HEIGHT + 10, 3 * ROW_HEIGHT + 13);
    expect(actions.movePlaces).toHaveBeenCalledWith(
      [{ child_id: 3, from_parent_id: 1 }, { child_id: 7, from_parent_id: 1 }],
      2,
      null,
    );

    key('z', { ctrlKey: true });
    await act(async () => {});
    expect(actions.movePlaces).toHaveBeenCalledWith([{ child_id: 7, from_parent_id: 2 }], 1, null);
    expect(actions.movePlaces).toHaveBeenLastCalledWith([{ child_id: 3, from_parent_id: 2 }], 1, 7);
  });
});

describe('複数選択', () => {
  it('Cmd(Ctrl)+クリックで足し引きし、Shift+クリックで範囲を選ぶこと', () => {
    renderGantt();

    fireEvent.click(gridRow('1'));
    fireEvent.click(gridRow('1/7'), { ctrlKey: true });
    expect(selectedKeys()).toEqual(['1', '1/7']);
    fireEvent.click(gridRow('1'), { metaKey: true });
    expect(selectedKeys()).toEqual(['1/7']);

    // Shift+クリックは、最後にクリックした行から
    fireEvent.click(gridRow('1/7'));
    fireEvent.click(gridRow('2/7'), { shiftKey: true });
    expect(selectedKeys()).toEqual(['1/7', '2', '2/7']);
  });
});

describe('キーボード', () => {
  it('↑↓で選択を動かし、Shift+↑↓で広げること', () => {
    renderGantt();
    fireEvent.click(gridRow('1'));

    key('ArrowDown');
    expect(selectedKeys()).toEqual(['1/3']);
    key('ArrowDown', { shiftKey: true });
    key('ArrowDown', { shiftKey: true });
    expect(selectedKeys()).toEqual(['1/3', '1/7', '2']);
    key('ArrowUp', { shiftKey: true });
    expect(selectedKeys()).toEqual(['1/3', '1/7']);
  });

  it('Enter で編集画面を開き、入力欄にいる間はキー操作をしないこと', () => {
    renderGantt();
    fireEvent.click(gridRow('1/7'));

    key('Enter');
    expect(screen.getByRole('dialog', { name: '[7] の編集' })).toBeTruthy();

    // 編集画面を開いている間の ↓ は選択を動かさない
    key('ArrowDown');
    expect(selectedKeys()).toEqual(['1/7']);
  });

  it('Delete で選択中のタスクを確認のうえ消し、1つ上の行を選ぶこと', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderGantt();
    fireEvent.click(gridRow('1/7'));
    fireEvent.click(gridRow('2'), { shiftKey: true });

    key('Delete');
    await act(async () => {});

    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('2件のタスク'));
    expect(actions.trashTask.mock.calls).toEqual([[7], [2]]);
    expect(selectedKeys()).toEqual(['1/3']);
  });

  it('A で選択中の行の直後にタスクを作り、編集画面を開くこと', async () => {
    renderGantt();
    fireEvent.click(gridRow('1/7'));

    key('a');
    await act(async () => {});

    expect(actions.createTask).toHaveBeenCalledWith({ parent: 1, kind_task: 1, sortorder: 2 });
    expect(screen.getByRole('dialog', { name: '[50] の編集' })).toBeTruthy();
  });

  it('A でプロジェクトを選んでいれば、その子の末尾に作ること', async () => {
    renderGantt();
    fireEvent.click(gridRow('2'));

    key('a');
    await act(async () => {});

    expect(actions.createTask).toHaveBeenCalledWith({ parent: 2, kind_task: 1 });
  });

  it('Ctrl+C で覚えたタスクを、Ctrl+V で選択中の行の後ろへ複製すること', async () => {
    renderGantt();
    fireEvent.click(gridRow('1/7'));

    key('c', { ctrlKey: true });
    expect(sessionStorage.getItem('gantt_copied_task_ids')).toBe('[7]');
    fireEvent.click(gridRow('2'));
    key('v', { metaKey: true });
    await act(async () => {});

    expect(actions.cloneTask).toHaveBeenCalledWith(7, 2);
  });

  it('Ctrl+Z で元に戻し、Ctrl+Shift+Z / Ctrl+Y でやり直し、何をしたかを知らせること', async () => {
    // DialogHost がないので、お知らせは標準の alert で受ける
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
    renderGantt();

    key('z', { ctrlKey: true });
    expect(alert).toHaveBeenLastCalledWith('元に戻せる操作はありません');

    fireEvent.click(gridRow('1/7'));
    key('a');
    await act(async () => {});
    fireEvent.click(screen.getByText('キャンセル'));

    key('z', { ctrlKey: true });
    await act(async () => {});
    expect(actions.deleteTask).toHaveBeenCalledWith(50);
    expect(alert).toHaveBeenLastCalledWith('元に戻しました: タスクの追加');

    key('y', { ctrlKey: true });
    await act(async () => {});
    expect(actions.createTask).toHaveBeenLastCalledWith({ parent: 1, kind_task: 1, sortorder: 2, id: 50 });
    expect(alert).toHaveBeenLastCalledWith('やり直しました: タスクの追加');
  });

  it('H か ? でショートカットの一覧を出し、Esc で閉じること', () => {
    renderGantt();

    key('h');
    const dialog = screen.getByRole('dialog', { name: 'ショートカット' });
    expect(dialog.textContent).toContain('元に戻す（10手まで）');
    fireEvent.keyDown(dialog, { key: 'Escape' });
    expect(screen.queryByRole('dialog', { name: 'ショートカット' })).toBeNull();

    key('?', { shiftKey: true });
    expect(screen.getByRole('dialog', { name: 'ショートカット' })).toBeTruthy();
  });

  it('ガントチャートを押したら、ツールバーのボタンなど外のフォーカスを外すこと（キーがそこで止まらないように）', () => {
    renderGantt();
    const outside = document.createElement('button');
    document.body.appendChild(outside);
    outside.focus();
    expect(document.activeElement).toBe(outside);

    fireEvent.pointerDown(gridRow('1/7'), { button: 0 });
    expect(document.activeElement).not.toBe(outside);
    outside.remove();
  });
});
