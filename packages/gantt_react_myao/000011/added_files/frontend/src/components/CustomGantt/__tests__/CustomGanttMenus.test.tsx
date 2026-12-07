/**
 * @vitest-environment jsdom
 * ガントチャートのテスト: 右クリックメニュー・編集画面・📌・ハイパーリンク・
 * 掴みスクロール・キーボード（Ctrl+↑↓・Ctrl+Enter・S）
 **/
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_TASK_FILTER } from '../../../constants/gantt';
import { resetOwners, setOwners } from '../../../utils/ownerStore';
import type { Task, TaskFilter } from '../../../types/gantt';
import { CustomGantt, type CustomGanttProps } from '../CustomGantt';
import type { CustomGanttActions } from '../ganttCommands';
import { clearOpenState, commonGanttProps, fixToday } from './customGanttTestProps';

const TODAY = new Date(2026, 10, 28);
const PX_PER_DAY = 30;
/** 表示範囲は今日の1年前（2025-11-28）から。この横位置が 2026-11-28 の真ん中 */
const X_TODAY = 365 * PX_PER_DAY + 15;

function makeTask(id: number, overrides: Partial<Task> = {}): Task {
  return {
    id, text: `T${id}`, start_date: '2026-11-24 00:00:00', end_date: '2026-11-26 00:00:00', duration: 2,
    progress: 0, parent: 0, kind_task: 1, owner_id: 0, sortorder: id, ...overrides,
  };
}

const tasks: Task[] = [
  makeTask(1, { text: '設計', kind_task: 2, sortorder: 0 }),
  makeTask(3, { text: '図面A', kind_task: 4, parent: 1, sortorder: 0 }),
  makeTask(4, { text: '作成', parent: 3, sortorder: 0, task_schedule: '2026-11-25 打合せ' }),
  makeTask(7, { text: 'ボルト', parent: 1, sortorder: 1, task_schedule: '2026-11-27 発注\n2026-11-30 納品', hyperlink: 'https://example.com/bolt' }),
  makeTask(8, { text: 'ナット', parent: 1, sortorder: 2 }),
];

let actions: { [K in keyof CustomGanttActions]: ReturnType<typeof vi.fn> };
let onFilterChange: ReturnType<typeof vi.fn<(filter: TaskFilter) => void>>;
let onAddHoliday: ReturnType<typeof vi.fn<(date: string) => void>>;

function renderGantt(overrides: Partial<CustomGanttProps> = {}) {
  return render(
    <CustomGantt
      tasks={tasks}
      occurrences={[]}
      timeScale="month"
      displaySize={100}
      filter={{ ...DEFAULT_TASK_FILTER, periodMode: 'all', showCompleted: true }}
      synonyms={[]}
      holidays={['2026-12-01']}
      businessTrips={[]}
      gridCollapsed={false}
      gridWidth={380}
      isPrintMode={false}
      expandAllTrigger={0}
      collapseAllTrigger={0}
      {...commonGanttProps()}
      actions={actions as unknown as CustomGanttActions}
      onFilterChange={onFilterChange}
      onAddHoliday={onAddHoliday}
      onRemoveHoliday={vi.fn()}
      {...overrides}
    />,
  );
}

const gridRow = (key: string) => document.querySelector(`.cg-grid [data-row-key="${key}"]`) as HTMLElement;
const timelineRow = (key: string) => document.querySelector(`.cg-timeline [data-row-key="${key}"]`) as HTMLElement;
const bar = (taskId: number) => document.querySelector(`.cg-bar[data-task-id="${taskId}"]`) as HTMLElement;
const menuLabels = () =>
  [...document.querySelectorAll('.gantt-context-menu > .gantt-context-menu-item')].map(
    (item) => item.querySelector(':scope > span:not(.icon)')?.textContent,
  );
const clickMenu = (label: string) => {
  const item = [...document.querySelectorAll('.gantt-context-menu-item')].find(
    (candidate) => candidate.querySelector(':scope > span:not(.icon)')?.textContent === label,
  ) as HTMLElement;
  fireEvent.click(item);
};
const key = (keyName: string, init: KeyboardEventInit = {}) =>
  act(() => {
    window.dispatchEvent(new KeyboardEvent('keydown', { key: keyName, bubbles: true, ...init }));
  });

beforeEach(() => {
  fixToday(TODAY);
  clearOpenState();
  actions = {
    updateTask: vi.fn().mockResolvedValue(true),
    createTask: vi.fn().mockResolvedValue(makeTask(50)),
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
    updateOccurrence: vi.fn(),
    removeOccurrence: vi.fn(),
    movePlaces: vi.fn(),
    placeTasks: vi.fn().mockResolvedValue([]),
    instantiateTemplate: vi.fn(),
    createLink: vi.fn(),
    updateLink: vi.fn().mockResolvedValue(true),
    deleteLink: vi.fn(),
  };
  onFilterChange = vi.fn<(filter: TaskFilter) => void>();
  onAddHoliday = vi.fn<(date: string) => void>();
  setOwners([
    { id: 0, label: '自分', color: null, sortorder: 0 },
    { id: 20, label: 'サイン取', color: null, sortorder: 1 },
  ]);
});

afterEach(() => {
  cleanup();
  vi.useRealTimers();
  resetOwners();
  vi.restoreAllMocks();
});

describe('行・バーの右クリックメニュー', () => {
  it('タスクの項目に、複数の親の項目を足すこと', () => {
    renderGantt();

    fireEvent.contextMenu(bar(7));

    expect(menuLabels()).toEqual([
      // タスクには子の行ではなく工程を足す（最初の工程で工程行になる）
      '工程追加', 'タスク編集', 'Obsidian (O)', '固定',
      '期間設定', 'スケジュールを追加', '種別変更', '進捗設定', 'バー色設定', '文字色設定', 'オーナー変更', 'コピー',
      '別の親にも追加', '削除',
    ]);
  });

  it('進捗・種別・オーナー・色を変えること', () => {
    renderGantt();

    fireEvent.contextMenu(gridRow('1/7'));
    clickMenu('50%');
    fireEvent.contextMenu(gridRow('1/7'));
    clickMenu('MS');
    fireEvent.contextMenu(gridRow('1/7'));
    clickMenu('サイン取');
    fireEvent.contextMenu(gridRow('1/7'));
    clickMenu('Orange');

    expect(actions.updateTask.mock.calls).toEqual([
      [7, { progress: 0.5 }],
      [7, { kind_task: 3 }],
      [7, { owner_id: 20 }],
      [7, { color: '#FFA50070' }], // バー色（最初の Orange）
    ]);
  });

  it('子タスク追加は親の先頭に、コピーはコピー元の直後に作ること', async () => {
    renderGantt();

    fireEvent.contextMenu(gridRow('1'));
    clickMenu('子タスク追加');
    fireEvent.contextMenu(gridRow('1/7'));
    clickMenu('コピー');
    await act(async () => {});

    expect(actions.createTask).toHaveBeenCalledWith(expect.objectContaining({
      parent: 1, kind_task: 1, sortorder: -1, text: '新規タスク', start_date: '2026-11-28 00:00:00', end_date: '2026-11-29 00:00:00',
    }));
    expect(actions.cloneTask).toHaveBeenCalledWith(7, undefined);
  });

  it('工程行の「工程追加」は、工程の追加画面を開くこと', () => {
    renderGantt();

    fireEvent.contextMenu(gridRow('1/3'));
    clickMenu('工程追加');

    expect(screen.getByRole('dialog', { name: '工程を追加' })).toBeTruthy();
  });

  it('プロジェクトの「フィルターに追加」で、プロジェクト検索に名前を入れること', () => {
    renderGantt();

    fireEvent.contextMenu(gridRow('1'));
    clickMenu('フィルターに追加');

    expect(onFilterChange).toHaveBeenCalledWith(expect.objectContaining({ searchProject: '設計' }));
  });

  it('複数選択中の「固定」は、選択中のタスクすべてに付けること', () => {
    renderGantt();
    fireEvent.click(gridRow('1/7'));
    fireEvent.click(gridRow('1/8'), { shiftKey: true });

    fireEvent.contextMenu(gridRow('1/8'));
    clickMenu('固定');

    expect(actions.updateTask.mock.calls).toEqual([[7, { is_pinned: true }], [8, { is_pinned: true }]]);
  });

  it('期間設定で、開始日と期間（暦の日数）を保存すること', () => {
    renderGantt();

    fireEvent.contextMenu(gridRow('1/7'));
    clickMenu('期間設定');
    fireEvent.change(screen.getByLabelText('開始日:'), { target: { value: '2026-12-01' } });
    fireEvent.change(screen.getByLabelText('期間 (日):'), { target: { value: '3' } });
    fireEvent.click(screen.getByText('保存'));

    expect(actions.updateTask).toHaveBeenCalledWith(7, {
      start_date: '2026-12-01 00:00:00',
      end_date: '2026-12-04 00:00:00',
    });
  });

  it('期間設定で、ずらす日数を入れると開始日をその日数だけ動かすこと', () => {
    renderGantt();

    fireEvent.contextMenu(gridRow('1/7'));
    clickMenu('期間設定');
    fireEvent.change(screen.getByLabelText('ずらす日数（365 → 365日後）:'), { target: { value: '365' } });
    expect((screen.getByLabelText('開始日:') as HTMLInputElement).value).toBe('2027-11-24');
    expect(screen.getByText('2027-11-24（水）')).toBeTruthy();
    expect(screen.getByText('365日後')).toBeTruthy();
    fireEvent.click(screen.getByText('保存'));

    expect(actions.updateTask).toHaveBeenCalledWith(7, {
      start_date: '2027-11-24 00:00:00',
      end_date: '2027-11-26 00:00:00',
    });
  });
});

describe('タイムラインの空き・日付の目盛りの右クリックメニュー', () => {
  it('行の空いた所では、その日付での追加・その行のスケジュール・休日のメニューを出すこと', async () => {
    renderGantt();

    fireEvent.contextMenu(timelineRow('1/8'), { clientX: X_TODAY });
    expect(menuLabels()).toEqual([
      '新規プロジェクト追加', '新規タスク追加', 'テンプレートから工程行を追加', 'スケジュールを追加', '休日を追加 (2026-11-28)',
    ]);
    clickMenu('新規タスク追加');
    await act(async () => {});

    expect(actions.createTask).toHaveBeenCalledWith(expect.objectContaining({
      parent: 0, kind_task: 1, start_date: '2026-11-28 00:00:00',
    }));
  });

  it('工程行の空いた所でも、工程行のタスクにスケジュールを追加でき、その 📌 を工程行に出すこと', async () => {
    renderGantt();

    fireEvent.contextMenu(timelineRow('1/3'), { clientX: X_TODAY });
    expect(menuLabels()).toContain('スケジュールを追加');
    clickMenu('スケジュールを追加');
    expect(screen.getByDisplayValue('2026-11-28')).toBeTruthy();
    fireEvent.change(screen.getByPlaceholderText('会議、締切、レビューなど'), { target: { value: '承認' } });
    fireEvent.click(screen.getByRole('button', { name: '追加' }));
    await act(async () => {});
    expect(actions.updateTask).toHaveBeenCalledWith(3, { task_schedule: '2026-11-28 承認' });

    cleanup();
    renderGantt({ tasks: tasks.map((task) => (task.id === 3 ? { ...task, task_schedule: '2026-11-28 承認' } : task)) });
    expect(timelineRow('1/3').querySelector('[data-pin-task-id="3"]')).not.toBeNull();
  });

  it('行がないとき・行の下の空き領域でも、新しいプロジェクト・タスクを足せること', async () => {
    renderGantt({ tasks: [], occurrences: [] });

    // 行が1つもなくても、見えている所の下まで背景を敷く
    const timeline = document.querySelector('.cg-timeline') as HTMLElement;
    expect(parseFloat(timeline.style.height)).toBeGreaterThan(0);
    fireEvent.contextMenu(timeline, { clientX: X_TODAY });
    expect(menuLabels()).toEqual(['新規プロジェクト追加', '新規タスク追加', 'テンプレートから工程行を追加', '休日を追加 (2026-11-28)']);
    clickMenu('新規プロジェクト追加');
    await act(async () => {});
    expect(actions.createTask).toHaveBeenCalledWith(expect.objectContaining({ parent: 0, kind_task: 2 }));

    // タスクリストの行のない所でも同じメニュー（日付はないので休日の項目は出さない）
    fireEvent.contextMenu(document.querySelector('.cg-grid') as HTMLElement);
    expect(menuLabels()).toEqual(['新規プロジェクト追加', '新規タスク追加', 'テンプレートから工程行を追加']);
  });

  it('日付の目盛りでは、休日の追加・解除を出すこと', () => {
    renderGantt();

    fireEvent.contextMenu(document.querySelector('.cg-scale') as HTMLElement, { clientX: X_TODAY });
    clickMenu('休日を追加 (2026-11-28)');
    expect(onAddHoliday).toHaveBeenCalledWith('2026-11-28');

    fireEvent.contextMenu(document.querySelector('.cg-scale') as HTMLElement, { clientX: X_TODAY + 3 * PX_PER_DAY });
    expect(menuLabels()).toEqual(['休日を解除 (2026-12-01)']);
  });
});

describe('📌（スケジュール）', () => {
  const pins = (taskId: number) => [...document.querySelectorAll(`.cg-pin[data-pin-task-id="${taskId}"]`)] as HTMLElement[];

  it('タスクと工程のスケジュールの日に 📌 を出し、日付とテキストを出すこと', () => {
    renderGantt();

    expect(pins(7).map((pin) => pin.textContent)).toEqual(['📌2026-11-27 発注', '📌2026-11-30 納品']);
    expect(pins(4)).toHaveLength(1); // 工程の 📌
  });

  it('印刷モードでは 📌 を出さないこと', () => {
    renderGantt({ isPrintMode: true });

    expect(document.querySelector('.cg-pin')).toBeNull();
  });

  it('右クリックで、スケジュールを削除できること', () => {
    renderGantt();

    fireEvent.contextMenu(pins(7)[0]);
    clickMenu('スケジュールを削除');

    expect(actions.updateTask).toHaveBeenCalledWith(7, { task_schedule: '2026-11-30 納品' });
  });

  it('ドラッグで、落とした日・落とした行のタスクへ動かすこと', async () => {
    renderGantt();
    document.elementFromPoint = vi.fn().mockReturnValue(timelineRow('1/8'));

    fireEvent.pointerDown(pins(7)[0], { clientX: 100, clientY: 10, button: 0 });
    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: X_TODAY, clientY: 40 }));
    });
    await act(async () => {
      window.dispatchEvent(new PointerEvent('pointerup', { clientX: X_TODAY, clientY: 40 }));
    });

    expect(actions.updateTask.mock.calls).toEqual([
      [7, { task_schedule: '2026-11-30 納品' }],
      [8, { task_schedule: '2026-11-28 発注' }],
    ]);
  });

  it('S キーで、マウスが指している行・日付のスケジュール追加を開くこと', () => {
    renderGantt();
    document.elementFromPoint = vi.fn().mockReturnValue(timelineRow('1/8'));

    fireEvent.pointerMove(document.querySelector('.cg-timeline') as HTMLElement, { clientX: X_TODAY, clientY: 40 });
    key('s');

    expect(screen.getByText('スケジュール追加')).toBeTruthy();
    expect((screen.getByDisplayValue('2026-11-28') as HTMLInputElement).type).toBe('date');
  });
});

describe('ハイパーリンクと編集画面', () => {
  it('ハイパーリンクのあるタスクの右側のラベルは、クリックでリンクを開くこと', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    renderGantt();

    fireEvent.click(document.querySelector('.cg-hyperlink') as HTMLElement);

    expect(open).toHaveBeenCalledWith('https://example.com/bolt', '_blank');
  });

  it('No. 列のタスクIDは、リンクがあればクリックでリンクを開き、なければ文字だけにすること', () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    renderGantt();

    const number = (key: string) => gridRow(key).querySelector('.cg-col-number') as HTMLElement;
    expect(number('1/8').querySelector('a')).toBeNull();
    fireEvent.click(number('1/7').querySelector('a') as HTMLElement);

    expect(open).toHaveBeenCalledWith('https://example.com/bolt', '_blank');
    // リンクのクリックでは行を選ばない（行のクリックに届かない）
    expect(gridRow('1/7').className).not.toContain('selected');
  });

  it('編集画面に階層パスとタスクの項目を出し、変えた項目だけを保存すること', async () => {
    renderGantt();

    fireEvent.doubleClick(gridRow('1/7'));
    expect(document.querySelector('.cg-hierarchy')?.textContent).toBe('[1]設計 > [7]ボルト');
    fireEvent.change(screen.getByLabelText('task_schedule'), { target: { value: '2026-11-27 発注' } });
    await act(async () => {
      fireEvent.click(screen.getByText('保存'));
    });

    expect(actions.updateTask).toHaveBeenCalledWith(7, { task_schedule: '2026-11-27 発注' });
  });

  it('編集画面は、入力を変えていなければそのまま閉じ、変えていたら確認してから閉じること（Esc・キャンセル）', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    renderGantt();

    fireEvent.doubleClick(gridRow('1/7'));
    const dialog = () => screen.queryByRole('dialog', { name: '[7] の編集' });
    // 変えていない: 確認なしで閉じる
    await act(async () => {
      fireEvent.keyDown(screen.getByLabelText('task_schedule'), { key: 'Escape' });
    });
    expect(confirm).not.toHaveBeenCalled();
    expect(dialog()).toBeNull();

    // 変えた: 確認して、やめたら開いたまま、了承したら閉じる
    fireEvent.doubleClick(gridRow('1/7'));
    fireEvent.change(screen.getByLabelText('task_schedule'), { target: { value: '2026-11-27 発注' } });
    await act(async () => {
      fireEvent.keyDown(screen.getByLabelText('task_schedule'), { key: 'Escape' });
    });
    expect(confirm).toHaveBeenCalledTimes(1);
    expect(dialog()).not.toBeNull();

    confirm.mockReturnValue(true);
    await act(async () => {
      fireEvent.click(screen.getByText('キャンセル'));
    });
    expect(confirm).toHaveBeenCalledTimes(2);
    expect(dialog()).toBeNull();
    expect(actions.updateTask).not.toHaveBeenCalled();
  });

  it('編集画面の「開く」で、hyperlink のリンク先を開くこと（書き換えた後なら、書き換えたリンク）', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    renderGantt();

    fireEvent.doubleClick(gridRow('1/7'));
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '開く' }));
    });
    expect(open).toHaveBeenLastCalledWith('https://example.com/bolt', '_blank');

    fireEvent.change(screen.getByLabelText('hyperlink'), { target: { value: 'https://example.com/nut' } });
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '開く' }));
    });
    expect(open).toHaveBeenLastCalledWith('https://example.com/nut', '_blank');
    // 開くだけでは保存しない
    expect(actions.updateTask).not.toHaveBeenCalled();
  });

  it('hyperlink が空なら「開く」は押せないこと', () => {
    renderGantt();

    fireEvent.doubleClick(gridRow('1/8'));

    expect((screen.getByRole('button', { name: '開く' }) as HTMLButtonElement).disabled).toBe(true);
  });
});

describe('キーボード', () => {
  it('Ctrl+↓ は選択を変えずにフォーカスだけ動かし、Ctrl+Enter でフォーカスの行を選択に足すこと', () => {
    renderGantt();
    fireEvent.click(gridRow('1'));

    key('ArrowDown', { ctrlKey: true });
    key('ArrowDown', { metaKey: true });
    expect(gridRow('1/7').classList.contains('focused')).toBe(true);
    expect(gridRow('1/7').classList.contains('selected')).toBe(false);

    key('Enter', { ctrlKey: true });
    expect(gridRow('1').classList.contains('selected')).toBe(true);
    expect(gridRow('1/7').classList.contains('selected')).toBe(true);
  });
});

describe('掴みスクロール', () => {
  it('タイムラインの空いた所をドラッグするとスクロールし、そのあとのクリックで選択を変えないこと', () => {
    renderGantt();
    const scroll = document.querySelector('.cg-scroll') as HTMLElement;
    scroll.scrollLeft = 500;
    scroll.scrollTop = 0;

    fireEvent.pointerDown(timelineRow('1/8'), { clientX: 300, clientY: 50, button: 0 });
    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: 200, clientY: 50 }));
      window.dispatchEvent(new PointerEvent('pointerup', { clientX: 200, clientY: 50 }));
    });
    fireEvent.click(timelineRow('1/8'));

    expect(scroll.scrollLeft).toBe(600);
    expect(gridRow('1/8').classList.contains('selected')).toBe(false);
  });

  it('バーの上からは掴みスクロールしないこと', () => {
    renderGantt();
    const scroll = document.querySelector('.cg-scroll') as HTMLElement;
    scroll.scrollLeft = 500;

    fireEvent.pointerDown(bar(8), { clientX: 300, clientY: 50, button: 0 });
    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: 200, clientY: 50 }));
      window.dispatchEvent(new PointerEvent('pointerup', { clientX: 200, clientY: 50 }));
    });

    expect(scroll.scrollLeft).toBe(500);
  });
});

describe('外部からの入力画面オープン要求', () => {
  it('先祖を開いてその行を選び、編集画面を開いてから知らせること', () => {
    const onExternalOpenHandled = vi.fn();
    window.localStorage.setItem('test_collapsed', JSON.stringify({ defaultExpanded: null, overrides: [['1', false]] }));
    renderGantt({
      openStateStorageKey: 'test_collapsed',
      externalOpenTaskRequest: { requestId: 5, taskId: 7 },
      onExternalOpenHandled,
    });

    expect(screen.getByRole('dialog', { name: '[7] の編集' })).toBeTruthy();
    expect(gridRow('1/7').classList.contains('selected')).toBe(true);
    expect(onExternalOpenHandled).toHaveBeenCalledWith(5);
    expect(onExternalOpenHandled).toHaveBeenCalledTimes(1);
  });

  it('タスクがまだ読み込まれていなければ開かず、知らせないこと（要求は届き直す）', () => {
    const onExternalOpenHandled = vi.fn();
    renderGantt({ externalOpenTaskRequest: { requestId: 6, taskId: 999 }, onExternalOpenHandled });

    expect(screen.queryByRole('dialog')).toBeNull();
    expect(onExternalOpenHandled).not.toHaveBeenCalled();
  });
});

describe('印刷モード', () => {
  it('印刷モードにしたら、今日の少し前を左端にすること', () => {
    const { rerender } = renderGantt();
    const scroll = document.querySelector('.cg-scroll') as HTMLElement;
    scroll.scrollLeft = 0;

    rerender(
      <CustomGantt
        tasks={tasks}
        occurrences={[]}
        timeScale="month"
        displaySize={100}
        filter={{ ...DEFAULT_TASK_FILTER, periodMode: 'all', showCompleted: true }}
        synonyms={[]}
        holidays={[]}
        businessTrips={[]}
        gridCollapsed={false}
        gridWidth={380}
        isPrintMode
        expandAllTrigger={0}
        collapseAllTrigger={0}
        {...commonGanttProps()}
        actions={actions as unknown as CustomGanttActions}
      />,
    );

    expect(scroll.scrollLeft).toBe(365 * PX_PER_DAY - 7 * PX_PER_DAY);
  });
});

describe('旧画面にあって足りなかったもの', () => {
  const keysUnder1 = () =>
    [...document.querySelectorAll('.cg-grid .cg-row')]
      .map((row) => row.getAttribute('data-row-key'))
      .filter((key) => key?.startsWith('1/'));
  const header = (label: string) => screen.getByText(label, { selector: '.cg-sortable' });

  it('列見出しのクリックで、昇順 → 降順 → 元の並び順に並べ替えること（保存はしない）', () => {
    renderGantt({
      tasks: tasks.map((task) => (task.id === 8 ? { ...task, text: 'Aナット' } : task.id === 7 ? { ...task, text: 'Bボルト' } : task)),
    });
    const original = keysUnder1();

    fireEvent.click(header('Task name'));
    expect(header('Task name').getAttribute('aria-sort')).toBe('ascending');
    const ascending = keysUnder1();
    expect(ascending.indexOf('1/8')).toBeLessThan(ascending.indexOf('1/7'));

    fireEvent.click(header('Task name'));
    expect(keysUnder1()).toEqual([...ascending].reverse());

    fireEvent.click(header('Task name'));
    expect(header('Task name').getAttribute('aria-sort')).toBe('none');
    expect(keysUnder1()).toEqual(original);
    expect(actions.updateTask).not.toHaveBeenCalled();
  });

  it('並べ替えている間は、行の上に落として子にすることだけができ、そのことを知らせること', async () => {
    // DialogHost がないので、お知らせは標準の alert で受ける
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
    renderGantt();
    fireEvent.click(header('owner'));
    const drop = async (clientY: number) => {
      fireEvent.pointerDown(gridRow('1/8'), { clientY: 3 * 27 + 10, button: 0 });
      act(() => {
        window.dispatchEvent(new PointerEvent('pointermove', { clientY }));
      });
      await act(async () => {
        window.dispatchEvent(new PointerEvent('pointerup', { clientY }));
      });
    };

    // 工程行（図面A）の上に落とすと、その工程の末尾になる
    await drop(27 + 13);
    expect(actions.movePlaces).toHaveBeenLastCalledWith([{ child_id: 8, from_parent_id: 1 }], 3, null);
    expect(alert.mock.calls[0][0]).toContain('並べ替え中は、行の上に落として子にすることだけができます');

    // 子にした工程行は開くので、行は 1 / 1/3 / 1/3/4（作成）/ 1/7（ボルト）/ 1/8 になる。
    // ボルトの上の端に落としても、前ではなくボルトの子（工程）にする
    await drop(3 * 27 + 3);
    expect(actions.movePlaces).toHaveBeenLastCalledWith([{ child_id: 8, from_parent_id: 1 }], 7, null);
  });

  it('今日の線の上に「Now」を出すこと（印刷モードでは出さない）', () => {
    renderGantt();
    expect(document.querySelector('.cg-now-label')?.textContent).toBe('Now');
    cleanup();

    renderGantt({ isPrintMode: true });
    expect(document.querySelector('.cg-now-label')).toBeNull();
  });

  it('タスクリストからの「スケジュールを追加」は、タスクの開始日を初期値にすること', () => {
    renderGantt();

    fireEvent.contextMenu(gridRow('1/7'));
    clickMenu('スケジュールを追加');

    expect((screen.getByDisplayValue('2026-11-24') as HTMLInputElement).type).toBe('date');
  });

  it('開いたまま日付が変わっても、新しいタスクは「今」の日付で作ること', async () => {
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'Date'] });
    vi.setSystemTime(new Date(2026, 10, 28, 23, 58));
    try {
      renderGantt();
      vi.setSystemTime(new Date(2026, 10, 29, 0, 3));
      act(() => {
        vi.advanceTimersByTime(5 * 60 * 1000);
      });

      fireEvent.contextMenu(gridRow('1'));
      clickMenu('子タスク追加');
      await act(async () => {});

      expect(actions.createTask).toHaveBeenCalledWith(expect.objectContaining({ start_date: '2026-11-29 00:00:00' }));
    } finally {
      vi.useRealTimers();
    }
  });
});
