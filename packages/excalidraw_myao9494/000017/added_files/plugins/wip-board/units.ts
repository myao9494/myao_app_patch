/**
 * ユニットの領域（左の共通の領域「Redmine 新規」の上のゴミ箱の、さらに上の箱）
 *
 * - 未完了の子を持つユニット（Redmine のトラッカー「ユニット」。設定の redmine.unitTrackers で選べる。サーバーが unitArea を付ける）の付箋は、人の段ではなくここに出す。
 *   タスクの付箋とは分けて、ユニットの親子が分かるように階層で並べる（子のユニットは親の下に 1 段下げる。何段でも）
 * - 並びは同期のたびに作り直す（中で動かしても書き戻さず、元の並びに戻す）。ここに置いたユニットは、
 *   担当・ステータスを Redmine に書き戻さない（作業は子のタスクの付箋で動かす）。子がすべて終わったら、担当の人の段へ出す
 * - 箱は共通の領域と同じく鍵をかけず、マウスで大きさを変えられる（塗りつぶさないので中をクリックしても選ばれない）。
 *   入りきらなければ同期で上・右へ伸ばす（下のゴミ箱に重ねない。縮めない）。共通の領域は左・下へ広げるので、そこはふさがない
 * - ボードを描くと一緒に描く。前に描いたボードには、パネルの「ユニットの領域を足す」で足す（要素の ID が決まっているので、
 *   2 人が同時に足しても同時編集のマージで 1 つにまとまる）
 */
import { bump, rectangle, text } from './elements';
import { TRASH_GAP, TRASH_HEIGHT } from './trash';
import { wipDataOf, type SceneElement, type WipCellData, type WipTaskData } from './types';

export const UNITS_ID = 'wip-units';
const UNITS_TEXT_ID = `${UNITS_ID}-text`;
export const UNITS_LABEL = 'ユニット（子を持つユニット。親子を階層で並べる）';
/** 最初の高さ（人の段 1 つ分） */
export const UNITS_HEIGHT = 520;
/** ゴミ箱との間 */
export const UNITS_GAP = 40;
/** 見出しの文字の分だけ付箋を下げる */
const UNITS_LABEL_SPACE = 56;
const MARGIN = 20;
const GAP = 16;
/** 子のユニットを右へ下げる幅（1 段分） */
export const UNIT_INDENT = 40;
const UNITS_COLOR = '#1971c2';
/** ユニットの付箋の色 */
export const UNIT_COLOR = '#d0ebff';

const isUnitsBox = (el: SceneElement) => !el.isDeleted && wipDataOf(el)?.kind === 'units';

export const findUnits = (elements: readonly SceneElement[]): SceneElement | null => elements.find(isUnitsBox) ?? null;

export const hasUnits = (elements: readonly SceneElement[]) => findUnits(elements) !== null;

const inside = (box: SceneElement, x: number, y: number) => x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;

/** 点（図面の座標）がユニットの領域の中か */
export const isInUnits = (elements: readonly SceneElement[], x: number, y: number) => {
  const box = findUnits(elements);
  return !!box && inside(box, x, y);
};

/** 共通の領域（x・y・幅）の上のゴミ箱の、さらに上に置くユニットの領域の箱と見出し */
export const unitsElements = (common: { x: number; y: number; width: number }): SceneElement[] => {
  const { x } = common;
  const y = common.y - TRASH_GAP - TRASH_HEIGHT - UNITS_GAP - UNITS_HEIGHT;
  return [
    rectangle({
      id: UNITS_ID,
      x,
      y,
      width: common.width,
      height: UNITS_HEIGHT,
      strokeColor: UNITS_COLOR,
      strokeWidth: 2,
      strokeStyle: 'dashed',
      boundElements: [{ type: 'text', id: UNITS_TEXT_ID }],
      customData: { wip: { kind: 'units' } },
    }),
    text({
      id: UNITS_TEXT_ID,
      x: x + 5,
      y: y + 5,
      width: common.width - 10,
      height: 30,
      text: UNITS_LABEL,
      fontSize: 24,
      strokeColor: UNITS_COLOR,
      containerId: UNITS_ID,
      verticalAlign: 'top',
      customData: { wip: { kind: 'unitsLabel' } },
    }),
  ];
};

/**
 * 前に描いたボードにユニットの領域を足す（ゴミ箱の上。ゴミ箱がなければゴミ箱の場所を空けて共通の領域の上）。もうある・共通の領域がなければ、受け取った配列をそのまま返す。
 * 前に消した同じ ID は版を上げて置き換える。箱はいちばん後ろ（配列の先頭）に置く
 */
export const addUnits = (elements: readonly SceneElement[]): readonly SceneElement[] => {
  if (hasUnits(elements)) return elements;
  const common = elements.find((el) => {
    const data = wipDataOf(el) as WipCellData | null;
    return !el.isDeleted && data?.kind === 'cell' && data.member === null && data.column === 'new';
  });
  if (!common) return elements;
  const byId = new Map(elements.map((el) => [el.id, el]));
  const added = unitsElements(common).map((el) => {
    const previous = byId.get(el.id);
    return previous ? { ...el, version: previous.version + 1 } : el;
  });
  const ids = new Set(added.map((el) => el.id));
  return [...added, ...elements.filter((el) => !ids.has(el.id))];
};

const isTaskRect = (el: SceneElement) => !el.isDeleted && wipDataOf(el)?.kind === 'task';

/**
 * ユニットの領域の中の付箋を、親の次に子が来る順（同じ親の子は番号順）に上から並べ、子は 1 段ずつ右へ下げる。
 * 親が領域にない（終わった・ほかのプロジェクト）ものはいちばん上の段にする。入りきらなければ箱を上・右へ伸ばす
 */
export const layoutUnits = (elements: readonly SceneElement[]): SceneElement[] => {
  let result = [...elements];
  const boxIndex = result.findIndex(isUnitsBox);
  if (boxIndex < 0) return result;
  const original = result[boxIndex];
  const units = result.filter(
    (el) => isTaskRect(el) && inside(original, el.x + el.width / 2, el.y + el.height / 2) && (wipDataOf(el) as WipTaskData).redmineId !== null,
  );
  if (!units.length) return result;

  const idOf = (el: SceneElement) => (wipDataOf(el) as WipTaskData).redmineId as number;
  const byId = new Map(units.map((el) => [idOf(el), el]));
  const children = new Map<number | null, SceneElement[]>();
  for (const el of units) {
    const parent = (wipDataOf(el) as WipTaskData).unitParent ?? null;
    const key = parent !== null && byId.has(parent) && parent !== idOf(el) ? parent : null;
    children.set(key, [...(children.get(key) ?? []), el]);
  }
  const ordered: { el: SceneElement; depth: number }[] = [];
  const seen = new Set<number>();
  const walk = (parent: number | null, depth: number) => {
    for (const el of [...(children.get(parent) ?? [])].sort((a, b) => idOf(a) - idOf(b))) {
      if (seen.has(idOf(el))) continue; // 親子が輪になっていても止まる
      seen.add(idOf(el));
      ordered.push({ el, depth });
      walk(idOf(el), depth + 1);
    }
  };
  walk(null, 0);
  // 輪になって上から辿れなかったものは、いちばん上の段に足す
  for (const el of units) if (!seen.has(idOf(el))) ordered.push({ el, depth: 0 });

  // 入りきる高さ・幅（下はゴミ箱なので、高さは上へ伸ばす）
  const neededHeight = UNITS_LABEL_SPACE + ordered.reduce((sum, { el }) => sum + el.height + GAP, 0) - GAP + MARGIN;
  const neededWidth = MARGIN + Math.max(...ordered.map(({ el, depth }) => depth * UNIT_INDENT + el.width)) + MARGIN;
  let box = original;
  if (neededHeight > box.height || neededWidth > box.width) {
    const height = Math.max(box.height, neededHeight);
    box = bump(box, { y: box.y + box.height - height, height, width: Math.max(box.width, neededWidth) });
    result[boxIndex] = box;
    const labelIndex = result.findIndex((el) => el.id === UNITS_TEXT_ID && !el.isDeleted);
    if (labelIndex >= 0) {
      const label = result[labelIndex];
      result[labelIndex] = bump(label, { y: label.y + box.y - original.y, width: box.width - 10 });
    }
  }
  const left = box.x + MARGIN;
  let y = box.y + UNITS_LABEL_SPACE;
  const positions = ordered.map(({ el, depth }) => {
    const position = { el, x: left + depth * UNIT_INDENT, y };
    y += el.height + GAP;
    return position;
  });

  result = [...result];
  const indexOf = new Map(result.map((el, i) => [el.id, i]));
  for (const { el, x, y: top } of positions) {
    if (el.x === x && el.y === top) continue;
    const dx = x - el.x;
    const dy = top - el.y;
    result[indexOf.get(el.id)!] = bump(el, { x, y: top });
    const textId = el.boundElements?.find((bound) => bound.type === 'text')?.id;
    const textIndex = textId ? indexOf.get(textId) : undefined;
    if (textIndex !== undefined) {
      const label = result[textIndex];
      result[textIndex] = bump(label, { x: label.x + dx, y: label.y + dy });
    }
  }
  return result;
};
