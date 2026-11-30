/**
 * グリッド（UniverSheet）の Tasks シートの行。
 *
 * 行はタスクではなく「場所」（親子の関係）ごと。複数の親を持つタスクは、親ごとに1行ずつ出る。
 * 自作ガントチャートと同じ行の組み立て（CustomGantt/rowModel.ts）を、全部を開いた状態で使う。
 * 表なので、工程行の工程も1工程1行で出す（工程行の行の中にまとめない）。
 * タスクの項目は、どの行で変えても同じタスクを変える。番号とメモは、その行の親子の関係だけを変える。
 */
import type { Occurrence, Task } from '../../types/gantt';
import { buildOccurrenceTree, buildRows } from '../CustomGantt/rowModel';

export interface GridRow {
  /** 表示用のタスク（indent は階層の深さ、open は子があるか） */
  task: Task;
  /** その場所の親子の関係（最上位なら null） */
  occurrence: Occurrence | null;
  /** その場所の親（最上位は 0） */
  parentId: number;
}

/**
 * 表示するタスク（visibleTaskIds。null なら全部）の場所を、ツリーの順に並べる。
 * 親が絞り込みで消えても、条件に合う子は同じ深さで出す（ガントチャートと同じ）。
 */
export function buildGridRows(
  tasks: readonly Task[],
  occurrences: readonly Occurrence[],
  visibleTaskIds: ReadonlySet<number> | null,
  /** プロジェクト検索に合うタスク（buildRows の projectMatch） */
  projectMatch: ((task: Task) => boolean) | null = null,
): GridRow[] {
  const tree = buildOccurrenceTree(tasks, occurrences);
  const rows = buildRows(tree, {
    visibleTaskIds,
    projectMatch,
    expandedOverrides: new Map(),
    defaultExpanded: true,
    processRowStates: new Map(),
    foldProcessSteps: false,
  });
  return rows.map((row) => ({
    task: { ...row.task, indent: row.depth, open: row.hasChildren },
    occurrence: row.occurrence,
    parentId: row.parentId,
  }));
}
