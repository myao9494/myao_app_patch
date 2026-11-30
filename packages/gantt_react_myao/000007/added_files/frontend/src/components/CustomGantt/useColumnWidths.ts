/**
 * タスクリストの列の幅（見出しの右端のドラッグ）。
 * 「Task name」は全体の幅（リスト幅）を、「No.」「owner」はその列と全体の幅を変える（ほかの列の幅は変えない）。
 * 「No.」「owner」の幅はブラウザーに覚える（gantt_columnWidths）。
 */
import { useRef, useState } from 'react';
import { useLocalStorage } from '../../hooks/useLocalStorage';

/** 列（並べ替え・幅を変えられる見出し） */
export type SortField = 'text' | 'id' | 'owner';

const DEFAULT_COLUMN_WIDTHS = { number: 44, owner: 60 };
const MIN_COLUMN_WIDTH = 24;
const MAX_COLUMN_WIDTH = 240;
/** タスクリスト全体の幅の範囲（ツールバーの幅の入力と同じ） */
const MIN_GRID_WIDTH = 200;
const MAX_GRID_WIDTH = 800;
const MIN_NAME_COLUMN_WIDTH = 80;

const clamp = (value: number, min: number, max: number) => Math.min(max, Math.max(min, value));
/** 覚えておいた幅が数でなければ既定、範囲の外なら範囲に収める */
const validWidth = (value: unknown, fallback: number) =>
  typeof value === 'number' && Number.isFinite(value) ? clamp(Math.round(value), MIN_COLUMN_WIDTH, MAX_COLUMN_WIDTH) : fallback;

export function useColumnWidths(gridWidth: number, onGridWidthChange: (width: number) => void) {
  const [storedColumnWidths, setColumnWidths] = useLocalStorage('gantt_columnWidths', DEFAULT_COLUMN_WIDTHS);
  const numberWidth = validWidth(storedColumnWidths?.number, DEFAULT_COLUMN_WIDTHS.number);
  const ownerWidth = validWidth(storedColumnWidths?.owner, DEFAULT_COLUMN_WIDTHS.owner);
  const [resizingField, setResizingField] = useState<SortField | null>(null);
  // ドラッグを離した直後の見出しのクリック（並べ替え）を無視する
  const suppressSortClickRef = useRef(false);

  const beginColumnResize = (event: React.PointerEvent, field: SortField) => {
    if (event.button !== 0) return;
    event.preventDefault();
    event.stopPropagation();
    const startX = event.clientX;
    const start = { grid: gridWidth, number: numberWidth, owner: ownerWidth };
    const gridFor = (fixedWidth: number, wanted: number) =>
      clamp(wanted, Math.max(MIN_GRID_WIDTH, fixedWidth + MIN_NAME_COLUMN_WIDTH), MAX_GRID_WIDTH);
    setResizingField(field);
    const handleMove = (moveEvent: PointerEvent) => {
      const dx = moveEvent.clientX - startX;
      if (field === 'text') {
        onGridWidthChange(gridFor(start.number + start.owner, start.grid + dx));
        return;
      }
      const key = field === 'id' ? 'number' : 'owner';
      const other = key === 'number' ? start.owner : start.number;
      const next = clamp(start[key] + dx, MIN_COLUMN_WIDTH, Math.min(MAX_COLUMN_WIDTH, MAX_GRID_WIDTH - MIN_NAME_COLUMN_WIDTH - other));
      setColumnWidths({ number: start.number, owner: start.owner, [key]: next });
      // 「Task name」の幅を保つよう、全体の幅も同じだけ変える
      onGridWidthChange(gridFor(next + other, start.grid + (next - start[key])));
    };
    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', handleUp);
      setResizingField(null);
      suppressSortClickRef.current = true;
      window.setTimeout(() => {
        suppressSortClickRef.current = false;
      }, 0);
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', handleUp);
  };

  return { numberWidth, ownerWidth, resizingField, beginColumnResize, suppressSortClickRef };
}
