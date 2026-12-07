import { describe, it, expect } from 'vitest';
import type { Task } from '../../types/gantt';
import { getMostRecentMonday, planAutoMove } from '../autoMoveTasks';

// 2026-03-18 は水曜日。直近の月曜日は 2026-03-16
const NOW = new Date(2026, 2, 18, 15, 30);

function task(overrides: Partial<Task>): Task {
  return {
    id: 1,
    text: 'Task',
    start_date: '2026-03-10 00:00:00',
    end_date: '2026-03-13 00:00:00',
    duration: 3,
    progress: 0,
    parent: 0,
    kind_task: 1,
    owner_id: 0,
    sortorder: 0,
    ...overrides,
  };
}

describe('getMostRecentMonday', () => {
  it('週の途中なら、その週の月曜日を返すこと', () => {
    expect(getMostRecentMonday(NOW)).toEqual(new Date(2026, 2, 16));
  });

  it('月曜日ならその日、日曜日なら6日前の月曜日を返すこと', () => {
    expect(getMostRecentMonday(new Date(2026, 2, 16, 9))).toEqual(new Date(2026, 2, 16));
    expect(getMostRecentMonday(new Date(2026, 2, 22))).toEqual(new Date(2026, 2, 16));
  });
});

describe('planAutoMove', () => {
  it('開始日が過去の未完了タスクを、期間を保ったまま今日開始にすること', () => {
    expect(planAutoMove([task({ id: 7 })], NOW)).toEqual([
      { id: 7, start_date: '2026-03-18 00:00:00', end_date: '2026-03-21 00:00:00' },
    ]);
  });

  it('開始日が過去の未完了プロジェクトを、直近の月曜日開始にすること', () => {
    const project = task({ id: 8, kind_task: 2, duration: 10 });

    expect(planAutoMove([project], NOW)).toEqual([
      { id: 8, start_date: '2026-03-16 00:00:00', end_date: '2026-03-26 00:00:00' },
    ]);
  });

  it('完了済み・固定・マイルストーン・未来開始のタスクは動かさないこと', () => {
    const untouched = [
      task({ id: 1, progress: 1 }),
      task({ id: 2, is_pinned: true }),
      task({ id: 3, kind_task: 3 }),
      task({ id: 4, start_date: '2026-03-19 00:00:00' }),
    ];

    expect(planAutoMove(untouched, NOW)).toEqual([]);
  });

  it('既に移動先の日付で始まっているものは対象にしないこと', () => {
    const alreadyThere = [
      task({ id: 1, start_date: '2026-03-18 09:00:00' }),
      task({ id: 2, kind_task: 2, start_date: '2026-03-16 00:00:00' }),
    ];

    expect(planAutoMove(alreadyThere, NOW)).toEqual([]);
  });

  describe('工程行（kind 4）', () => {
    // 2026-03-20（金）を休日にする
    const HOLIDAYS = ['2026-03-20'];
    const row = task({ id: 10, kind_task: 4, start_date: '2026-03-02 00:00:00', end_date: '2026-04-02 00:00:00' });
    const step = (overrides: Partial<Task>) => task({ parent: 10, ...overrides });

    it('今の担当の工程だけを今日へ動かし、重なる後ろの工程を稼働日の日数を保ってずらすこと', () => {
      const tasks = [
        row,
        step({ id: 11, sortorder: 0, progress: 1, start_date: '2026-03-02 00:00:00', end_date: '2026-03-05 00:00:00' }),
        // 火・水・木の3稼働日
        step({ id: 12, sortorder: 1, owner_id: 20, start_date: '2026-03-10 00:00:00', end_date: '2026-03-13 00:00:00' }),
        // 月の1稼働日（今日より前に始まっているが、まだ順番が来ていないので単独では動かさない）
        step({ id: 13, sortorder: 2, start_date: '2026-03-16 00:00:00', end_date: '2026-03-17 00:00:00' }),
        // 重ならない後ろの工程は動かさない
        step({ id: 14, sortorder: 3, start_date: '2026-04-01 00:00:00', end_date: '2026-04-02 00:00:00' }),
      ];

      expect(planAutoMove(tasks, NOW, HOLIDAYS)).toEqual([
        // 水(18)・木(19)・（金20は休日）・月(23) の3稼働日
        { id: 12, start_date: '2026-03-18 00:00:00', end_date: '2026-03-24 00:00:00' },
        // 前の工程の終了日（火24）から1稼働日
        { id: 13, start_date: '2026-03-24 00:00:00', end_date: '2026-03-25 00:00:00' },
      ]);
    });

    it('今の担当の工程が固定・まだ先なら、工程行の中は動かさないこと', () => {
      const pinned = [
        row,
        step({ id: 12, sortorder: 0, is_pinned: true }),
        step({ id: 13, sortorder: 1, start_date: '2026-03-13 00:00:00', end_date: '2026-03-14 00:00:00' }),
      ];
      expect(planAutoMove(pinned, NOW, HOLIDAYS)).toEqual([]);

      const future = [row, step({ id: 12, sortorder: 0, start_date: '2026-03-19 00:00:00', end_date: '2026-03-20 00:00:00' })];
      expect(planAutoMove(future, NOW, HOLIDAYS)).toEqual([]);
    });

    it('バーを動かして前後が入れ替わっていたら、前に来た未完了の工程を今日へ動かすこと', () => {
      // 並びは 12 → 13 だが、13 のバーを 12 より前へ動かした
      const swapped = [
        row,
        step({ id: 12, sortorder: 0, start_date: '2026-03-30 00:00:00', end_date: '2026-03-31 00:00:00' }),
        step({ id: 13, sortorder: 1, start_date: '2026-03-10 00:00:00', end_date: '2026-03-11 00:00:00' }),
      ];
      expect(planAutoMove(swapped, NOW, HOLIDAYS)).toEqual([
        { id: 13, start_date: '2026-03-18 00:00:00', end_date: '2026-03-19 00:00:00' },
      ]);
    });

    it('工程がすべて完了した工程行は動かさないこと', () => {
      const done = [row, step({ id: 12, sortorder: 0, progress: 1 })];
      expect(planAutoMove(done, NOW, HOLIDAYS)).toEqual([]);
    });
  });

  it('今週の月曜より後に始まった進行中プロジェクトも月曜日へ戻すこと', () => {
    const project = task({ id: 9, kind_task: 2, start_date: '2026-03-17 00:00:00', duration: 0 });

    expect(planAutoMove([project], NOW)).toEqual([
      { id: 9, start_date: '2026-03-16 00:00:00', end_date: '2026-03-17 00:00:00' },
    ]);
  });
});
