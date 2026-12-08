/**
 * 元に戻せる編集操作（コマンド）のテスト
 **/
import { beforeEach, describe, expect, it, vi } from 'vitest';
import type { Task } from '../../../types/gantt';
import { createGanttCommands, type CustomGanttActions } from '../ganttCommands';
import type { UndoCommand } from '../useUndoStack';

function makeTask(id: number, overrides: Partial<Task> = {}): Task {
  return {
    id, text: `T${id}`, start_date: '2026-11-24 00:00:00', end_date: '2026-11-26 00:00:00', duration: 2,
    progress: 0, parent: 0, kind_task: 1, owner_id: 0, sortorder: 0, ...overrides,
  };
}

let tasks: Task[];
let recorded: UndoCommand[];
let clear: ReturnType<typeof vi.fn<() => void>>;
let actions: { [K in keyof CustomGanttActions]: ReturnType<typeof vi.fn> };

function commands() {
  return createGanttCommands({
    actions: actions as unknown as CustomGanttActions,
    record: (command) => recorded.push(command),
    clear,
    getTasks: () => tasks,
  });
}

const change = (taskList: Task[]) => ({ tasks: taskList, links: [], deleted_task_ids: [], deleted_link_ids: [] });

beforeEach(() => {
  tasks = [
    makeTask(1, { kind_task: 4 }),
    makeTask(2, { parent: 1 }),
    makeTask(3, { parent: 1, start_date: '2026-11-26 00:00:00', end_date: '2026-11-27 00:00:00' }),
  ];
  recorded = [];
  clear = vi.fn<() => void>();
  actions = {
    updateTask: vi.fn().mockResolvedValue(true),
    createTask: vi.fn().mockResolvedValue(makeTask(10)),
    deleteTask: vi.fn().mockResolvedValue(true),
    trashTask: vi.fn().mockResolvedValueOnce(501).mockResolvedValueOnce(502).mockResolvedValue(503),
    restoreTrash: vi.fn().mockResolvedValue(true),
    cloneTask: vi.fn(),
    scheduleProcessStep: vi.fn().mockResolvedValue(change([])),
    shiftProcessRow: vi.fn().mockResolvedValue(change([])),
    insertProcessStep: vi.fn(),
    reorderProcessSteps: vi.fn(),
    deleteProcessStep: vi.fn().mockResolvedValue(change([])),
    trashProcessStep: vi.fn().mockResolvedValue({ ...change([]), trash_id: 600 }),
    addParent: vi.fn(),
    updateOccurrence: vi.fn().mockResolvedValue(true),
    removeOccurrence: vi.fn().mockResolvedValue(true),
    movePlaces: vi.fn().mockResolvedValue(true),
    placeTasks: vi.fn().mockResolvedValue([]),
    instantiateTemplate: vi.fn(),
    createLink: vi.fn(),
    updateLink: vi.fn().mockResolvedValue(true),
    deleteLink: vi.fn().mockResolvedValue(undefined),
  };
});

describe('createGanttCommands', () => {
  it('タスクの変更は、変えた項目の前の値に戻すこと', async () => {
    await commands().updateTask(2, { progress: 1, owner_id: 20 });

    expect(recorded).toHaveLength(1);
    await recorded[0].undo();
    expect(actions.updateTask).toHaveBeenLastCalledWith(2, { progress: 0, owner_id: 0 });
    await recorded[0].redo();
    expect(actions.updateTask).toHaveBeenLastCalledWith(2, { progress: 1, owner_id: 20 });
  });

  it('まとめての移動は1手にし、元に戻すと動かしたタスクと工程行の全工程を前の日程に書き戻すこと', async () => {
    tasks.push(makeTask(7), makeTask(8, { kind_task: 3, start_date: '2026-11-30 00:00:00', end_date: '2026-11-30 00:00:00' }));
    // 保存したら state も変わる偽の actions（元に戻すで送る値を確かめるため）
    actions.updateTask.mockImplementation(async (id: number, fields: Partial<Task>) => {
      tasks = tasks.map((task) => (task.id === id ? { ...task, ...fields } : task));
      return true;
    });
    actions.shiftProcessRow.mockImplementation(async () => {
      tasks = tasks.map((task) => (task.id === 2 || task.id === 3 ? { ...task, start_date: 'moved', end_date: 'moved' } : task));
      return change([]);
    });
    const row = { task: tasks[0], steps: [] } as never;

    const ok = await commands().moveTogether(
      [{ kind: 'task', task: tasks[3] }, { kind: 'task', task: tasks[4] }, { kind: 'row', row }],
      3,
      new Set(),
    );

    expect(ok).toBe(true);
    expect(actions.updateTask).toHaveBeenCalledWith(7, { start_date: '2026-11-27 00:00:00', end_date: '2026-11-29 00:00:00' });
    expect(actions.updateTask).toHaveBeenCalledWith(8, { start_date: '2026-12-03 00:00:00', end_date: '2026-12-03 00:00:00' });
    expect(actions.shiftProcessRow).toHaveBeenCalledWith(1, 3);
    expect(recorded).toHaveLength(1);

    actions.updateTask.mockClear();
    await recorded[0].undo();
    expect(actions.updateTask).toHaveBeenCalledWith(7, { start_date: '2026-11-24 00:00:00', end_date: '2026-11-26 00:00:00' });
    expect(actions.updateTask).toHaveBeenCalledWith(8, { start_date: '2026-11-30 00:00:00', end_date: '2026-11-30 00:00:00' });
    expect(actions.updateTask).toHaveBeenCalledWith(2, { start_date: '2026-11-24 00:00:00', end_date: '2026-11-26 00:00:00' });
    expect(actions.updateTask).toHaveBeenCalledWith(3, { start_date: '2026-11-26 00:00:00', end_date: '2026-11-27 00:00:00' });
  });

  it('まとめての移動で一部が失敗しても、動かせたものは元に戻せるよう記録すること', async () => {
    tasks.push(makeTask(7), makeTask(8));
    actions.updateTask.mockResolvedValueOnce(true).mockResolvedValueOnce(false);

    const ok = await commands().moveTogether([{ kind: 'task', task: tasks[3] }, { kind: 'task', task: tasks[4] }], 1, new Set());

    expect(ok).toBe(false);
    expect(recorded).toHaveLength(1);
  });

  it('保存に失敗したら記録しないこと', async () => {
    actions.updateTask.mockResolvedValue(false);

    await commands().updateTask(2, { progress: 1 });

    expect(recorded).toEqual([]);
  });

  it('工程の日程の変更は、工程行と全工程の前の日程に書き戻すこと', async () => {
    const ops = commands();
    await ops.scheduleStep(1, 2, { start_date: '2026-11-25 00:00:00', end_date: '2026-11-28 00:00:00' });
    // バックエンドが工程と後ろの工程をずらした
    tasks = tasks.map((task) =>
      task.id === 2 ? { ...task, start_date: '2026-11-25 00:00:00', end_date: '2026-11-28 00:00:00' }
        : task.id === 3 ? { ...task, start_date: '2026-11-30 00:00:00', end_date: '2026-12-01 00:00:00' }
          : task,
    );

    expect(await recorded[0].undo()).toBe(true);

    expect(actions.updateTask).toHaveBeenCalledTimes(2); // 変わった工程だけ
    expect(actions.updateTask).toHaveBeenCalledWith(2, { start_date: '2026-11-24 00:00:00', end_date: '2026-11-26 00:00:00' });
    expect(actions.updateTask).toHaveBeenCalledWith(3, { start_date: '2026-11-26 00:00:00', end_date: '2026-11-27 00:00:00' });
    await recorded[0].redo();
    expect(actions.scheduleProcessStep).toHaveBeenCalledTimes(2);
  });

  it('工程の追加を元に戻すと、追加した工程を消すこと。やり直すと新しいIDの工程を消すようになること', async () => {
    actions.insertProcessStep
      .mockResolvedValueOnce(change([...tasks, makeTask(20, { parent: 1 })]))
      .mockResolvedValueOnce(change([...tasks, makeTask(21, { parent: 1 })]));

    await commands().insertStep(1, { after_step_id: 2, text: '追加' });
    await recorded[0].undo();
    expect(actions.deleteProcessStep).toHaveBeenLastCalledWith(1, 20);

    await recorded[0].redo();
    await recorded[0].undo();
    expect(actions.deleteProcessStep).toHaveBeenLastCalledWith(1, 21);
  });

  it('タスクの削除はゴミ箱に入れ、元に戻すとゴミ箱から逆の順に戻し、やり直すともう一度消すこと', async () => {
    await commands().deleteTasks([2, 3, 99]);

    expect(actions.trashTask.mock.calls).toEqual([[2], [3]]); // 99 はもうない
    expect(recorded.map((command) => command.label)).toEqual(['削除']);
    expect(clear).not.toHaveBeenCalled();

    await recorded[0].undo();
    expect(actions.restoreTrash.mock.calls).toEqual([[502], [501]]);

    await recorded[0].redo();
    expect(actions.trashTask).toHaveBeenCalledTimes(4);
  });

  it('工程の削除もゴミ箱に入れ、元に戻すとゴミ箱から戻すこと', async () => {
    await commands().deleteStep(1, 3);

    expect(actions.trashProcessStep).toHaveBeenCalledWith(1, 3);
    expect(recorded.map((command) => command.label)).toEqual(['工程の削除']);
    await recorded[0].undo();
    expect(actions.restoreTrash).toHaveBeenCalledWith(600);
  });

  it('タスクの追加を元に戻すと消し、やり直すと同じIDで作り直すこと', async () => {
    await commands().createTask({ parent: 1, text: '新規' });

    await recorded[0].undo();
    expect(actions.deleteTask).toHaveBeenCalledWith(10);
    await recorded[0].redo();
    expect(actions.createTask).toHaveBeenLastCalledWith({ parent: 1, text: '新規', id: 10 });
  });

  it('複製は、前に作ったものの後ろへ順に作り、元に戻すと全部消すこと', async () => {
    actions.cloneTask.mockResolvedValueOnce(makeTask(30)).mockResolvedValueOnce(makeTask(31));

    const clones = await commands().cloneTasks([2, 3], 5);

    expect(clones.map((clone) => clone.id)).toEqual([30, 31]);
    expect(actions.cloneTask.mock.calls).toEqual([[2, 5], [3, 30]]);
    await recorded[0].undo();
    expect(actions.deleteTask.mock.calls).toEqual([[31], [30]]);
  });

  it('検索パネルからのコピーは、元に戻すと複製を消し、やり直すと置き直すこと', async () => {
    actions.placeTasks
      .mockResolvedValueOnce([{ task_id: 40, occurrence_id: 90 }, { task_id: 41, occurrence_id: 91 }])
      .mockResolvedValueOnce([{ task_id: 42, occurrence_id: 92 }, { task_id: 43, occurrence_id: 93 }]);

    await commands().placeTasks('copy', [2, 3], 1, null, 5);
    expect(actions.placeTasks).toHaveBeenLastCalledWith('copy', [2, 3], 1, null, 5);
    expect(recorded[0].label).toBe('コピーで配置');
    await recorded[0].undo();
    expect(actions.deleteTask.mock.calls).toEqual([[41], [40]]);
    await recorded[0].redo();
    await recorded[0].undo();
    expect(actions.deleteTask.mock.calls.slice(2)).toEqual([[43], [42]]);
    expect(actions.removeOccurrence).not.toHaveBeenCalled();
  });

  it('検索パネルからのリレーションは、元に戻すと置いた場所だけを外すこと', async () => {
    actions.placeTasks.mockResolvedValueOnce([{ task_id: 2, occurrence_id: 77 }]);

    await commands().placeTasks('relation', [2], 5, 6);
    expect(actions.placeTasks).toHaveBeenLastCalledWith('relation', [2], 5, 6, 0);
    await recorded[0].undo();
    expect(actions.removeOccurrence.mock.calls).toEqual([[77]]);
    expect(actions.deleteTask).not.toHaveBeenCalled();
  });

  it('置けなかったときは、元に戻す履歴に残さないこと', async () => {
    actions.placeTasks.mockResolvedValueOnce(null);
    expect(await commands().placeTasks('relation', [2], 5, null)).toBeNull();
    expect(recorded).toEqual([]);
  });

  it('リンクの作成は、やり直すたびに新しいIDを覚えること', async () => {
    actions.createLink
      .mockResolvedValueOnce({ id: 7, source: 2, target: 3, type: 0 })
      .mockResolvedValueOnce({ id: 8, source: 2, target: 3, type: 0 });

    await commands().createLink({ source: 2, target: 3, type: 0 });
    await recorded[0].undo();
    await recorded[0].redo();
    await recorded[0].undo();

    expect(actions.deleteLink.mock.calls).toEqual([[7], [8]]);
  });

  it('リンクの削除を元に戻すと作り直し、やり直すとその新しいリンクを消すこと', async () => {
    actions.createLink.mockResolvedValue({ id: 9, source: 2, target: 3, type: 1 });

    await commands().deleteLink({ id: 7, source: 2, target: 3, type: 1 });
    await recorded[0].undo();
    await recorded[0].redo();

    expect(actions.createLink).toHaveBeenCalledWith({ source: 2, target: 3, type: 1 });
    expect(actions.deleteLink.mock.calls).toEqual([[7], [9]]);
  });

  it('この親から外したのを元に戻すと、番号とメモを付けて同じ親の下に戻すこと', async () => {
    actions.addParent.mockResolvedValue({ id: 12, parent_id: 5, child_id: 2, sortorder: 3, find_no: '10', note: 'メモ', is_primary: false });

    await commands().removeOccurrence({ id: 4, parent_id: 5, child_id: 2, sortorder: 0, find_no: '10', note: 'メモ', is_primary: false });
    await recorded[0].undo();
    await recorded[0].redo();

    expect(actions.addParent).toHaveBeenCalledWith(2, 5, { find_no: '10', note: 'メモ' });
    expect(actions.removeOccurrence.mock.calls).toEqual([[4], [12]]);
  });

  it('行の移動を元に戻すと、1つずつ元の親の、元の次の子の前へ戻すこと', async () => {
    const moves = [
      { childId: 2, fromParentId: 1, nextSiblingId: 3 },
      { childId: 3, fromParentId: 1, nextSiblingId: null },
    ];

    await commands().movePlaces(moves, 5, null);
    await recorded[0].undo();

    expect(actions.movePlaces.mock.calls).toEqual([
      [[{ child_id: 2, from_parent_id: 1 }, { child_id: 3, from_parent_id: 1 }], 5, null],
      [[{ child_id: 3, from_parent_id: 5 }], 1, null],
      [[{ child_id: 2, from_parent_id: 5 }], 1, 3],
    ]);
  });

  it('編集画面の保存は、タスクと番号・メモを1手として戻すこと', async () => {
    const occurrence = { id: 4, parent_id: 5, child_id: 2, sortorder: 0, find_no: '1', note: null, is_primary: false };

    await commands().saveEdit(2, { text: '新しい名前' }, { current: occurrence, fields: { find_no: '2', note: null } });

    expect(recorded).toHaveLength(1);
    await recorded[0].undo();
    expect(actions.updateTask).toHaveBeenLastCalledWith(2, { text: 'T2' });
    expect(actions.updateOccurrence).toHaveBeenLastCalledWith(4, { find_no: '1', note: null });
  });
});
