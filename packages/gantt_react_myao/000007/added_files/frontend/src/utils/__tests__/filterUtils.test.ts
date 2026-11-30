/**
 * @vitest-environment jsdom
 * フィルタユーティリティ関数のテスト
 * 事前計算によるO(n)フィルタリングの正当性を検証する
 */
import { afterEach, beforeEach, describe, it, expect, vi } from 'vitest';
import type { Occurrence, Task, TaskFilter } from '../../types/gantt';
import {
  buildChildrenMap,
  buildDescendantMatchMap,
  buildAncestorMatchMap,
  buildTaskFilterIndexes,
  computeVisibleTaskIds,
  taskTiming,
} from '../filterUtils';

// テスト用のタスク生成ヘルパー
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

/**
 * テスト用ツリー構造:
 *
 *   Project A (id:1, parent:0, kind:2)
 *   ├── Task B (id:2, parent:1, kind:1)
 *   ├── Project C (id:3, parent:1, kind:2)
 *   │   └── Task D (id:4, parent:3, kind:1)
 *   └── Task E (id:5, parent:1, kind:1)
 *   Task F (id:6, parent:0, kind:1)
 */
const sampleTasks: Task[] = [
  makeTask({ id: 1, text: 'Project A', parent: 0, kind_task: 2, sortorder: 1 }),
  makeTask({ id: 2, text: 'Task B', parent: 1, kind_task: 1, sortorder: 1 }),
  makeTask({ id: 3, text: 'Project C', parent: 1, kind_task: 2, sortorder: 2 }),
  makeTask({ id: 4, text: 'Task D', parent: 3, kind_task: 1, sortorder: 1 }),
  makeTask({ id: 5, text: 'Task E', parent: 1, kind_task: 1, sortorder: 3 }),
  makeTask({ id: 6, text: 'Task F', parent: 0, kind_task: 1, sortorder: 2 }),
];

describe('buildChildrenMap', () => {
  it('親ID→子タスク配列のMapを正しく構築すること', () => {
    const map = buildChildrenMap(sampleTasks);

    // ルート（parent=0）の子
    const rootChildren = map.get(0);
    expect(rootChildren).toBeDefined();
    expect(rootChildren!.map(t => t.id)).toEqual([1, 6]);

    // Project A (id:1) の子
    const projectAChildren = map.get(1);
    expect(projectAChildren).toBeDefined();
    expect(projectAChildren!.map(t => t.id)).toEqual([2, 3, 5]);

    // Project C (id:3) の子
    const projectCChildren = map.get(3);
    expect(projectCChildren).toBeDefined();
    expect(projectCChildren!.map(t => t.id)).toEqual([4]);

    // リーフタスクには子がない
    expect(map.has(2)).toBe(false);
    expect(map.has(4)).toBe(false);
  });

  it('空配列の場合、空Mapを返すこと', () => {
    const map = buildChildrenMap([]);
    expect(map.size).toBe(0);
  });
});

describe('buildDescendantMatchMap', () => {
  it('子孫にマッチするタスクがある場合、trueを返すこと', () => {
    const childrenMap = buildChildrenMap(sampleTasks);
    // "Task D" にマッチする条件
    const matchFn = (t: Task) => t.text.includes('Task D');
    const map = buildDescendantMatchMap(sampleTasks, childrenMap, matchFn);

    // Project C (id:3) は Task D を子に持つ → true
    expect(map.get(3)).toBe(true);
    // Project A (id:1) は Project C を子に持ち、その中に Task D がある → true
    expect(map.get(1)).toBe(true);
    // Task D 自身は子孫ではなく自分なので false
    expect(map.get(4)).toBeFalsy();
    // Task B, Task E, Task F は無関係 → false/undefined
    expect(map.get(2)).toBeFalsy();
    expect(map.get(5)).toBeFalsy();
    expect(map.get(6)).toBeFalsy();
  });

  it('マッチするタスクがない場合、全てfalsy', () => {
    const childrenMap = buildChildrenMap(sampleTasks);
    const matchFn = () => false;
    const map = buildDescendantMatchMap(sampleTasks, childrenMap, matchFn);

    for (const task of sampleTasks) {
      expect(map.get(task.id)).toBeFalsy();
    }
  });

  it('リーフタスクのみの場合、全てfalsy', () => {
    const leafTasks = [
      makeTask({ id: 10, text: 'Leaf 1', parent: 0 }),
      makeTask({ id: 11, text: 'Leaf 2', parent: 0 }),
    ];
    const childrenMap = buildChildrenMap(leafTasks);
    const matchFn = (t: Task) => t.text.includes('Leaf');
    const map = buildDescendantMatchMap(leafTasks, childrenMap, matchFn);

    expect(map.get(10)).toBeFalsy();
    expect(map.get(11)).toBeFalsy();
  });
});

describe('buildAncestorMatchMap', () => {
  it('先祖にマッチするタスクがある場合、trueを返すこと', () => {
    const taskMap = new Map(sampleTasks.map(t => [t.id, t]));
    // "Project A" にマッチする条件
    const matchFn = (t: Task) => t.kind_task === 2 && t.text.includes('Project A');
    const map = buildAncestorMatchMap(sampleTasks, taskMap, matchFn);

    // Task B (id:2) の先祖に Project A がある → true
    expect(map.get(2)).toBe(true);
    // Project C (id:3) の先祖に Project A がある → true
    expect(map.get(3)).toBe(true);
    // Task D (id:4) の先祖に Project C → Project A がある → true
    expect(map.get(4)).toBe(true);
    // Task E (id:5) の先祖に Project A がある → true
    expect(map.get(5)).toBe(true);
    // Project A 自身は先祖ではない → false
    expect(map.get(1)).toBeFalsy();
    // Task F (id:6) はルート直下 → false
    expect(map.get(6)).toBeFalsy();
  });

  it('マッチする先祖がない場合、全てfalsy', () => {
    const taskMap = new Map(sampleTasks.map(t => [t.id, t]));
    const matchFn = () => false;
    const map = buildAncestorMatchMap(sampleTasks, taskMap, matchFn);

    for (const task of sampleTasks) {
      expect(map.get(task.id)).toBeFalsy();
    }
  });

  it('メモ化が正しく動作すること（同じ先祖チェインを重複走査しない）', () => {
    const taskMap = new Map(sampleTasks.map(t => [t.id, t]));
    let callCount = 0;
    const matchFn = (t: Task) => {
      callCount++;
      return t.kind_task === 2 && t.text.includes('Project A');
    };

    buildAncestorMatchMap(sampleTasks, taskMap, matchFn);

    // メモ化により、各ユニークな先祖ノードは1回だけcheckされる
    // Project A(1), Project C(3) の2つの先祖候補 + Task B,D,E,F は直接の親チェック程度
    // 最大でもタスク数以下のコール数になるはず
    expect(callCount).toBeLessThanOrEqual(sampleTasks.length);
  });
});

describe('computeVisibleTaskIds', () => {
  it('showType=task では task だけを表示すること', () => {
    const visibleIds = computeVisibleTaskIds(sampleTasks, {
      showCompleted: true,
      showType: 'task',
      periodMode: 'all',
    });

    expect([...visibleIds].sort((a, b) => a - b)).toEqual([2, 4, 5, 6]);
  });

  it('searchProject 配下に絞りつつ祖先コンテキストを残すこと', () => {
    const visibleIds = computeVisibleTaskIds(sampleTasks, {
      showCompleted: true,
      showType: 'all',
      periodMode: 'all',
      searchProject: 'Project C',
    });

    expect([...visibleIds].sort((a, b) => a - b)).toEqual([1, 3, 4]);
  });

  it('searchProject にプロジェクトIDの番号を指定した場合でも検索に引っかかること', () => {
    const visibleIds = computeVisibleTaskIds(sampleTasks, {
      showCompleted: true,
      showType: 'all',
      periodMode: 'all',
      searchProject: '3', // Project C の id: 3
    });

    // Project C (id:3), その子 Task D (id:4), 祖先 Project A (id:1)
    expect([...visibleIds].sort((a, b) => a - b)).toEqual([1, 3, 4]);
  });

  it('searchText にタスクIDの番号を指定した場合でも検索に引っかかること', () => {
    const visibleIds = computeVisibleTaskIds(sampleTasks, {
      showCompleted: true,
      showType: 'all',
      periodMode: 'all',
      searchText: '4', // Task D の id: 4
    });

    // Task D (id:4) とその祖先 Project C (id:3), Project A (id:1)
    expect([...visibleIds].sort((a, b) => a - b)).toEqual([1, 3, 4]);
  });

  it('searchText にルートタスクIDの番号を指定した場合に該当タスクが表示されること', () => {
    const visibleIds = computeVisibleTaskIds(sampleTasks, {
      showCompleted: true,
      showType: 'all',
      periodMode: 'all',
      searchText: '6', // Task F の id: 6
    });

    expect([...visibleIds].sort((a, b) => a - b)).toEqual([6]);
  });

  it('pinnedMode=pinned では固定タスクだけを表示すること', () => {
    const pinnedTasks = [
      makeTask({ id: 1, text: 'Pinned Task', is_pinned: true }),
      makeTask({ id: 2, text: 'Normal Task', is_pinned: false }),
      makeTask({ id: 3, text: 'Also Pinned', is_pinned: true }),
    ];

    const visibleIds = computeVisibleTaskIds(pinnedTasks, {
      showCompleted: true,
      showType: 'all',
      pinnedMode: 'pinned',
      periodMode: 'all',
    });

    expect([...visibleIds].sort((a, b) => a - b)).toEqual([1, 3]);
  });

  it('pinnedMode=pinned では固定タスクの祖先も表示すること', () => {
    const pinnedTasks = [
      makeTask({ id: 1, text: 'Project A', parent: 0, kind_task: 2, is_pinned: false }),
      makeTask({ id: 2, text: 'Pinned Child', parent: 1, is_pinned: true }),
      makeTask({ id: 3, text: 'Normal Child', parent: 1, is_pinned: false }),
    ];

    const visibleIds = computeVisibleTaskIds(pinnedTasks, {
      showCompleted: true,
      showType: 'all',
      pinnedMode: 'pinned',
      periodMode: 'all',
    });

    expect([...visibleIds].sort((a, b) => a - b)).toEqual([1, 2]);
  });

  it('pinnedMode=unpinned では非固定タスクだけを表示すること', () => {
    const pinnedTasks = [
      makeTask({ id: 1, text: 'Pinned Task', is_pinned: true }),
      makeTask({ id: 2, text: 'Normal Task' }),
      makeTask({ id: 3, text: 'Also Pinned', is_pinned: true }),
    ];

    const visibleIds = computeVisibleTaskIds(pinnedTasks, {
      showCompleted: true,
      showType: 'all',
      pinnedMode: 'unpinned',
      periodMode: 'all',
    });

    expect([...visibleIds].sort((a, b) => a - b)).toEqual([2]);
  });

  it('searchText では一致ノードとその祖先だけを表示すること', () => {
    const visibleIds = computeVisibleTaskIds(sampleTasks, {
      showCompleted: true,
      showType: 'all',
      periodMode: 'all',
      searchText: 'Project A',
    });

    expect([...visibleIds].sort((a, b) => a - b)).toEqual([1]);
  });

  it('期間外の子しか持たない親は表示しないこと', () => {
    const today = new Date();
    const toDateString = (offsetDays: number) => {
      const date = new Date(today);
      date.setDate(date.getDate() + offsetDays);
      const yyyy = date.getFullYear();
      const mm = String(date.getMonth() + 1).padStart(2, '0');
      const dd = String(date.getDate()).padStart(2, '0');
      return `${yyyy}-${mm}-${dd} 00:00:00`;
    };

    const datedTasks: Task[] = [
      makeTask({ id: 1, text: 'Project A', parent: 0, kind_task: 2, start_date: toDateString(-10), end_date: toDateString(-9) }),
      makeTask({ id: 2, text: 'Future Task', parent: 1, start_date: toDateString(10), end_date: toDateString(11) }),
      makeTask({ id: 3, text: 'Current Task', parent: 1, start_date: toDateString(0), end_date: toDateString(1) }),
    ];

    const visibleIds = computeVisibleTaskIds(datedTasks, {
      showCompleted: true,
      showType: 'all',
      periodMode: 'limited',
      dateRangeStart: -1,
      dateRangeEnd: 1,
    });

    expect([...visibleIds].sort((a, b) => a - b)).toEqual([1, 3]);
  });
});

describe('synonym search', () => {
  it('同義語グループに含まれる単語で検索した際、グループ内の他の単語を含むタスクも表示すること', () => {
    const tasks: Task[] = [
      makeTask({ id: 1, text: 'PCのセットアップ' }),
      makeTask({ id: 2, text: 'パソコンの購入' }),
      makeTask({ id: 3, text: '会議' }),
    ];
    
    // 同義語グループ: PC, パソコン
    const synonymGroups = [['PC', 'パソコン']];
    
    // PCで検索 -> PC(id:1) と パソコン(id:2) がヒットするはず
    const visibleIds = computeVisibleTaskIds(tasks, {
      searchText: 'PC',
      showCompleted: true,
      showType: 'all',
      periodMode: 'all',
    }, undefined, synonymGroups);

    expect(visibleIds.has(1)).toBe(true);
    expect(visibleIds.has(2)).toBe(true);
    expect(visibleIds.has(3)).toBe(false);
  });

  it('複数語検索でも各語に対して同義語展開されること', () => {
    const tasks: Task[] = [
      makeTask({ id: 1, text: 'パソコンの購入メモ' }),
      makeTask({ id: 2, text: 'PCのセットアップ' }),
      makeTask({ id: 3, text: 'スマホの購入' }),
    ];

    const visibleIds = computeVisibleTaskIds(tasks, {
      searchText: 'PC 購入',
      showCompleted: true,
      showType: 'all',
      periodMode: 'all',
    }, undefined, [['PC', 'パソコン']]);

    expect(visibleIds.has(1)).toBe(true);
    expect(visibleIds.has(2)).toBe(false);
    expect(visibleIds.has(3)).toBe(false);
  });

  it('部分一致クエリでも同義語候補に展開されること', () => {
    const tasks: Task[] = [
      makeTask({ id: 1, text: 'パソコンの購入' }),
      makeTask({ id: 2, text: '会議メモ' }),
    ];

    const visibleIds = computeVisibleTaskIds(tasks, {
      searchText: 'pcの',
      showCompleted: true,
      showType: 'all',
      periodMode: 'all',
    }, undefined, [['PC', 'パソコン']]);

    expect(visibleIds.has(1)).toBe(true);
    expect(visibleIds.has(2)).toBe(false);
  });
});

describe('工程行（kind 4）の絞り込み', () => {
  /**
   *   図面A (id:1, 工程行)   今の担当 = サイン取（作成は完了済み）
   *   ├── 作成 (id:2, 自分, 完了)
   *   ├── サイン取 (id:3, サイン取)
   *   └── 手直し (id:4, 自分)
   *   自分のタスク (id:5)
   */
  const processTasks: Task[] = [
    makeTask({ id: 1, text: '図面A', kind_task: 4, sortorder: 0 }),
    makeTask({ id: 2, text: '作成', parent: 1, sortorder: 0, owner_id: 0, progress: 1 }),
    makeTask({ id: 3, text: 'サイン取', parent: 1, sortorder: 1, owner_id: 20 }),
    makeTask({ id: 4, text: '手直し', parent: 1, sortorder: 2, owner_id: 0 }),
    makeTask({ id: 5, text: '自分のタスク', sortorder: 1 }),
  ];
  const byOwner = (owner: string, tasks = processTasks) =>
    [...computeVisibleTaskIds(tasks, { showCompleted: true, showType: 'all', periodMode: 'all', owner })].sort();

  it('相手に回した工程行は、自分の工程が残っていても「自分」の一覧から工程ごと消えること', () => {
    expect(byOwner('自分')).toEqual([5]);
    expect(byOwner('サイン取')).toEqual([1, 2, 3, 4]);
  });

  it('工程を完了にすると、担当が次の工程のオーナーへ移ること', () => {
    const signed = processTasks.map((task) => (task.id === 3 ? { ...task, progress: 1 } : task));
    expect(byOwner('自分', signed)).toEqual([1, 2, 3, 4, 5]);
    expect(byOwner('サイン取', signed)).toEqual([]);
  });

  describe('完了工程表示（showDoneSteps）', () => {
    /**
     *   アーキテクチャ図 (id:10, 工程行。期間は 11/29〜12/18)
     *   ├── 下調べ (id:11, 完了。11/29〜12/1)   ← 今日（12/1）以前にあるのは、完了したこの工程だけ
     *   ├── 作図 (id:12, 12/3〜12/10)
     *   └── 確認 (id:13, 12/15〜12/18)
     */
    const rowTasks: Task[] = [
      makeTask({ id: 10, text: 'アーキテクチャ図', kind_task: 4, start_date: '2026-11-29 00:00:00', end_date: '2026-12-18 00:00:00' }),
      makeTask({ id: 11, text: '下調べ', parent: 10, sortorder: 0, progress: 1, start_date: '2026-11-29 00:00:00', end_date: '2026-12-01 00:00:00' }),
      makeTask({ id: 12, text: '作図', parent: 10, sortorder: 1, start_date: '2026-12-03 00:00:00', end_date: '2026-12-10 00:00:00' }),
      makeTask({ id: 13, text: '確認', parent: 10, sortorder: 2, start_date: '2026-12-15 00:00:00', end_date: '2026-12-18 00:00:00' }),
    ];
    const visibleIds = (filter: Partial<TaskFilter>) =>
      [...computeVisibleTaskIds(rowTasks, { showCompleted: false, showType: 'all', periodMode: 'before_today', ...filter })].sort();

    beforeEach(() => {
      vi.useFakeTimers({ toFake: ['Date'] });
      vi.setSystemTime(new Date(2026, 11, 1, 9));
    });
    afterEach(() => {
      vi.useRealTimers();
    });

    it('オフなら、今日以前に完了した工程しかない工程行は「今日以前」に出さないこと', () => {
      expect(visibleIds({})).toEqual([]);
      // 「完了も含む」でも、過ぎた完了工程で工程行を出さない
      expect(visibleIds({ showCompleted: true })).toEqual([]);
    });

    it('オンなら、完了した工程も数えて工程行を出すこと（今までどおり）', () => {
      expect(visibleIds({ showDoneSteps: true })).toEqual([10]);
      expect(visibleIds({ showDoneSteps: true, showCompleted: true })).toEqual([10, 11]);
    });

    it('期間指定でも、オフなら未完了の工程の期間（12/3〜12/18）で見ること', () => {
      // 11/28〜12/1 は完了した工程の期間にしか重ならない
      expect(visibleIds({ periodMode: 'limited', dateRangeStart: -3, dateRangeEnd: 0 })).toEqual([]);
      expect(visibleIds({ periodMode: 'limited', dateRangeStart: -3, dateRangeEnd: 0, showDoneSteps: true })).toEqual([10]);
      // 12/4〜12/6 は未完了の工程に重なる
      expect(visibleIds({ periodMode: 'limited', dateRangeStart: 3, dateRangeEnd: 5 })).toEqual([10, 12]);
    });

    it('全期間なら、オフでも完了した工程を「完了も含む」で出すこと', () => {
      expect(visibleIds({ periodMode: 'all', showCompleted: true })).toEqual([10, 11, 12, 13]);
    });
  });

  it('工程がすべて完了した工程行は、未完了だけの表示で消えること', () => {
    const allDone = processTasks.map((task) => (task.parent === 1 ? { ...task, progress: 1 } : task));
    const visible = computeVisibleTaskIds(allDone, { showCompleted: false, showType: 'all', periodMode: 'all' });
    expect([...visible].sort()).toEqual([5]);
  });

  it('種別の絞り込みでは工程行をタスクとして扱い、searchProject では工程をまとめる親として扱うこと', () => {
    // 工程行は工程を持つタスクなので「task」に入り、「pro」には入らない
    const tasksOnly = computeVisibleTaskIds(processTasks, { showCompleted: true, showType: 'task', periodMode: 'all' });
    expect(tasksOnly.has(1)).toBe(true);
    expect(tasksOnly.has(5)).toBe(true);
    const projects = computeVisibleTaskIds(processTasks, { showCompleted: true, showType: 'project', periodMode: 'all' });
    expect(projects.has(1)).toBe(false);

    const scoped = computeVisibleTaskIds(processTasks, {
      showCompleted: true, showType: 'all', periodMode: 'all', searchProject: '図面A',
    });
    expect([...scoped].sort()).toEqual([1, 2, 3, 4]);
  });

  it('名前を変えたオーナーでも絞り込めること（オーナー一覧を渡した場合）', () => {
    const owners = [
      { id: 0, label: '自分', color: null, sortorder: 0 },
      { id: 20, label: '上司', color: null, sortorder: 1 },
    ];
    const indexes = buildTaskFilterIndexes(processTasks, [], owners);
    const visible = computeVisibleTaskIds(processTasks, {
      showCompleted: true, showType: 'all', periodMode: 'all', owner: '上司',
    }, indexes);
    expect([...visible].sort()).toEqual([1, 2, 3, 4]);
  });
});

describe('複数の親（オカレンス）の絞り込み', () => {
  // 部品(3) は 設計(1) が主の親で、共通部品(2) の下にも置いてある
  const placeTasks: Task[] = [
    makeTask({ id: 1, text: '設計', kind_task: 2 }),
    makeTask({ id: 2, text: '共通部品', kind_task: 2, sortorder: 1 }),
    makeTask({ id: 3, text: 'ボルト', parent: 1 }),
    makeTask({ id: 4, text: 'ナット', parent: 2 }),
  ];
  const placeOccurrences: Occurrence[] = [
    { id: 1, parent_id: 1, child_id: 3, sortorder: 0, find_no: null, note: null, is_primary: true },
    { id: 2, parent_id: 2, child_id: 3, sortorder: 1, find_no: null, note: null, is_primary: false },
    { id: 3, parent_id: 2, child_id: 4, sortorder: 0, find_no: null, note: null, is_primary: true },
  ];
  const indexes = buildTaskFilterIndexes(placeTasks, [], undefined, placeOccurrences);

  it('検索に合う子の親は、主でない親も出すこと', () => {
    const visible = computeVisibleTaskIds(placeTasks, {
      showCompleted: true, showType: 'all', periodMode: 'all', searchText: 'ボルト',
    }, indexes);
    expect([...visible].sort()).toEqual([1, 2, 3]);
  });

  it('プロジェクト検索は、主でない親の下に置いた子も対象にすること', () => {
    const visible = computeVisibleTaskIds(placeTasks, {
      showCompleted: true, showType: 'all', periodMode: 'all', searchProject: '共通部品',
    }, indexes);
    expect([...visible].sort()).toEqual([2, 3, 4]);
  });

  it('オカレンスを渡さなければ、今までどおり主の親だけをたどること', () => {
    const visible = computeVisibleTaskIds(placeTasks, {
      showCompleted: true, showType: 'all', periodMode: 'all', searchText: 'ボルト',
    });
    expect([...visible].sort()).toEqual([1, 3]);
  });
});

describe('遅れ・人待ちの絞り込み（attention）', () => {
  // 今日は 2026-03-10
  const NOW = new Date(2026, 2, 10, 9, 0);
  const tasks: Task[] = [
    makeTask({ id: 1, text: '製品', kind_task: 2 }),
    // 工程行: 作成（完了）→ サイン（サイン取・3/2〜3/6、今の担当で遅れ）→ 修正
    makeTask({ id: 2, text: '図面A', kind_task: 4, parent: 1 }),
    makeTask({ id: 3, text: '作成', parent: 2, sortorder: 0, progress: 1, end_date: '2026-03-02 00:00:00' }),
    makeTask({ id: 4, text: 'サイン', parent: 2, sortorder: 1, owner_id: 20, start_date: '2026-03-02 00:00:00', end_date: '2026-03-07 00:00:00' }),
    makeTask({ id: 5, text: '修正', parent: 2, sortorder: 2, start_date: '2026-03-12 00:00:00', end_date: '2026-03-13 00:00:00' }),
    // 自分のタスク（遅れ 1日）
    makeTask({ id: 6, text: '見積', parent: 1, start_date: '2026-03-01 00:00:00', end_date: '2026-03-10 00:00:00' }),
    // 待ちのタスク（3/5 から 5日待ち、遅れなし）
    makeTask({ id: 7, text: '回答待ち', parent: 1, owner_id: 10, start_date: '2026-03-05 00:00:00', end_date: '2026-03-20 00:00:00' }),
    // 完了したもの・これから始まるもの
    makeTask({ id: 8, text: '済み', parent: 1, progress: 1, owner_id: 10, end_date: '2026-03-01 00:00:00' }),
    makeTask({ id: 9, text: '来月', parent: 1, owner_id: 10, start_date: '2026-04-01 00:00:00', end_date: '2026-04-02 00:00:00' }),
  ];
  const visible = (attention: 'overdue' | 'waiting') => {
    const indexes = buildTaskFilterIndexes(tasks);
    vi.useFakeTimers({ toFake: ['Date'] });
    vi.setSystemTime(NOW);
    try {
      return [...computeVisibleTaskIds(tasks, { showCompleted: true, showType: 'all', periodMode: 'all', attention }, indexes)].sort((a, b) => a - b);
    } finally {
      vi.useRealTimers();
    }
  };

  it('遅れは、予定の終わりを過ぎて完了していないもの（工程行は工程のどれかが遅れていれば）と、その親を出すこと', () => {
    expect(visible('overdue')).toEqual([1, 2, 4, 6]);
  });

  it('人待ちは、今の担当が自分以外で始まっているもの（工程行は今の担当の工程）と、その親を出すこと', () => {
    expect(visible('waiting')).toEqual([1, 2, 4, 7]);
  });

  it('日数は、工程行なら最も遅れている工程と今の担当の工程の待ちで数えること', () => {
    const indexes = buildTaskFilterIndexes(tasks);
    const byId = new Map(tasks.map((task) => [task.id, task]));
    expect(taskTiming(byId.get(2)!, indexes, NOW)).toEqual({ overdueDays: 4, waitingDays: 8 });
    expect(taskTiming(byId.get(5)!, indexes, NOW)).toEqual({ overdueDays: 0, waitingDays: 0 }); // まだ順番が来ていない工程
    expect(taskTiming(byId.get(7)!, indexes, NOW)).toEqual({ overdueDays: 0, waitingDays: 5 });
    expect(taskTiming(byId.get(1)!, indexes, NOW)).toEqual({ overdueDays: 0, waitingDays: 0 }); // プロジェクトは数えない
  });
});
