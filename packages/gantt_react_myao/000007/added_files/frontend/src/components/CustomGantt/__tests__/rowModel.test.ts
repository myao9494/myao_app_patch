/**
 * 自作ガントチャートの行の組み立てのテスト（複数の親・工程行・絞り込み・展開）
 **/
import { afterEach, describe, expect, it } from 'vitest';
import { resetOwners, setOwners } from '../../../utils/ownerStore';
import { buildChildrenMap } from '../../../utils/filterUtils';
import { buildProcessRowStates } from '../../../utils/processRows';
import type { Occurrence, Task } from '../../../types/gantt';
import {
  assignLanes,
  buildOccurrenceTree,
  buildRowOffsets,
  buildRows,
  placePaths,
  stepBarColor,
  visibleRowRange,
  type BuildRowsOptions,
} from '../rowModel';

afterEach(resetOwners);

function makeTask(id: number, overrides: Partial<Task> = {}): Task {
  return {
    id,
    text: `T${id}`,
    start_date: '2026-11-02 00:00:00',
    end_date: '2026-11-03 00:00:00',
    duration: 1,
    progress: 0,
    parent: 0,
    kind_task: 1,
    owner_id: 0,
    sortorder: id,
    ...overrides,
  };
}

function occurrence(id: number, parentId: number, childId: number, overrides: Partial<Occurrence> = {}): Occurrence {
  return { id, parent_id: parentId, child_id: childId, sortorder: 0, find_no: null, note: null, is_primary: false, ...overrides };
}

function rowsOf(tasks: Task[], occurrences: Occurrence[] = [], options: Partial<BuildRowsOptions> = {}) {
  return buildRows(buildOccurrenceTree(tasks, occurrences), {
    visibleTaskIds: null,
    expandedOverrides: new Map(),
    defaultExpanded: null,
    processRowStates: buildProcessRowStates(tasks, buildChildrenMap(tasks)),
    ...options,
  });
}

describe('buildRows: 複数の親', () => {
  const tasks = [
    makeTask(1, { kind_task: 2, sortorder: 0 }),
    makeTask(2, { kind_task: 2, sortorder: 1 }),
    makeTask(3, { parent: 1, sortorder: 0 }),
    makeTask(4, { parent: 1, sortorder: 1 }),
  ];
  const occurrences = [
    occurrence(10, 1, 3, { is_primary: true, find_no: 'P-1' }),
    occurrence(11, 1, 4, { is_primary: true }),
    occurrence(12, 2, 3, { find_no: 'S-1', note: '2つ目の親から見たメモ' }),
  ];

  it('同じタスクをそれぞれの親の下に出し、行のキーは親からの道筋にすること', () => {
    const rows = rowsOf(tasks, occurrences);

    expect(rows.map((row) => row.key)).toEqual(['1', '1/3', '1/4', '2', '2/3']);
    expect(rows.map((row) => row.depth)).toEqual([0, 1, 1, 0, 1]);
    expect(rows[4].parentId).toBe(2);
  });

  it('置かれている場所の数と、その場所の番号・メモを持つこと', () => {
    const rows = rowsOf(tasks, occurrences);

    expect(rows[1]).toMatchObject({ placeCount: 2, occurrence: { find_no: 'P-1' } });
    expect(rows[4]).toMatchObject({ placeCount: 2, occurrence: { find_no: 'S-1', note: '2つ目の親から見たメモ' } });
    expect(rows[2].placeCount).toBe(1);
  });

  it('主の親は tasks.parent を正とし、古い主のオカレンスは無視すること', () => {
    // 画面で親を 1 → 2 に変えた直後（オカレンスはまだ取り直していない）
    const moved = tasks.map((task) => (task.id === 4 ? { ...task, parent: 2 } : task));
    const rows = rowsOf(moved, occurrences);

    expect(rows.map((row) => row.key)).toEqual(['1', '1/3', '2', '2/3', '2/4']);
  });

  it('消えたタスクを指すオカレンスは無視すること', () => {
    const rows = rowsOf(tasks, [...occurrences, occurrence(13, 99, 3), occurrence(14, 2, 98)]);

    expect(rows).toHaveLength(5);
  });

  it('並び順が同じなら、オカレンスIDの順にすること', () => {
    const rows = rowsOf(
      [makeTask(1, { kind_task: 2 }), makeTask(5, { parent: 1, sortorder: 0 }), makeTask(6, { sortorder: 9 })],
      [occurrence(30, 1, 5, { is_primary: true }), occurrence(20, 1, 6, { sortorder: 0 })],
    );

    expect(rows.map((row) => row.key)).toEqual(['1', '1/6', '1/5', '6']);
  });

  it('親子が循環していても止まること', () => {
    const rows = rowsOf(
      [makeTask(1, { kind_task: 2 }), makeTask(2, { kind_task: 2, parent: 1 })],
      [occurrence(1, 2, 1)],
    );

    // 道筋にすでにあるタスク（1 → 2 の下の 1）は出さない
    expect(rows.map((row) => row.key)).toEqual(['1', '1/2']);
  });
});

describe('buildRows: 展開と絞り込み', () => {
  const tasks = [
    makeTask(1, { kind_task: 2 }),
    makeTask(2, { parent: 1 }),
    makeTask(3, { kind_task: 2 }),
    makeTask(4, { parent: 3 }),
  ];

  it('既定は開き、折りたたんだ行の子は出さないこと', () => {
    const rows = rowsOf(tasks, [], { expandedOverrides: new Map([['3', false]]) });

    expect(rows.map((row) => row.key)).toEqual(['1', '1/2', '3']);
    expect(rows[2]).toMatchObject({ hasChildren: true, expanded: false });
  });

  it('場所ごとの開閉と、全展開/全折りたたみの既定に従うこと', () => {
    expect(rowsOf(tasks, [], { expandedOverrides: new Map([['1', false], ['3', true]]) }).map((row) => row.key))
      .toEqual(['1', '3', '3/4']);
    expect(rowsOf(tasks, [], { defaultExpanded: true }).map((row) => row.key)).toEqual(['1', '1/2', '3', '3/4']);
    expect(rowsOf(tasks, [], { defaultExpanded: false }).map((row) => row.key)).toEqual(['1', '3']);
  });

  it('絞り込みで親が消えても、条件に合う子は同じ深さで出すこと', () => {
    const rows = rowsOf(tasks, [], { visibleTaskIds: new Set([2]) });

    expect(rows.map((row) => [row.key, row.depth])).toEqual([['1/2', 1]]);
  });

  it('子がすべて絞り込みで消えたら、展開の印を出さないこと', () => {
    const rows = rowsOf(tasks, [], { visibleTaskIds: new Set([1]) });

    expect(rows[0].hasChildren).toBe(false);
  });

  it('プロジェクト検索では、検索したプロジェクトの下の場所と、その先祖の場所だけを出すこと', () => {
    // 2 は 1 が主の親で、3 の下にも置いてある。3 を検索したら、1 の下の 2 は出さない
    const placeOccurrences = [
      occurrence(10, 1, 2, { is_primary: true }),
      occurrence(11, 3, 2, { sortorder: 1 }),
      occurrence(12, 3, 4, { is_primary: true }),
    ];
    const rows = rowsOf(tasks, placeOccurrences, {
      visibleTaskIds: new Set([2, 3, 4]),
      defaultExpanded: true,
      projectMatch: (task) => task.id === 3,
    });

    expect(rows.map((row) => row.key)).toEqual(['3', '3/2', '3/4']);
  });
});

describe('buildRows: 工程行', () => {
  const tasks = [
    makeTask(1, { kind_task: 4, owner_id: 0 }),
    makeTask(2, { parent: 1, sortorder: 0, progress: 1, start_date: '2026-11-02 00:00:00', end_date: '2026-11-04 00:00:00' }),
    makeTask(3, { parent: 1, sortorder: 1, owner_id: 20, start_date: '2026-11-04 00:00:00', end_date: '2026-11-06 00:00:00' }),
    makeTask(4, { parent: 1, sortorder: 2, start_date: '2026-11-05 00:00:00', end_date: '2026-11-07 00:00:00' }),
  ];

  it('工程は工程行の行の中に並べ、既定では別の行にしないこと（全展開でも開かない）', () => {
    const rows = rowsOf(tasks);

    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ hasChildren: true, expanded: false });
    expect(rows[0].steps.map((step) => step.task.id)).toEqual([2, 3, 4]);
    expect(rowsOf(tasks, [], { defaultExpanded: true })).toHaveLength(1);
  });

  it('工程行を開くと、工程をふつうの行としても下に出すこと（選んで編集できるように）', () => {
    const rows = rowsOf(tasks, [], { expandedOverrides: new Map([['1', true]]) });

    expect(rows.map((row) => [row.key, row.depth])).toEqual([['1', 0], ['1/2', 1], ['1/3', 1], ['1/4', 1]]);
    // 工程行の行には、今までどおり工程をバーとして並べる
    expect(rows[0].steps.map((step) => step.task.id)).toEqual([2, 3, 4]);
  });

  it('工程行を開けないようにすると（設定）、▸ を出さず、開いた覚えがあっても工程を行に出さないこと', () => {
    const rows = rowsOf(tasks, [], { expandedOverrides: new Map([['1', true]]), stepRowsExpandable: false });

    expect(rows.map((row) => row.key)).toEqual(['1']);
    expect([rows[0].hasChildren, rows[0].expanded]).toEqual([false, false]);
    expect(rows[0].steps.map((step) => step.task.id)).toEqual([2, 3, 4]); // バーはそのまま並べる
  });

  it('完了した工程と今の担当の工程が分かること', () => {
    const [row] = rowsOf(tasks);

    expect(row.steps.map((step) => [step.done, step.current])).toEqual([[true, false], [false, true], [false, false]]);
  });

  it('期間が重なる工程は段を分け、行の段数を増やすこと', () => {
    const [row] = rowsOf(tasks);

    expect(row.steps.map((step) => step.lane)).toEqual([0, 0, 1]);
    expect(row.laneCount).toBe(2);
  });

  it('主でない親として工程行の下に置いたタスクも、工程として行の中に並べること', () => {
    const shared = makeTask(9, { parent: 0, sortorder: 0, start_date: '2026-11-10 00:00:00', end_date: '2026-11-11 00:00:00' });
    const occurrences = [{ id: 30, parent_id: 1, child_id: 9, sortorder: 5, find_no: null, note: null, is_primary: false }];
    const [row] = rowsOf([...tasks, shared], occurrences).filter((candidate) => candidate.task.id === 1);

    expect(row.steps.map((step) => step.task.id)).toEqual([2, 3, 4, 9]);
  });

  it('工程行が絞り込みで消えたら、工程も出さないこと', () => {
    expect(rowsOf(tasks, [], { visibleTaskIds: new Set([2, 3, 4]) })).toEqual([]);
  });
});

describe('assignLanes', () => {
  it('前の工程の終了日と同じ日に始まる工程は同じ段に置くこと', () => {
    const steps = [
      makeTask(1, { start_date: '2026-11-02 00:00:00', end_date: '2026-11-04 00:00:00' }),
      makeTask(2, { start_date: '2026-11-04 00:00:00', end_date: '2026-11-05 00:00:00' }),
    ];

    expect(assignLanes(steps)).toEqual({ lanes: [0, 0], laneCount: 1 });
  });

  it('空いた段があれば上の段から使うこと', () => {
    const steps = [
      makeTask(1, { start_date: '2026-11-02 00:00:00', end_date: '2026-11-10 00:00:00' }),
      makeTask(2, { start_date: '2026-11-03 00:00:00', end_date: '2026-11-04 00:00:00' }),
      makeTask(3, { start_date: '2026-11-03 00:00:00', end_date: '2026-11-05 00:00:00' }),
      makeTask(4, { start_date: '2026-11-04 00:00:00', end_date: '2026-11-06 00:00:00' }),
    ];

    expect(assignLanes(steps)).toEqual({ lanes: [0, 1, 2, 1], laneCount: 3 });
  });

  it('工程がなくても1段にすること', () => {
    expect(assignLanes([])).toEqual({ lanes: [], laneCount: 1 });
  });
});

describe('buildRowOffsets / visibleRowRange', () => {
  const rows = rowsOf([
    makeTask(1),
    makeTask(2, { kind_task: 4 }),
    makeTask(3, { parent: 2, sortorder: 0 }),
    makeTask(4, { parent: 2, sortorder: 1 }),
    makeTask(5),
  ]);

  it('行の段数に合わせて高さを積むこと', () => {
    expect(buildRowOffsets(rows, 10)).toEqual([0, 10, 30, 40]);
  });

  it('縦の範囲にかかる行だけを返すこと', () => {
    const offsets = buildRowOffsets(rows, 10);

    expect(visibleRowRange(offsets, 0, 5)).toEqual([0, 1]);
    expect(visibleRowRange(offsets, 15, 31)).toEqual([1, 3]);
    expect(visibleRowRange(offsets, 100, 200)).toEqual([3, 3]);
  });
});

describe('stepBarColor', () => {
  it('バーの色、オーナーの色、既定の順で決めること', () => {
    setOwners([{ id: 20, label: 'サイン取', color: '#F0E68CCC', sortorder: 0 }]);

    expect(stepBarColor({ color: '#FF000070', owner_id: 20 })).toBe('#FF000070');
    expect(stepBarColor({ color: '', owner_id: 20 })).toBe('#F0E68CCC');
    expect(stepBarColor({ color: undefined, owner_id: 99 })).toBeUndefined();
  });
});

describe('placePaths', () => {
  it('親が複数の親を持つときも含めて、最上位からのすべての場所を返すこと', () => {
    // 3 は 1 と 2 の下、4 は 3 の下 → 4 の場所は 1/3/4 と 2/3/4
    const tasks = [
      makeTask(1, { kind_task: 2 }),
      makeTask(2, { kind_task: 2 }),
      makeTask(3, { parent: 1 }),
      makeTask(4, { parent: 3 }),
    ];
    const occurrences = [
      occurrence(10, 1, 3, { is_primary: true }),
      occurrence(11, 2, 3),
      occurrence(12, 3, 4, { is_primary: true }),
    ];
    const tree = buildOccurrenceTree(tasks, occurrences);

    expect(placePaths(tree, 4).map((path) => path.join('/')).sort()).toEqual(['1/3/4', '2/3/4']);
    expect(placePaths(tree, 1)).toEqual([[1]]);
  });

  it('場所が多すぎるときは30件までにすること', () => {
    // タスク 100 を、40 個のプロジェクトそれぞれの下に置く
    const parents = Array.from({ length: 40 }, (_, index) => makeTask(index + 1, { kind_task: 2 }));
    const shared = makeTask(100, { parent: 1 });
    const occurrences = parents.map((parent, index) => occurrence(200 + index, parent.id, 100, { is_primary: index === 0 }));
    const tree = buildOccurrenceTree([...parents, shared], occurrences);

    expect(placePaths(tree, 100)).toHaveLength(30);
  });
});
