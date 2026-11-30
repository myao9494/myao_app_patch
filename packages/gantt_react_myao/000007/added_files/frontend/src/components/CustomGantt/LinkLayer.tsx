/**
 * 自作ガントチャートのリンク（依存関係）の矢印。
 *
 * - 同じタスクが複数の場所（行）にあるときは、元の場所ごとに、いちばん近い行にある先の場所へ1本引く。
 * - 同じ工程行の工程同士のリンクは引かない（工程は並び順につながっているので、行の中に線が増えるだけになる）。
 * - 見えている行の範囲に元か先がかかるリンクだけを描く。
 * SVG は見えている範囲（viewBox）の大きさで置き、中身をずらして描く（タイムライン全体の大きさの SVG を作らないため。
 * 大きさ 0 の SVG からはみ出して描くと、画面の外にある SVG としてブラウザが描かないことがある）。
 */
import type { Link, Task } from '../../types/gantt';
import { linkPoints, sourceSide, targetSide, type LinkAnchor } from './linkGeometry';
import type { LinkDraft } from './useGanttEditing';

/** タスクが描かれている場所（行の番号・段） */
export interface BarPlacement {
  rowIndex: number;
  lane: number;
  /** その行のタスク（工程なら工程行のID） */
  rowTaskId: number;
}

interface LinkLayerProps {
  links: readonly Link[];
  placements: ReadonlyMap<number, BarPlacement[]>;
  taskMap: ReadonlyMap<number, Task>;
  offsets: readonly number[];
  rowHeight: number;
  /** 描く行の範囲 [firstRow, lastRow) */
  firstRow: number;
  lastRow: number;
  /** バーの横位置（ドラッグ中の見た目を含む。日付が不正なら null） */
  barPosition: (task: Task, rowTaskId: number) => { left: number; width: number } | null;
  draft: LinkDraft | null;
  /** SVG を置く範囲（タイムラインの座標） */
  viewBox: { left: number; top: number; width: number; height: number };
  onLinkDelete: (event: React.MouseEvent, link: Link) => void;
}

function nearest(placements: readonly BarPlacement[], rowIndex: number): BarPlacement {
  return placements.reduce((best, candidate) =>
    Math.abs(candidate.rowIndex - rowIndex) < Math.abs(best.rowIndex - rowIndex) ? candidate : best,
  );
}

export function LinkLayer({
  links,
  placements,
  taskMap,
  offsets,
  rowHeight,
  firstRow,
  lastRow,
  barPosition,
  draft,
  viewBox,
  onLinkDelete,
}: LinkLayerProps) {
  const anchorOf = (task: Task, placement: BarPlacement, side: 'start' | 'end'): LinkAnchor | null => {
    const position = barPosition(task, placement.rowTaskId);
    if (!position) return null;
    return {
      x: side === 'start' ? position.left : position.left + position.width,
      y: offsets[placement.rowIndex] + placement.lane * rowHeight + rowHeight / 2,
    };
  };

  const paths: { key: string; link: Link; points: string }[] = [];
  for (const link of links) {
    const source = taskMap.get(link.source);
    const target = taskMap.get(link.target);
    const sourcePlaces = placements.get(link.source);
    const targetPlaces = placements.get(link.target);
    if (!source || !target || !sourcePlaces || !targetPlaces) continue;

    for (const from of sourcePlaces) {
      const to = nearest(targetPlaces, from.rowIndex);
      const insideOneProcessRow = from.rowIndex === to.rowIndex && from.rowTaskId !== source.id && to.rowTaskId !== target.id;
      if (insideOneProcessRow) continue;
      const top = Math.min(from.rowIndex, to.rowIndex);
      const bottom = Math.max(from.rowIndex, to.rowIndex);
      if (bottom < firstRow || top >= lastRow) continue;

      const start = anchorOf(source, from, sourceSide(Number(link.type)));
      const end = anchorOf(target, to, targetSide(Number(link.type)));
      if (!start || !end) continue;
      paths.push({
        key: `${link.id}-${from.rowIndex}`,
        link,
        points: linkPoints(start, end, Number(link.type), rowHeight),
      });
    }
  }

  return (
    <svg
      className="cg-links"
      width={viewBox.width}
      height={viewBox.height}
      style={{ left: viewBox.left, top: viewBox.top }}
      aria-hidden="true"
    >
      <defs>
        <marker id="cg-arrow" viewBox="0 0 8 8" refX="7" refY="4" markerWidth="7" markerHeight="7" orient="auto">
          <path d="M0,0 L8,4 L0,8 z" className="cg-link-head" />
        </marker>
      </defs>
      <g transform={`translate(${-viewBox.left},${-viewBox.top})`}>
        {paths.map(({ key, link, points }) => (
          <g key={key} className="cg-link" data-link-id={link.id}>
            <polyline className="cg-link-line" points={points} markerEnd="url(#cg-arrow)" />
            <polyline
              className="cg-link-hit"
              points={points}
              onDoubleClick={(event) => onLinkDelete(event, link)}
              onContextMenu={(event) => onLinkDelete(event, link)}
            >
              <title>ダブルクリックでリンクを削除</title>
            </polyline>
          </g>
        ))}
        {draft && (
          <line className="cg-link-draft" x1={draft.from.x} y1={draft.from.y} x2={draft.to.x} y2={draft.to.y} />
        )}
      </g>
    </svg>
  );
}
