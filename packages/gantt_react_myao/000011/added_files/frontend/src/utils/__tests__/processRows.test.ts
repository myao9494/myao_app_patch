/**
 * 工程行（kind_task = 4）の判定のテスト。
 * 今の担当は「完了していない最初の工程のオーナー」、工程がすべて完了したら工程行も完了。
 */
import { describe, expect, it } from 'vitest';
import type { Task } from '../../types/gantt';
import { buildChildrenMap } from '../filterUtils';
import { buildProcessRowStates, isProcessRow, processRowSteps, resolveProcessRowState, shiftTargets, stepTiming } from '../processRows';

function makeTask(overrides: Partial<Task>): Task {
  return {
    id: 0,
    text: '',
    start_date: '2026-01-01 00:00:00',
    end_date: '2026-01-02 00:00:00',
    duration: 1,
    progress: 0,
    parent: 0,
    kind_task: 1,
    owner_id: 0,
    sortorder: 0,
    ...overrides,
  };
}

const row = makeTask({ id: 1, text: '図面A', kind_task: 4, owner_id: 30 });

describe('resolveProcessRowState', () => {
  it('今の担当は、完了していない工程のうち、いちばん早く始まる工程のオーナーであること', () => {
    const steps = [
      makeTask({ id: 2, owner_id: 0, progress: 1, start_date: '2026-11-01 00:00:00', end_date: '2026-11-03 00:00:00' }),
      makeTask({ id: 3, owner_id: 20, start_date: '2026-11-04 00:00:00', end_date: '2026-11-07 00:00:00' }),
      makeTask({ id: 4, owner_id: 0, start_date: '2026-11-05 00:00:00', end_date: '2026-11-06 00:00:00' }),
    ];
    // 未完了の工程の期間は、完了した工程（id 2）を除いて求める（並び順ではなく日付で最初と最後）
    expect(resolveProcessRowState(row, steps)).toEqual({
      currentOwnerId: 20,
      currentStepId: 3,
      done: false,
      openPeriod: { start_date: '2026-11-04 00:00:00', end_date: '2026-11-07 00:00:00' },
    });
  });

  it('バーを動かして工程の前後が入れ替わったら、前に来た未完了の工程が今の工程になること', () => {
    // 並びは トイレ → 風呂 だが、風呂のバーをトイレより前へ動かした
    const steps = [
      makeTask({ id: 2, text: 'トイレ', owner_id: 20, start_date: '2026-12-09 00:00:00', end_date: '2026-12-11 00:00:00' }),
      makeTask({ id: 3, text: '風呂', owner_id: 10, start_date: '2026-12-07 00:00:00', end_date: '2026-12-09 00:00:00' }),
      makeTask({ id: 4, text: '部屋', owner_id: 0, start_date: '2026-12-15 00:00:00', end_date: '2026-12-16 00:00:00' }),
    ];
    expect(resolveProcessRowState(row, steps)).toMatchObject({ currentStepId: 3, currentOwnerId: 10 });
    // 前に来た工程が終わっていれば、その次に早い未完了の工程
    expect(resolveProcessRowState(row, [steps[0], { ...steps[1], progress: 1 }, steps[2]]).currentStepId).toBe(2);
    // 開始日が同じなら並び順で前のもの
    expect(resolveProcessRowState(row, [steps[0], { ...steps[1], start_date: steps[0].start_date }]).currentStepId).toBe(2);
  });

  it('工程がすべて完了したら、工程行も完了で、担当は工程行自身のオーナーであること', () => {
    const steps = [makeTask({ id: 2, owner_id: 0, progress: 1 }), makeTask({ id: 3, owner_id: 20, progress: 1 })];
    expect(resolveProcessRowState(row, steps)).toEqual({ currentOwnerId: 30, currentStepId: null, done: true, openPeriod: null });
  });

  it('工程がなければ、工程行自身の進捗とオーナーを使うこと', () => {
    expect(resolveProcessRowState(row, [])).toEqual({ currentOwnerId: 30, currentStepId: null, done: false, openPeriod: null });
    expect(resolveProcessRowState({ ...row, progress: 1 }, []).done).toBe(true);
  });
});

describe('buildProcessRowStates', () => {
  it('工程行だけについて、工程の並び順で状態を求めること', () => {
    const tasks = [
      row,
      makeTask({ id: 2, parent: 1, sortorder: 1, owner_id: 0 }),
      makeTask({ id: 3, parent: 1, sortorder: 0, owner_id: 20 }), // 並び順では先
      makeTask({ id: 9, kind_task: 2 }),
    ];
    const states = buildProcessRowStates(tasks, buildChildrenMap(tasks));
    expect([...states.keys()]).toEqual([1]);
    expect(states.get(1)?.currentOwnerId).toBe(20);
  });
  it('主でない親として工程行の下に置いたタスクも、並び順の位置の工程にすること', () => {
    const tasks = [
      row,
      makeTask({ id: 2, parent: 1, sortorder: 0, owner_id: 0, progress: 1 }),
      makeTask({ id: 3, parent: 1, sortorder: 2, owner_id: 20 }),
      makeTask({ id: 4, parent: 9, sortorder: 0, owner_id: 10 }), // 主の親は別のプロジェクト
      makeTask({ id: 9, kind_task: 2 }),
    ];
    const occurrences = [
      { id: 11, parent_id: 1, child_id: 2, sortorder: 0, find_no: null, note: null, is_primary: true },
      { id: 12, parent_id: 1, child_id: 3, sortorder: 2, find_no: null, note: null, is_primary: true },
      { id: 13, parent_id: 1, child_id: 4, sortorder: 1, find_no: null, note: null, is_primary: false },
    ];
    const childrenMap = buildChildrenMap(tasks);

    expect(processRowSteps(row, childrenMap, new Map(tasks.map((task) => [task.id, task])), occurrences).map((task) => task.id))
      .toEqual([2, 4, 3]);
    expect(buildProcessRowStates(tasks, childrenMap, occurrences).get(1)?.currentOwnerId).toBe(10);
  });
});

describe('shiftTargets', () => {
  it('完了した工程を除き、すべて完了なら全部を返すこと', () => {
    const done = { id: 1, progress: 1 };
    const open = { id: 2, progress: 0.5 };
    expect(shiftTargets([done, open])).toEqual([open]);
    expect(shiftTargets([done])).toEqual([done]);
    expect(shiftTargets([])).toEqual([]);
  });
});

describe('isProcessRow', () => {
  it('種別 4 だけが工程行であること', () => {
    expect(isProcessRow({ kind_task: 4 })).toBe(true);
    expect(isProcessRow({ kind_task: 2 })).toBe(false);
  });
});

describe('stepTiming', () => {
  const step = (overrides: Partial<Task>) =>
    makeTask({ start_date: '2026-11-24 00:00:00', end_date: '2026-11-28 00:00:00', owner_id: 20, ...overrides });
  const at = (day: number) => new Date(2026, 10, day, 15, 30);

  it('最終日（終了日の前日）までは遅れなし、終了日の当日から1日遅れと数えること', () => {
    expect(stepTiming(step({}), false, at(27)).overdueDays).toBe(0);
    expect(stepTiming(step({}), false, at(28)).overdueDays).toBe(1);
    expect(stepTiming(step({}), false, at(30)).overdueDays).toBe(3);
  });

  it('完了した工程は、遅れも待ちも出さないこと', () => {
    expect(stepTiming(step({ progress: 1 }), true, at(30))).toEqual({ overdueDays: 0, waitingDays: 0 });
  });

  it('待ちは、今の担当の工程で自分以外のときだけ、開始日の翌日から数えること', () => {
    expect(stepTiming(step({}), true, at(24)).waitingDays).toBe(0);
    expect(stepTiming(step({}), true, at(26)).waitingDays).toBe(2);
    expect(stepTiming(step({}), false, at(26)).waitingDays).toBe(0);
    expect(stepTiming(step({ owner_id: 0 }), true, at(26)).waitingDays).toBe(0);
  });
});
