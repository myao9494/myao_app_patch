/**
 * その場の整え（図面が変わるたびに、操作が終わってから行う）
 *
 * - 段を移したタスクを、その段の人の色に塗り直す（共通の段は共通の色。ボードの外は触らない）
 * - 段の名前の四角を、その人の今の色に塗り直す（設定で色を変えたら、名前の所も付箋といっしょに変わる）
 * - コピーしたタスク（要素 ID が wip-redmine-<ID> でないのに ID を持つもの）は、ID を外して未登録にする
 * - Done の列に入ったタスクに日時（doneAt）を付け、Done から出たら外す（設定の日数がたったら同期で片付ける）
 * - 今の列に入った日時（columnSince）を覚える。列を移ったら覚え直す（WIP・ペンディングの日数の札に使う）。
 *   覚える前からある WIP・ペンディングの付箋は、Redmine の更新日時から数える
 * - タスクの文字を読みやすい字（TASK_FONT_FAMILY）にそろえる（前の手書き風の字で作った付箋を直す）
 * - 始める時期の塗り: まだ始めていない（WIP・ペンディング・Done 以外の）タスクで、開始日が設定の日数（startSoonDays、既定 7）
 *   より先なら斜線（hachure）にし、それ以外はベタ塗りにする。日がたてば塗りも変わる（パネルが 1 分ごとに整え直す）。
 *   ボードの外のタスクは触らない。破線の枠（Redmine 未登録）とは別の印
 * 直すものがなければ null を返す（図面を書き換えない。onChange の繰り返しを起こさない）。
 * measure があれば、見出しを書き換えた付箋の高さを文字に合わせる。
 */
import { centerOf, COMMON_COLOR, findCellAt } from './boardLayout';
import { bump, TASK_FONT_FAMILY, TASK_LINE_HEIGHT } from './elements';
import { findMonthAt } from './recurring';
import { fitTaskInList, isTask, taskIdFor } from './taskSticky';
import { replaceHeading, sourceTextOf } from './taskText';
import { wipDataOf, type CellColumn, type SceneElement, type TextMeasure, type WipConfig, type WipTaskData } from './types';
import { addDays, todayString } from './viewFilter';

/** 開始日の何日前から「始める仕事」としてベタ塗りにするか（設定の startSoonDays がないとき） */
export const DEFAULT_START_SOON_DAYS = 7;

const STARTED_COLUMNS: CellColumn[] = ['wip', 'pending', 'done'];

/** 始める時期の塗り: 開始日が today + soonDays より先で、まだ始めていない列なら斜線 */
export const fillForStart = (start: string | null | undefined, column: CellColumn, today: string, soonDays: number) =>
  !STARTED_COLUMNS.includes(column) && !!start && start > addDays(today, soonDays) ? 'hachure' : 'solid';

export const normalizeTasks = (
  elements: readonly SceneElement[],
  config: WipConfig,
  measure?: TextMeasure,
  now: number = Date.now(),
): SceneElement[] | null => {
  const byId = new Map(elements.map((el) => [el.id, el]));
  const updates = new Map<string, Partial<SceneElement>>();
  const refit: string[] = [];
  const add = (id: string, changes: Partial<SceneElement>) => updates.set(id, { ...(updates.get(id) ?? {}), ...changes });
  const today = todayString(new Date(now));
  const soonDays = config.startSoonDays ?? DEFAULT_START_SOON_DAYS;

  for (const el of elements) {
    const label = wipDataOf(el);
    if (label?.kind === 'label' && label.member !== null && el.type === 'rectangle' && !el.isDeleted) {
      const color = config.members.find((m) => m.key === label.member)?.color;
      if (color && el.backgroundColor !== color) add(el.id, { backgroundColor: color });
      continue;
    }
    if (!isTask(el)) continue;
    const data = wipDataOf(el) as WipTaskData;
    let nextWip: WipTaskData = data;

    if (data.redmineId !== null && el.id !== taskIdFor(data.redmineId)) {
      nextWip = { kind: 'task', redmineId: null };
      add(el.id, { strokeStyle: 'dashed', link: null });
      const textId = el.boundElements?.find((bound) => bound.type === 'text')?.id;
      const text = textId ? byId.get(textId) : undefined;
      if (text) {
        const caption = replaceHeading(sourceTextOf(text), null);
        add(text.id, { text: caption, originalText: caption });
        refit.push(el.id);
      }
    }

    const boundTextId = el.boundElements?.find((bound) => bound.type === 'text')?.id;
    const boundText = boundTextId ? byId.get(boundTextId) : undefined;
    if (boundText && !boundText.isDeleted && boundText.fontFamily !== TASK_FONT_FAMILY) {
      add(boundText.id, { fontFamily: TASK_FONT_FAMILY, lineHeight: TASK_LINE_HEIGHT });
      if (!refit.includes(el.id)) refit.push(el.id);
    }

    const { x, y } = centerOf(el);
    const cell = findCellAt(elements, x, y);
    if (cell) {
      const color = config.members.find((m) => m.key === cell.member)?.color ?? COMMON_COLOR;
      if (el.backgroundColor !== color) add(el.id, { backgroundColor: color });
    }
    const month = cell ? null : findMonthAt(elements, x, y);
    if (cell || month !== null) {
      const fill = fillForStart(nextWip.dates?.start, cell?.column ?? 'month', today, soonDays);
      if ((el.fillStyle ?? 'solid') !== fill) add(el.id, { fillStyle: fill });
    }

    if (cell && nextWip.columnSince?.column !== cell.column) {
      let at = now;
      const updated = nextWip.dates?.updated ? Date.parse(nextWip.dates.updated) : NaN;
      if (!nextWip.columnSince && (cell.column === 'wip' || cell.column === 'pending') && !Number.isNaN(updated)) {
        at = Math.min(now, updated);
      }
      nextWip = { ...nextWip, columnSince: { column: cell.column, at } };
    }

    const inDone = cell?.column === 'done';
    if (inDone && nextWip.doneAt === undefined) {
      nextWip = { ...nextWip, doneAt: now };
    } else if (!inDone && nextWip.doneAt !== undefined) {
      const { doneAt: _removed, ...rest } = nextWip;
      nextWip = rest;
    }
    if (nextWip !== data) add(el.id, { customData: { ...el.customData, wip: nextWip } });
  }

  if (!updates.size) return null;
  let result = elements.map((el) => (updates.has(el.id) ? bump(el, updates.get(el.id)!) : el));
  for (const rectId of refit) {
    result = fitTaskInList(result, rectId, measure);
  }
  return result;
};
