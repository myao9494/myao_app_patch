/**
 * 切り取り → 貼り付けで、Redmine とのつながりを保つ
 *
 * Redmine とつながった付箋の要素 ID は wip-redmine-<ID>（taskSticky.ts）。Excalidraw は貼り付けで新しい ID を振るので、
 * そのままだとその場の整え（normalize.ts）が「コピー」とみなしてチケット番号を外してしまう。
 * そこで、同じ番号の元の付箋が図面に無い（切り取った・消した・別の図面から貼った）ときは、貼った付箋を元の要素 ID に付け直す。
 * - 元の付箋が残っている（ただのコピー）ときは何もしない（コピーは整えで未登録になる）
 * - 同じ番号を 2 枚貼ったら、付け直すのは図面の並びで先の 1 枚だけ
 * - 貼った付箋は消した印（isDeleted）を付けて残す（同時編集のマージで、ほかの人の画面からも消えるように）
 * - 付け直した付箋の版は、消えていた元の要素より大きくする（マージで消えた方に負けないように）
 * - 枠の中の文字は `<要素 ID>-text` に、貼った付箋につないだ矢印はつなぎ先を付け直した付箋にする
 * 直すものがなければ null を返す（図面を書き換えない）。renamed は 貼った付箋の ID → 付け直した ID（選択を引き継ぐのに使う）
 */
import { bump } from './elements';
import { isTask, taskIdFor } from './taskSticky';
import { wipDataOf, type SceneElement, type WipTaskData } from './types';

export interface RelinkResult {
  elements: SceneElement[];
  renamed: Record<string, string>;
}

export const relinkPastedTasks = (elements: readonly SceneElement[]): RelinkResult | null => {
  const byId = new Map(elements.map((el) => [el.id, el]));
  /** 古い ID → 新しい ID（四角と文字の両方） */
  const ids = new Map<string, string>();
  const renamed: Record<string, string> = {};

  for (const el of elements) {
    if (!isTask(el)) continue;
    const { redmineId } = wipDataOf(el) as WipTaskData;
    if (redmineId === null) continue;
    const target = taskIdFor(redmineId);
    if (el.id === target) continue;
    const existing = byId.get(target);
    if (existing && !existing.isDeleted) continue; // 元が残っている（ただのコピー）
    if (Object.values(renamed).includes(target)) continue; // 2 枚目
    renamed[el.id] = target;
    ids.set(el.id, target);
    const textId = el.boundElements?.find((bound) => bound.type === 'text')?.id;
    if (textId && byId.has(textId)) ids.set(textId, `${target}-text`);
  }
  if (!ids.size) return null;

  const rename = (id: string) => ids.get(id) ?? id;
  /** 新しい ID → 貼った要素の ID */
  const pastedOf = new Map(Array.from(ids.entries(), ([from, to]) => [to, from]));
  const result: SceneElement[] = [];
  for (const el of elements) {
    const pastedId = pastedOf.get(el.id);
    if (pastedId !== undefined) {
      // 消えていた元の要素の場所には、消した印を付けた貼った要素を置く（同じ ID を 2 つ作らない）
      // 並び順の値（index）はこの場所のもの（Excalidraw が並びを直そうとしてほかの要素の index を変えないように）
      result.push(bump(byId.get(pastedId)!, { isDeleted: true, index: el.index }));
      continue;
    }
    if (ids.has(el.id)) {
      const target = ids.get(el.id)!;
      const previous = byId.get(target);
      const version = Math.max(el.version, previous?.version ?? 0) + 1;
      const changes: Partial<SceneElement> = { id: target };
      if (el.boundElements) changes.boundElements = el.boundElements.map((bound) => ({ ...bound, id: rename(bound.id) }));
      if (el.containerId) changes.containerId = rename(el.containerId);
      result.push({ ...bump(el, changes), version });
      if (!previous) result.push(bump(el, { isDeleted: true }));
      continue;
    }
    const changes: Partial<SceneElement> = {};
    if (el.startBinding?.elementId && ids.has(el.startBinding.elementId)) {
      changes.startBinding = { ...el.startBinding, elementId: rename(el.startBinding.elementId) };
    }
    if (el.endBinding?.elementId && ids.has(el.endBinding.elementId)) {
      changes.endBinding = { ...el.endBinding, elementId: rename(el.endBinding.elementId) };
    }
    if (el.containerId && ids.has(el.containerId)) changes.containerId = rename(el.containerId);
    result.push(Object.keys(changes).length ? bump(el, changes) : el);
  }
  return { elements: result, renamed };
};
