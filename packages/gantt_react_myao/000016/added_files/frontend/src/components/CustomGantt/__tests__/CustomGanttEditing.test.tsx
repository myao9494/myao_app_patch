/**
 * @vitest-environment jsdom
 * ガントチャートの編集のテスト: 工程のドラッグ・工程行の移動・右クリックメニュー・モーダル
 **/
import { act, cleanup, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { DEFAULT_TASK_FILTER } from '../../../constants/gantt';
import { resetOwners, setOwners } from '../../../utils/ownerStore';
import type { Occurrence, Task } from '../../../types/gantt';
import { CustomGantt, type CustomGanttProps } from '../CustomGantt';
import { resetContinueStepInsert } from '../stepInsertContinue';
import type { CustomGanttActions } from '../ganttCommands';
import { clearOpenState, commonGanttProps, fixToday } from './customGanttTestProps';

const TODAY = new Date(2026, 10, 28);
const PX_PER_DAY = 30; // 月の段

function makeTask(id: number, overrides: Partial<Task> = {}): Task {
  return {
    id, text: `T${id}`, start_date: '2026-11-24 00:00:00', end_date: '2026-11-26 00:00:00', duration: 2,
    progress: 0, parent: 0, kind_task: 1, owner_id: 0, sortorder: id, ...overrides,
  };
}

const tasks: Task[] = [
  makeTask(1, { text: '設計', kind_task: 2, sortorder: 0 }),
  makeTask(2, { text: '共通部品', kind_task: 2, sortorder: 1 }),
  makeTask(3, { text: '図面A', kind_task: 4, parent: 1, sortorder: 0 }),
  makeTask(4, { text: '作成', parent: 3, sortorder: 0, progress: 1 }),
  makeTask(5, { text: 'サイン', parent: 3, sortorder: 1, owner_id: 20, start_date: '2026-11-26 00:00:00', end_date: '2026-11-30 00:00:00' }),
  makeTask(7, { text: 'ボルト', parent: 1, sortorder: 1 }),
];

const occurrences: Occurrence[] = [
  { id: 1, parent_id: 1, child_id: 7, sortorder: 1, find_no: '10', note: null, is_primary: true },
  { id: 2, parent_id: 2, child_id: 7, sortorder: 0, find_no: '20', note: '共通部品側のメモ', is_primary: false },
];

const NO_CHANGE = { tasks: [], links: [], deleted_task_ids: [], deleted_link_ids: [] };

function makeActions(): { [K in keyof CustomGanttActions]: ReturnType<typeof vi.fn> } {
  return {
    updateTask: vi.fn().mockResolvedValue(true),
    createTask: vi.fn().mockResolvedValue(makeTask(50, { text: '新規タスク' })),
    deleteTask: vi.fn().mockResolvedValue(true),
    trashTask: vi.fn().mockResolvedValue(900),
    restoreTrash: vi.fn().mockResolvedValue(true),
    cloneTask: vi.fn().mockResolvedValue(makeTask(60)),
    scheduleProcessStep: vi.fn().mockResolvedValue(NO_CHANGE),
    shiftProcessRow: vi.fn().mockResolvedValue(NO_CHANGE),
    insertProcessStep: vi.fn().mockResolvedValue(NO_CHANGE),
    reorderProcessSteps: vi.fn().mockResolvedValue(NO_CHANGE),
    deleteProcessStep: vi.fn().mockResolvedValue(NO_CHANGE),
    trashProcessStep: vi.fn().mockResolvedValue(NO_CHANGE),
    addParent: vi.fn().mockResolvedValue({ id: 9, parent_id: 2, child_id: 3, sortorder: 0, find_no: null, note: null, is_primary: false }),
    updateOccurrence: vi.fn().mockResolvedValue(true),
    removeOccurrence: vi.fn().mockResolvedValue(true),
    movePlaces: vi.fn().mockResolvedValue(true),
    placeTasks: vi.fn().mockResolvedValue([]),
    instantiateTemplate: vi.fn().mockResolvedValue(tasks[2]),
    createLink: vi.fn().mockResolvedValue({ id: 99, source: 7, target: 4, type: 0 }),
    updateLink: vi.fn().mockResolvedValue(true),
    deleteLink: vi.fn().mockResolvedValue(undefined),
  };
}

let actions: ReturnType<typeof makeActions>;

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
    actions: actions as unknown as CustomGanttActions,
    ...overrides,
  };
  return render(<CustomGantt {...props} />);
}

function step(text: string): HTMLElement {
  return [...document.querySelectorAll('.cg-step')].find((element) => element.textContent === text) as HTMLElement;
}

function gridRow(key: string): HTMLElement {
  return document.querySelector(`.cg-grid [data-row-key="${key}"]`) as HTMLElement;
}

/** ドラッグ: 要素の上で押し、dx だけ動かして離す */
async function drag(element: HTMLElement, dx: number) {
  fireEvent.pointerDown(element, { clientX: 100, button: 0 });
  act(() => {
    window.dispatchEvent(new PointerEvent('pointermove', { clientX: 100 + dx }));
  });
  await act(async () => {
    window.dispatchEvent(new PointerEvent('pointerup', { clientX: 100 + dx }));
  });
}

beforeEach(() => {
  fixToday(TODAY);
  clearOpenState();
  resetContinueStepInsert();
  actions = makeActions();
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

describe('工程のドラッグ', () => {
  it('バーを動かすと、稼働日数を保って工程の日程を保存すること', async () => {
    renderGantt();

    // サイン（木 11/26〜日 11/29 = 木・金の2稼働日）を2日右へ → 土曜から始め（休みにも置ける）、月・火の2稼働日
    await drag(step('サイン'), 2 * PX_PER_DAY + 4);

    expect(actions.scheduleProcessStep).toHaveBeenCalledWith(3, 5, {
      start_date: '2026-11-28 00:00:00',
      end_date: '2026-12-02 00:00:00',
    });
  });

  it('ドラッグ中は、バーを動かした位置に出すこと', () => {
    renderGantt();
    const before = Number.parseFloat(step('サイン').style.left);

    fireEvent.pointerDown(step('サイン'), { clientX: 100, button: 0 });
    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: 100 + PX_PER_DAY }));
    });

    expect(Number.parseFloat(step('サイン').style.left)).toBe(before + PX_PER_DAY);
    act(() => {
      window.dispatchEvent(new PointerEvent('pointercancel'));
    });
  });

  it('端のつまみでは、その端だけを動かすこと', async () => {
    renderGantt();

    await drag(step('サイン').querySelector('.cg-resize.end') as HTMLElement, PX_PER_DAY);

    expect(actions.scheduleProcessStep).toHaveBeenCalledWith(3, 5, {
      start_date: '2026-11-26 00:00:00',
      end_date: '2026-12-01 00:00:00',
    });
  });

  it('工程行の空いた所をドラッグすると、工程をまとめて動かすこと', async () => {
    renderGantt();
    const row = document.querySelector('.cg-timeline [data-row-key="1/3"]') as HTMLElement;

    await drag(row, -3 * PX_PER_DAY);

    expect(actions.shiftProcessRow).toHaveBeenCalledWith(3, -3);
    expect(actions.scheduleProcessStep).not.toHaveBeenCalled();
  });

  it('工程行をまとめて動かすとき、完了した工程は動かして見せないこと', () => {
    renderGantt();
    const row = document.querySelector('.cg-timeline [data-row-key="1/3"]') as HTMLElement;
    const doneBefore = Number.parseFloat(step('作成').style.left);
    const openBefore = Number.parseFloat(step('サイン').style.left);

    fireEvent.pointerDown(row, { clientX: 100, button: 0 });
    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: 100 + 2 * PX_PER_DAY }));
    });

    expect(Number.parseFloat(step('作成').style.left)).toBe(doneBefore);
    expect(Number.parseFloat(step('サイン').style.left)).toBe(openBefore + 2 * PX_PER_DAY);
    act(() => {
      window.dispatchEvent(new PointerEvent('pointercancel'));
    });
  });

  it('1日に満たない動きでは保存しないこと', async () => {
    renderGantt();

    await drag(step('サイン'), 10);

    expect(actions.scheduleProcessStep).not.toHaveBeenCalled();
  });

});

describe('工程と工程の間の文字', () => {
  // 作成（4）→ サイン（5）のリンク
  const gapLinks = [{ id: 21, source: 4, target: 5, type: 0 as const, label: '設計レビュー中' }];

  it('工程の間に文字を出し、ダブルクリックで変えて元に戻せること', async () => {
    vi.spyOn(window, 'prompt').mockReturnValue('検図中');
    renderGantt({ links: gapLinks });

    const gap = document.querySelector('.cg-step-gap[data-link-id="21"]') as HTMLElement;
    expect(gap.textContent).toBe('設計レビュー中');

    fireEvent.doubleClick(gap.querySelector('.cg-step-gap-label') as HTMLElement);
    await act(async () => {});
    expect(actions.updateLink).toHaveBeenLastCalledWith(21, { source: 4, target: 5, type: 0, label: '検図中' });

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }));
    });
    await act(async () => {});
    expect(actions.updateLink).toHaveBeenLastCalledWith(21, { source: 4, target: 5, type: 0, label: '設計レビュー中' });
  });

  it('間の線や空いた所はクリックを受けず、文字だけが右クリック・ダブルクリックを受けること', () => {
    vi.spyOn(window, 'prompt').mockReturnValue(null);
    renderGantt({ links: gapLinks });
    const gap = document.querySelector('.cg-step-gap[data-link-id="21"]') as HTMLElement;

    // 間の空いた所（線）には操作がない（間にある工程のバーを選んだり右クリックしたりできるように）
    fireEvent.doubleClick(gap);
    fireEvent.contextMenu(gap);
    expect(window.prompt).not.toHaveBeenCalled();
    expect(screen.queryByText('文字を変える…')).toBeNull();

    fireEvent.contextMenu(gap.querySelector('.cg-step-gap-label') as HTMLElement);
    expect(screen.getByText('文字を変える…')).toBeTruthy();
    expect(screen.getByText('文字を消す')).toBeTruthy();
  });

  it('工程と工程の間の線をダブルクリックすると、間の文字を入れられること（工程行の編集画面は開かない）', async () => {
    vi.spyOn(window, 'prompt').mockReturnValue('サイン取り');
    // サインを 11/27 からにして、作成（〜11/26）との間を 1日空ける
    const spaced = tasks.map((task) => (task.id === 5 ? { ...task, start_date: '2026-11-27 00:00:00' } : task));
    renderGantt({ tasks: spaced, links: [{ ...gapLinks[0], label: null }] });

    const hit = document.querySelector('.cg-step-gap-hit[data-link-id="21"]') as HTMLElement;
    expect(hit).toBeTruthy();
    // 工程のバーより先に描く（バーの下に置き、間にバーがあればバーの方が受ける）
    const firstStep = hit.parentElement?.querySelector('.cg-step');
    expect(hit.compareDocumentPosition(firstStep as Node) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();

    fireEvent.doubleClick(hit);
    await act(async () => {});
    expect(window.prompt).toHaveBeenCalledTimes(1);
    expect(actions.updateLink).toHaveBeenLastCalledWith(21, { source: 4, target: 5, type: 0, label: 'サイン取り' });
    expect(screen.queryByRole('dialog', { name: '[3] の編集' })).toBeNull();
  });

  it('間がない工程と工程の間には、線の当たり判定を置かないこと', () => {
    renderGantt({ links: gapLinks });
    // 文字はあるが間がない（作成の終わり＝サインの始まり）
    expect(document.querySelector('.cg-step-gap[data-link-id="21"]')).toBeTruthy();
    expect(document.querySelector('.cg-step-gap-hit')).toBeNull();
  });

  it('工程名をバーの横に出すこと', () => {
    renderGantt({ links: gapLinks });
    const names = () => [...document.querySelectorAll('.cg-step-name')].map((name) => name.textContent);
    // サインは今の担当で、自分以外（サイン取）。11/26 に始まって、今日（11/28）で 2日待ち
    expect(names()).toEqual(['作成', 'サイン2日待ち']);
  });

  it('予定の終わりを過ぎても完了していない工程は赤くし、遅れと待ちの日数を出すこと', () => {
    fixToday(new Date(2026, 11, 2));
    renderGantt();

    // サインの最終日は 11/29（終了日 11/30 は翌日）。12/2 で 3日遅れ・6日待ち
    expect(step('サイン').classList.contains('overdue')).toBe(true);
    expect(step('サイン').title).toContain('3日遅れ・6日待ち');
    expect([...document.querySelectorAll('.cg-step-status')].map((status) => status.textContent)).toEqual([
      '3日遅れ', '6日待ち',
    ]);
    // 完了した工程は、終わりを過ぎていても赤くしない
    expect(step('作成').classList.contains('overdue')).toBe(false);
  });

  it('工程の右クリックメニューから、次の工程との間の文字を入れられること（間がなくても）', async () => {
    vi.spyOn(window, 'prompt').mockReturnValue('  ');
    renderGantt({ links: [{ ...gapLinks[0], label: null }] });
    // 作成とサインは間がなく、文字もないので線は出さない
    expect(document.querySelector('.cg-step-gap')).toBeNull();

    fireEvent.contextMenu(step('作成'));
    fireEvent.click(screen.getByText('次の工程との間の文字…'));
    await act(async () => {});
    // 空白だけなら変えない（もともと空）
    expect(actions.updateLink).not.toHaveBeenCalled();

    // 最後の工程には「次の工程」がないので出さない
    fireEvent.contextMenu(step('サイン'));
    expect(screen.queryByText('次の工程との間の文字…')).toBeNull();
  });
});

describe('工程の選択とキー操作', () => {
  const press = (key: string) =>
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true }));
    });

  it('工程をクリックすると選び、A でその後ろに工程を足す画面、Enter でその工程の編集画面を開くこと', () => {
    renderGantt();

    fireEvent.click(step('作成'));
    expect(step('作成').className).toContain('selected');

    press('a');
    expect(screen.getByRole('dialog', { name: '工程を追加' }).textContent).toContain('「作成」の後ろに挟みます');
    expect(actions.createTask).not.toHaveBeenCalled();
    fireEvent.click(screen.getByText('キャンセル'));

    press('Enter');
    expect(screen.getByRole('dialog', { name: '[4] の編集' })).toBeTruthy();
  });

  it('工程を選んで Delete を押すと、工程行ではなくその工程を確認してから消すこと', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderGantt();

    fireEvent.click(step('サイン'));
    press('Delete');
    await act(async () => {});

    expect(confirm.mock.calls[0][0]).toContain('工程「サイン」を削除しますか？');
    expect(actions.trashProcessStep).toHaveBeenCalledWith(3, 5);
    expect(actions.trashTask).not.toHaveBeenCalled();
  });

  it('ほかの行をクリックしたら工程の選択を外し、A はふつうのタスクの追加に戻ること', async () => {
    renderGantt();

    fireEvent.click(step('作成'));
    fireEvent.click(gridRow('1/7'));
    expect(step('作成').className).not.toContain('selected');

    press('a');
    await act(async () => {});
    expect(actions.createTask).toHaveBeenCalled();
  });
});

describe('工程の右クリックメニュー', () => {
  it('「完了」で工程の進捗を1にすること', () => {
    renderGantt();

    fireEvent.contextMenu(step('サイン'));
    fireEvent.click(screen.getByText('完了（次の工程へ回す）'));

    expect(actions.updateTask).toHaveBeenCalledWith(5, { progress: 1 });
  });

  it('「この後に工程を追加」で、工程名・担当・稼働日数と、前の工程との間（名前・間隔）を入れて挟むこと', async () => {
    renderGantt();

    fireEvent.contextMenu(step('作成'));
    fireEvent.click(screen.getByText('この後に工程を追加'));
    // 「続けて追加する」は最初からチェック済み。外して追加すると画面を閉じる
    const continueBox = screen.getByLabelText('続けて追加する') as HTMLInputElement;
    expect(continueBox.checked).toBe(true);
    fireEvent.click(continueBox);
    fireEvent.change(screen.getByLabelText('工程名'), { target: { value: '上司チェック' } });
    fireEvent.change(screen.getByLabelText('担当'), { target: { value: '20' } });
    fireEvent.change(screen.getByLabelText('稼働日数'), { target: { value: '２' } });
    fireEvent.change(screen.getByLabelText('間の名前'), { target: { value: ' サイン取り ' } });
    fireEvent.change(screen.getByLabelText('間隔（稼働日数）'), { target: { value: '７' } });
    await act(async () => {
      fireEvent.click(screen.getByText('追加'));
    });

    expect(actions.insertProcessStep).toHaveBeenCalledWith(3, {
      text: '上司チェック', owner_id: 20, duration: 2, gap: 7, gap_label: 'サイン取り', after_step_id: 4,
    });
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('「続けて追加する」なら画面を閉じず、次の工程を今足した工程の後ろに挟むこと', async () => {
    actions.insertProcessStep
      .mockResolvedValueOnce({ ...NO_CHANGE, tasks: [makeTask(51, { text: '上司チェック', parent: 3 })] })
      .mockResolvedValueOnce({ ...NO_CHANGE, tasks: [makeTask(52, { text: '部長チェック', parent: 3 })] });
    renderGantt();

    fireEvent.contextMenu(step('作成'));
    fireEvent.click(screen.getByText('この後に工程を追加'));
    // チェック済みのまま（何も触らずに）追加する
    expect((screen.getByLabelText('続けて追加する') as HTMLInputElement).checked).toBe(true);
    fireEvent.change(screen.getByLabelText('工程名'), { target: { value: '上司チェック' } });
    await act(async () => {
      fireEvent.click(screen.getByText('追加'));
    });

    // 画面は開いたまま。工程名は空に戻り、足した工程を出す
    expect((screen.getByLabelText('工程名') as HTMLInputElement).value).toBe('');
    expect(screen.getByRole('dialog').textContent).toContain('追加した工程: 上司チェック');
    expect(screen.getByRole('dialog').textContent).toContain('「上司チェック」の後ろに挟みます');

    fireEvent.change(screen.getByLabelText('工程名'), { target: { value: '部長チェック' } });
    await act(async () => {
      fireEvent.click(screen.getByText('追加'));
    });
    expect(actions.insertProcessStep).toHaveBeenLastCalledWith(3, {
      text: '部長チェック', owner_id: 0, duration: 1, gap: 0, gap_label: null, after_step_id: 51,
    });
    expect(screen.getByRole('dialog').textContent).toContain('追加した工程: 上司チェック → 部長チェック');

    // 外したら、次に開いたときも外したままを覚えている
    fireEvent.click(screen.getByLabelText('続けて追加する'));
    fireEvent.click(screen.getByText('閉じる'));
    fireEvent.contextMenu(step('作成'));
    fireEvent.click(screen.getByText('この後に工程を追加'));
    expect((screen.getByLabelText('続けて追加する') as HTMLInputElement).checked).toBe(false);
  });

  it('「工程を削除」は確認してから消すこと', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(false);
    renderGantt();

    fireEvent.contextMenu(step('サイン'));
    fireEvent.click(screen.getByText('工程を削除'));
    await act(async () => {});
    expect(actions.trashProcessStep).not.toHaveBeenCalled();

    confirm.mockReturnValue(true);
    fireEvent.contextMenu(step('サイン'));
    fireEvent.click(screen.getByText('工程を削除'));
    await act(async () => {});
    expect(actions.trashProcessStep).toHaveBeenCalledWith(3, 5);
  });

  it('担当を変えられること', () => {
    renderGantt();

    fireEvent.contextMenu(step('サイン'));
    const menu = document.querySelector('.gantt-context-menu') as HTMLElement;
    const ownMenuItem = [...menu.querySelectorAll('.gantt-context-menu-submenu-items .gantt-context-menu-item')]
      .find((item) => item.textContent === '自分') as HTMLElement;
    fireEvent.click(ownMenuItem);

    expect(actions.updateTask).toHaveBeenCalledWith(5, { owner_id: 0 });
  });
});

describe('複数の親の操作', () => {
  it('ダブルクリックの編集画面で、開いた場所のメモだけを変えること（番号の欄は出さず、今の値を保つ）', async () => {
    renderGantt();

    fireEvent.doubleClick(gridRow('2/7'));
    expect(screen.getByText('「[2] 共通部品」の下でのメモ')).toBeTruthy();
    expect(screen.queryByLabelText('番号')).toBeNull();
    fireEvent.change(screen.getByLabelText('メモ（この親から見た）'), { target: { value: '新しいメモ' } });
    await act(async () => {
      fireEvent.click(screen.getByText('保存'));
    });

    expect(actions.updateTask).not.toHaveBeenCalled();
    expect(actions.updateOccurrence).toHaveBeenCalledWith(2, { find_no: '20', note: '新しいメモ' });
  });

  it('日本語入力の変換を確定する Enter では保存せず、次のふつうの Enter で保存すること', async () => {
    renderGantt();

    fireEvent.doubleClick(gridRow('1/7'));
    const name = screen.getByLabelText('タスク名');
    fireEvent.change(name, { target: { value: 'ボルト六角' } });
    fireEvent.keyDown(name, { key: 'Enter', isComposing: true });
    fireEvent.keyDown(name, { key: 'Enter', keyCode: 229 });
    await act(async () => {});
    expect(actions.updateTask).not.toHaveBeenCalled();
    expect(screen.getByRole('dialog')).toBeTruthy();

    await act(async () => {
      fireEvent.keyDown(name, { key: 'Enter', keyCode: 13 });
    });
    expect(actions.updateTask).toHaveBeenCalledWith(7, expect.objectContaining({ text: 'ボルト六角' }));
  });

  it('編集画面でタスク名を変えたら、タスクを保存すること', async () => {
    renderGantt();

    fireEvent.doubleClick(gridRow('1/7'));
    fireEvent.change(screen.getByLabelText('タスク名'), { target: { value: 'ボルトM6' } });
    await act(async () => {
      fireEvent.click(screen.getByText('保存'));
    });

    expect(actions.updateTask).toHaveBeenCalledWith(7, expect.objectContaining({ text: 'ボルトM6' }));
    expect(actions.updateOccurrence).not.toHaveBeenCalled();
  });

  it('「別の親にも追加」では、自分・子孫・今の親を候補から外すこと', async () => {
    renderGantt();

    fireEvent.contextMenu(gridRow('1/3'));
    fireEvent.click(screen.getByText('別の親にも追加'));
    const options = [...document.querySelectorAll('.cg-parent-option')].map((option) => option.textContent);
    // 図面A(3) の子孫 4・5 と、今の親 1 は出さない
    expect(options).toEqual(['[2] 共通部品pro', '[7] ボルト']);

    await act(async () => {
      fireEvent.click(screen.getByText('[2] 共通部品'));
    });
    expect(actions.addParent).toHaveBeenCalledWith(3, 2);
  });

  it('最上位の行では「親の下に入れる」と、最上位から移ることを伝えること', () => {
    renderGantt();

    fireEvent.contextMenu(gridRow('2'));
    fireEvent.click(screen.getByText('親の下に入れる'));

    expect(screen.getByText(/最上位から、選んだ親の下へ移ります。/)).toBeTruthy();
  });

  it('「この親から外す」で、その場所のオカレンスを消すこと', () => {
    renderGantt();

    fireEvent.contextMenu(gridRow('2/7'));
    fireEvent.click(screen.getByText('この親（[2] 共通部品）から外す'));

    expect(actions.removeOccurrence).toHaveBeenCalledWith(2);
  });

  it('複数の場所にあるタスクを削除するときは、そのことを伝えて確認すること', async () => {
    const confirm = vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderGantt();

    fireEvent.contextMenu(gridRow('1/7'));
    fireEvent.click(screen.getByText('削除'));
    await act(async () => {});

    expect(confirm.mock.calls[0][0]).toContain('2か所に表示されています');
    expect(actions.trashTask).toHaveBeenCalledWith(7);
  });
});

describe('タスクのバーのドラッグ', () => {
  const bar = (taskId: number) => document.querySelector(`.cg-bar[data-task-id="${taskId}"]`) as HTMLElement;

  it('バーを動かすと、そのタスクの日程を保存すること', async () => {
    renderGantt();

    await drag(bar(7), PX_PER_DAY);

    expect(actions.updateTask).toHaveBeenCalledWith(7, {
      start_date: '2026-11-25 00:00:00',
      end_date: '2026-11-27 00:00:00',
    });
  });

  it('開始側のつまみでは開始日だけを変えること', async () => {
    renderGantt();

    await drag(bar(7).querySelector('.cg-resize.start') as HTMLElement, -PX_PER_DAY);

    expect(actions.updateTask).toHaveBeenCalledWith(7, {
      start_date: '2026-11-23 00:00:00',
      end_date: '2026-11-26 00:00:00',
    });
  });

  it('進捗のつまみで、バーの幅に対する割合だけ進捗を変えること', async () => {
    renderGantt();

    // 2日（60px）のバーで 30px 動かすと 50%
    await drag(bar(7).querySelector('.cg-progress-handle') as HTMLElement, PX_PER_DAY);

    expect(actions.updateTask).toHaveBeenCalledWith(7, { progress: 0.5 });
  });

  it('マイルストーンには期間と進捗のつまみを出さないこと', () => {
    renderGantt({ tasks: [...tasks, makeTask(8, { kind_task: 3, text: '出荷' })] });

    expect(bar(8).querySelector('.cg-resize')).toBeNull();
    expect(bar(8).querySelector('.cg-progress-handle')).toBeNull();
    expect(bar(8).querySelectorAll('.cg-link-handle')).toHaveLength(2);
  });
});

describe('複数選択したバーのまとめての移動', () => {
  const bar = (taskId: number) => document.querySelector(`.cg-bar[data-task-id="${taskId}"]`) as HTMLElement;
  const timelineRow = (key: string) => document.querySelector(`.cg-timeline [data-row-key="${key}"]`) as HTMLElement;
  /** タスクリストの行を Ctrl+クリックで選び足す（最初の行はふつうのクリック） */
  const selectRows = (...keys: string[]) => {
    keys.forEach((key, index) => fireEvent.click(gridRow(key), { ctrlKey: index > 0 }));
  };
  const barLeft = (taskId: number) => parseFloat(bar(taskId).style.left);

  it('選択中の行のバーをつかんで動かすと、選択中のタスク・工程行をすべて同じ日数だけ動かすこと', async () => {
    renderGantt();
    selectRows('1/7', '2', '1/3');

    await drag(bar(7), 2 * PX_PER_DAY);

    expect(actions.updateTask).toHaveBeenCalledWith(7, { start_date: '2026-11-26 00:00:00', end_date: '2026-11-28 00:00:00' });
    expect(actions.updateTask).toHaveBeenCalledWith(2, { start_date: '2026-11-26 00:00:00', end_date: '2026-11-28 00:00:00' });
    expect(actions.shiftProcessRow).toHaveBeenCalledWith(3, 2);
    expect(actions.updateTask).toHaveBeenCalledTimes(2);
    expect(actions.shiftProcessRow).toHaveBeenCalledTimes(1);
  });

  it('ドラッグ中は、選択中のバーをすべて動かして見せること', () => {
    renderGantt();
    selectRows('1/7', '2');
    const before = { seven: barLeft(7), two: barLeft(2), one: barLeft(1) };

    fireEvent.pointerDown(bar(7), { clientX: 100, button: 0 });
    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: 100 + 3 * PX_PER_DAY }));
    });

    expect(barLeft(7) - before.seven).toBe(3 * PX_PER_DAY);
    expect(barLeft(2) - before.two).toBe(3 * PX_PER_DAY);
    expect(barLeft(1)).toBe(before.one); // 選んでいないものは動かさない
  });

  it('動かしたあとのクリックで、選択が1行に戻らないこと', async () => {
    renderGantt();
    selectRows('1/7', '2');

    await drag(bar(7), PX_PER_DAY);
    fireEvent.click(bar(7));

    expect(gridRow('1/7').classList.contains('selected')).toBe(true);
    expect(gridRow('2').classList.contains('selected')).toBe(true);
  });

  it('元に戻すと、まとめて動かしたものを1回ですべて戻すこと', async () => {
    renderGantt();
    selectRows('1/7', '2');
    await drag(bar(2), -PX_PER_DAY);
    actions.updateTask.mockClear();

    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true }));
    });
    await act(async () => {});

    // 偽の actions は state を変えないので、戻す先は今の日程と同じになり送らない。代わりに記録された手順が1つであることを、やり直しで確かめる
    act(() => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'y', ctrlKey: true }));
    });
    await act(async () => {});
    expect(actions.updateTask).toHaveBeenCalledWith(7, { start_date: '2026-11-23 00:00:00', end_date: '2026-11-25 00:00:00' });
    expect(actions.updateTask).toHaveBeenCalledWith(2, { start_date: '2026-11-23 00:00:00', end_date: '2026-11-25 00:00:00' });
  });

  it('工程行の空いた所をつかんでも、選択中の行をまとめて動かすこと', async () => {
    renderGantt();
    selectRows('1/3', '1/7');

    await drag(timelineRow('1/3'), -PX_PER_DAY);

    expect(actions.shiftProcessRow).toHaveBeenCalledWith(3, -1);
    expect(actions.updateTask).toHaveBeenCalledWith(7, { start_date: '2026-11-23 00:00:00', end_date: '2026-11-25 00:00:00' });
  });

  it('同じタスクを2つの場所で選んでいても、1回だけ動かすこと', async () => {
    renderGantt();
    selectRows('1/7', '2/7');

    await drag(bar(7), PX_PER_DAY);

    expect(actions.updateTask).toHaveBeenCalledTimes(1);
  });

  it('端のつまみ・選択の外のバーは、そのタスクだけを変えること', async () => {
    renderGantt();
    selectRows('1/7', '2');

    await drag(bar(7).querySelector('.cg-resize.end') as HTMLElement, PX_PER_DAY);
    expect(actions.updateTask).toHaveBeenCalledTimes(1);
    expect(actions.updateTask).toHaveBeenLastCalledWith(7, { start_date: '2026-11-24 00:00:00', end_date: '2026-11-27 00:00:00' });

    await drag(bar(1), PX_PER_DAY);
    expect(actions.updateTask).toHaveBeenCalledTimes(2);
    expect(actions.updateTask).toHaveBeenLastCalledWith(1, { start_date: '2026-11-25 00:00:00', end_date: '2026-11-27 00:00:00' });
  });
});

describe('リンク', () => {
  const links = [
    { id: 1, source: 1, target: 2, type: 0 as const },
    { id: 2, source: 7, target: 2, type: 0 as const },
    { id: 3, source: 4, target: 5, type: 0 as const },
  ];

  it('リンクの矢印を描き、複数の場所にあるタスクからは場所ごとに引き、同じ工程行の工程同士は引かないこと', () => {
    renderGantt({ links });

    const drawn = [...document.querySelectorAll('.cg-link')].map((group) => (group as HTMLElement).dataset.linkId);
    expect(drawn.sort()).toEqual(['1', '2', '2']);
  });

  it('リンクをダブルクリックすると、確認してから消すこと', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    renderGantt({ links });

    fireEvent.doubleClick(document.querySelector('.cg-link[data-link-id="1"] .cg-link-hit') as Element);
    await act(async () => {});

    expect(window.confirm).toHaveBeenCalledWith(expect.stringContaining('[1] 設計 → [2] 共通部品'));
    expect(actions.deleteLink).toHaveBeenCalledWith(1);
  });

  it('バーの端の丸から別のバーへドラッグすると、リンクを作ること', async () => {
    renderGantt({ links });
    const targetBar = document.querySelector('.cg-bar[data-task-id="1"]') as HTMLElement;
    // 落とした位置はバーの右半分（終了側）
    targetBar.getBoundingClientRect = () => ({ left: 0, width: 100, top: 0, height: 10 }) as DOMRect;
    document.elementFromPoint = vi.fn().mockReturnValue(targetBar);

    const handle = document.querySelector('.cg-bar[data-task-id="7"] .cg-link-handle.end') as HTMLElement;
    fireEvent.pointerDown(handle, { clientX: 10, clientY: 10, button: 0 });
    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { clientX: 60, clientY: 40 }));
    });
    expect(document.querySelector('.cg-link-draft')).not.toBeNull();
    await act(async () => {
      window.dispatchEvent(new PointerEvent('pointerup', { clientX: 80, clientY: 40 }));
    });

    expect(actions.createLink).toHaveBeenCalledWith({ source: 7, target: 1, type: 2 }); // 終了 → 終了（FF）
    expect(document.querySelector('.cg-link-draft')).toBeNull();
  });

  it('同じバーや、すでにある同じリンクは作らないこと', async () => {
    renderGantt({ links });
    const sourceBar = document.querySelector('.cg-bar[data-task-id="1"]') as HTMLElement;
    const targetBar = document.querySelector('.cg-bar[data-task-id="2"]') as HTMLElement;
    targetBar.getBoundingClientRect = () => ({ left: 100, width: 100, top: 0, height: 10 }) as DOMRect;

    for (const [element, clientX] of [[sourceBar, 50], [targetBar, 110]] as const) {
      document.elementFromPoint = vi.fn().mockReturnValue(element);
      fireEvent.pointerDown(sourceBar.querySelector('.cg-link-handle.end') as HTMLElement, { clientX: 0, button: 0 });
      await act(async () => {
        window.dispatchEvent(new PointerEvent('pointerup', { clientX }));
      });
    }

    expect(actions.createLink).not.toHaveBeenCalled(); // 1 → 2 の FS はもうある
  });
});

describe('編集画面の開始日・期間', () => {
  const openEditorFor = (rowKey: string) => fireEvent.doubleClick(gridRow(rowKey));
  const field = (label: string) => screen.getByLabelText(label) as HTMLInputElement;
  const save = () => act(async () => {
    fireEvent.click(screen.getByText('保存'));
  });

  it('ずらす日数を入れると、開始日をその日数だけ動かした日にし、期間を保ったまま保存すること', async () => {
    renderGantt();
    openEditorFor('1/7');
    // ボルトは 11/24 から 2日
    expect(field('開始日').value).toBe('2026-11-24');
    expect(field('ずらす日数').value).toBe('');
    expect(field('期間（日）').value).toBe('2');

    fireEvent.change(field('ずらす日数'), { target: { value: '365' } });
    expect(field('開始日').value).toBe('2027-11-24');
    expect(screen.getByText('2027-11-24（水）')).toBeTruthy();
    expect(screen.getByText('365日後')).toBeTruthy();
    expect(screen.getByText('最終日 2027-11-25（木）')).toBeTruthy();
    await save();

    expect(actions.updateTask).toHaveBeenCalledWith(7, { start_date: '2027-11-24 00:00:00', end_date: '2027-11-26 00:00:00' });
  });

  it('開始日に日付を入れると、ずらす日数に今の開始日との差を出すこと', () => {
    renderGantt();
    openEditorFor('1/7');

    fireEvent.change(field('開始日'), { target: { value: '2026-11-17' } });
    expect(field('ずらす日数').value).toBe('-7');
    expect(screen.getByText('7日前')).toBeTruthy();
    fireEvent.change(field('ずらす日数'), { target: { value: '' } });
    expect(field('開始日').value).toBe('2026-11-24');
  });

  it('期間を変えると、開始日 + 期間を終了日にすること', async () => {
    renderGantt();
    openEditorFor('1/7');

    fireEvent.change(field('期間（日）'), { target: { value: '5' } });
    await save();

    expect(actions.updateTask).toHaveBeenCalledWith(7, { start_date: '2026-11-24 00:00:00', end_date: '2026-11-29 00:00:00' });
  });

  it('読めない開始日・ずらす日数、1より小さい期間は、知らせて保存しないこと', async () => {
    const alert = vi.spyOn(window, 'alert').mockImplementation(() => {});
    renderGantt();
    openEditorFor('1/7');

    fireEvent.change(field('開始日'), { target: { value: 'あいう' } });
    expect(screen.getByText(/日付として読めません/)).toBeTruthy();
    await save();
    fireEvent.change(field('開始日'), { target: { value: '2026-11-24' } });
    fireEvent.change(field('ずらす日数'), { target: { value: '1/5' } });
    expect(screen.getByText(/日数を整数で入れてください/)).toBeTruthy();
    await save();
    fireEvent.change(field('ずらす日数'), { target: { value: '' } });
    fireEvent.change(field('期間（日）'), { target: { value: '0' } });
    expect(screen.getByText('1以上の日数を入れてください')).toBeTruthy();
    await save();

    expect(alert).toHaveBeenCalledTimes(3);
    expect(actions.updateTask).not.toHaveBeenCalled();
  });

  it('工程の期間は、工程の日程の変更として保存すること（後ろの工程をずらすため）', async () => {
    renderGantt();
    fireEvent.contextMenu(step('サイン'));
    fireEvent.click(screen.getByText('編集'));
    // サインは 11/26 から 4日

    fireEvent.change(screen.getByLabelText('期間（日）'), { target: { value: '6' } });
    await save();

    expect(actions.scheduleProcessStep).toHaveBeenCalledWith(3, 5, {
      start_date: '2026-11-26 00:00:00',
      end_date: '2026-12-02 00:00:00',
    });
    expect(actions.updateTask).not.toHaveBeenCalled();
  });

  it('工程行は開始日だけで、動かすと未完了の工程をまとめて動かすこと', async () => {
    renderGantt();
    openEditorFor('1/3');
    expect(screen.queryByLabelText('期間（日）')).toBeNull();

    fireEvent.change(field('ずらす日数'), { target: { value: '7' } });
    await save();

    expect(actions.shiftProcessRow).toHaveBeenCalledWith(3, 7);
    expect(actions.updateTask).not.toHaveBeenCalled();
  });
});

describe('工程の順番', () => {
  const item = (text: string) =>
    [...document.querySelectorAll('.cg-step-order-item')].find((element) =>
      element.querySelector('.cg-step-order-name')?.textContent?.startsWith(text),
    ) as HTMLElement;
  const names = () => [...document.querySelectorAll('.cg-step-order-name')].map((element) => element.textContent);

  it('工程の右クリックから開き、↑↓ で並べ替えて保存すると、新しい順番で保存すること', async () => {
    renderGantt();
    fireEvent.contextMenu(step('サイン'));
    fireEvent.click(screen.getByText('工程の順番を変える…'));
    expect(names()).toEqual(['作成 ✓', 'サイン']);
    expect((screen.getByRole('button', { name: '保存' }) as HTMLButtonElement).disabled).toBe(true);

    fireEvent.click(screen.getByRole('button', { name: '「サイン」を上へ' }));
    expect(names()).toEqual(['サイン', '作成 ✓']);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '保存' }));
    });

    expect(actions.reorderProcessSteps).toHaveBeenCalledWith(3, [5, 4]);
    expect(screen.queryByRole('dialog', { name: '工程の順番' })).toBeNull();
  });

  it('一覧の工程をドラッグして並べ替えられ（落とす位置に線を出す）、元に戻すと元の順番に戻すこと', async () => {
    renderGantt();
    fireEvent.contextMenu(gridRow('1/3'));
    fireEvent.click(screen.getByText('工程の順番を変える…'));

    // 一覧の工程は上から 40px ずつ並んでいることにする（jsdom は配置を計算しない）
    document.querySelectorAll('.cg-step-order-item').forEach((element, index) => {
      vi.spyOn(element, 'getBoundingClientRect').mockReturnValue({ top: index * 40, height: 40 } as DOMRect);
    });
    // 作成をつかんで、サインの下半分（y = 65）で離す
    fireEvent.pointerDown(item('作成'), { button: 0, clientY: 20 });
    act(() => {
      window.dispatchEvent(new PointerEvent('pointermove', { clientY: 65 }));
    });
    expect(item('サイン').className).toContain('drop-after');
    act(() => {
      window.dispatchEvent(new PointerEvent('pointerup', { clientY: 65 }));
    });
    expect(names()).toEqual(['サイン', '作成 ✓']);
    await act(async () => {
      fireEvent.click(screen.getByRole('button', { name: '保存' }));
    });
    expect(actions.reorderProcessSteps).toHaveBeenLastCalledWith(3, [5, 4]);

    await act(async () => {
      window.dispatchEvent(new KeyboardEvent('keydown', { key: 'z', ctrlKey: true, bubbles: true }));
    });
    expect(actions.reorderProcessSteps).toHaveBeenLastCalledWith(3, [4, 5]);
  });

  it('工程行を開いて出した工程の行を、同じ工程行の中でドラッグすると、工程の順番の変更にすること', async () => {
    renderGantt({ stepRowsExpandable: true });
    fireEvent.click(gridRow('1/3').querySelector('.cg-toggle') as HTMLElement);
    const sign = gridRow('1/3/5');
    const top = (key: string) => Number(gridRow(key).style.top.replace('px', '')) || 0;
    const rowTop = top('1/3/4');
    await act(async () => {
      fireEvent.pointerDown(sign, { button: 0, clientY: top('1/3/5') + 10 });
      window.dispatchEvent(new PointerEvent('pointermove', { clientY: rowTop + 2 }));
      window.dispatchEvent(new PointerEvent('pointerup', { clientY: rowTop + 2 }));
    });

    expect(actions.reorderProcessSteps).toHaveBeenCalledWith(3, [5, 4]);
    expect(actions.movePlaces).not.toHaveBeenCalled();
  });
});
