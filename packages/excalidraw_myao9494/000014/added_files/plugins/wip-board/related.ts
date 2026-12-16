/**
 * 関連タスクの強調（自分の画面だけ。図面のデータは変えない）
 *
 * 付箋の右クリック「関連タスクを強調」か、フィルターの「関連タスク #」で 1 件のチケットを選ぶと、
 * そのチケットの親・兄弟（親の子のうち自分以外）・自分の子を Redmine から読み（/api/wip/relatives）、
 * ボードにあるそれらの付箋を役割ごとの色の枠で囲み、ほかのタスクを薄くする。
 * 親がボードに付箋として無いときは、画面上部の帯に親の番号と題名を出す（WipBoardPanel.tsx）。
 * フィルターで隠したタスクには覆いを重ねない。Excalidraw に依存しない（テストで読めるように）。
 */
import { centerOf } from './boardLayout';
import { isTask } from './taskSticky';
import { wipDataOf, type SceneElement, type WipTaskData } from './types';
import type { Region, ViewResult } from './viewFilter';

export interface IssueBrief {
  id: number;
  /** 読めなかった親は null */
  subject: string | null;
  url: string;
}

/** /api/wip/relatives の応答 */
export interface Relatives {
  issue: IssueBrief;
  parent: IssueBrief | null;
  siblings: IssueBrief[];
  children: IssueBrief[];
}

export type RelatedRole = 'self' | 'parent' | 'sibling' | 'child';

export const ROLE_LABELS: Record<RelatedRole, string> = {
  self: 'このタスク',
  parent: '親',
  sibling: '同じ親',
  child: '子',
};

export interface RelatedView {
  frames: (Region & { rectId: string; role: RelatedRole; label: string })[];
  /** 薄くするタスク */
  dims: (Region & { rectId: string })[];
  counts: {
    /** 親の子の数（自分を含む。親がなければ 0） */
    siblingsTotal: number;
    siblingsOnBoard: number;
    childrenTotal: number;
    childrenOnBoard: number;
    parentOnBoard: boolean;
  };
}

const DIM_PADDING = 14;

export const rolesOf = (relatives: Relatives): Map<number, RelatedRole> => {
  const roles = new Map<number, RelatedRole>();
  for (const child of relatives.children) roles.set(child.id, 'child');
  for (const sibling of relatives.siblings) roles.set(sibling.id, 'sibling');
  if (relatives.parent) roles.set(relatives.parent.id, 'parent');
  roles.set(relatives.issue.id, 'self');
  return roles;
};

/** hidden: フィルターで隠している（覆いを重ねている）付箋の要素 ID */
export const computeRelated = (
  elements: readonly SceneElement[],
  relatives: Relatives,
  hidden: ReadonlySet<string>,
): RelatedView => {
  const roles = rolesOf(relatives);
  const frames: RelatedView['frames'] = [];
  const dims: RelatedView['dims'] = [];
  const onBoard = new Set<number>();
  for (const el of elements) {
    if (!isTask(el)) continue;
    const { redmineId } = wipDataOf(el) as WipTaskData;
    const role = redmineId === null ? undefined : roles.get(redmineId);
    if (role && redmineId !== null) onBoard.add(redmineId);
    if (hidden.has(el.id)) continue;
    if (role) {
      frames.push({ x: el.x, y: el.y, width: el.width, height: el.height, rectId: el.id, role, label: ROLE_LABELS[role] });
    } else {
      dims.push({
        x: el.x - DIM_PADDING,
        y: el.y - DIM_PADDING,
        width: el.width + DIM_PADDING * 2,
        height: el.height + DIM_PADDING * 2,
        rectId: el.id,
      });
    }
  }
  const family = relatives.parent ? [relatives.issue, ...relatives.siblings] : [];
  return {
    frames,
    dims,
    counts: {
      siblingsTotal: family.length,
      siblingsOnBoard: family.filter((issue) => onBoard.has(issue.id)).length,
      childrenTotal: relatives.children.length,
      childrenOnBoard: relatives.children.filter((issue) => onBoard.has(issue.id)).length,
      parentOnBoard: !!relatives.parent && onBoard.has(relatives.parent.id),
    },
  };
};

/** フィルターで隠している（覆いを重ねている）付箋の要素 ID: 隠したタスクと、非表示にした人の段の中のタスク */
export const hiddenTaskIdsOf = (elements: readonly SceneElement[], view: Pick<ViewResult, 'taskMasks' | 'laneMasks'>) => {
  const hidden = new Set(view.taskMasks.map((mask) => mask.rectId));
  for (const el of elements) {
    if (!isTask(el)) continue;
    const { x, y } = centerOf(el);
    if (view.laneMasks.some((lane) => x >= lane.x && x <= lane.x + lane.width && y >= lane.y && y <= lane.y + lane.height)) {
      hidden.add(el.id);
    }
  }
  return hidden;
};
