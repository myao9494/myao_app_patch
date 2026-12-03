/**
 * その場の整え（図面が変わるたびに、操作が終わってから行う）
 *
 * - 段を移したタスクを、その段の人の色に塗り直す（共通の段は共通の色。ボードの外は触らない）
 * - コピーしたタスク（要素 ID が wip-redmine-<ID> でないのに ID を持つもの）は、ID を外して未登録にする
 * - Done の列に入ったタスクに日時（doneAt）を付け、Done から出たら外す（設定の日数がたったら同期で片付ける）
 * 直すものがなければ null を返す（図面を書き換えない。onChange の繰り返しを起こさない）。
 * measure があれば、見出しを書き換えた付箋の高さを文字に合わせる。
 */
import { centerOf, COMMON_COLOR, findCellAt } from './boardLayout';
import { bump } from './elements';
import { fitTaskInList, isTask, taskIdFor } from './taskSticky';
import { replaceHeading, sourceTextOf } from './taskText';
import { wipDataOf, type SceneElement, type TextMeasure, type WipConfig, type WipTaskData } from './types';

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

  for (const el of elements) {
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

    const { x, y } = centerOf(el);
    const cell = findCellAt(elements, x, y);
    if (cell) {
      const color = config.members.find((m) => m.key === cell.member)?.color ?? COMMON_COLOR;
      if (el.backgroundColor !== color) add(el.id, { backgroundColor: color });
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
