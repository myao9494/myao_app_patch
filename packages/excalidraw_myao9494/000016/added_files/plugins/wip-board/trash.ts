/**
 * ゴミ箱（左の共通の領域「Redmine 新規」の上の箱）
 *
 * - 要らなくなったタスクを入れておくと、次の同期で Redmine のチケットに注記「不要になったため完了」を付けて
 *   Done の列のステータス（設定の columns.done）にし、付箋を消す（syncPlan.ts）。未登録のタスクは登録せずに付箋だけ消す
 * - 付箋の中心が箱の中にあればゴミ箱の中。箱は共通の領域と同じく鍵をかけず、マウスで大きさを変えられる
 *   （塗りつぶさないので中をクリックしても選ばれない）。箱は図面のいちばん後ろに置く
 * - ボードを描くと一緒に描く。前に描いたボードには、パネルの「ゴミ箱を足す」で足す（要素の ID が決まっているので、
 *   2 人が同時に足しても同時編集のマージで 1 つにまとまる）
 */
import { rectangle, text } from './elements';
import { wipDataOf, type SceneElement, type WipCellData } from './types';

export const TRASH_ID = 'wip-trash';
const TRASH_TEXT_ID = `${TRASH_ID}-text`;
export const TRASH_LABEL = 'ゴミ箱（要らなくなったタスクを入れると、同期で「不要になったため完了」にして消す）';
/** Redmine のチケットに付ける注記 */
export const TRASH_NOTE = '不要になったため完了';
export const TRASH_HEIGHT = 260;
/** 共通の領域との間 */
export const TRASH_GAP = 40;
const TRASH_COLOR = '#e03131';

const isTrashBox = (el: SceneElement) => !el.isDeleted && wipDataOf(el)?.kind === 'trash';

export const findTrash = (elements: readonly SceneElement[]): SceneElement | null => elements.find(isTrashBox) ?? null;

export const hasTrash = (elements: readonly SceneElement[]) => findTrash(elements) !== null;

/** 点（図面の座標）がゴミ箱の中か */
export const isInTrash = (elements: readonly SceneElement[], x: number, y: number) => {
  const box = findTrash(elements);
  return !!box && x >= box.x && x <= box.x + box.width && y >= box.y && y <= box.y + box.height;
};

/** 共通の領域（x・y・幅）の上に置くゴミ箱の箱と見出し */
export const trashElements = (common: { x: number; y: number; width: number }): SceneElement[] => {
  const y = common.y - TRASH_GAP - TRASH_HEIGHT;
  return [
    rectangle({
      id: TRASH_ID,
      x: common.x,
      y,
      width: common.width,
      height: TRASH_HEIGHT,
      strokeColor: TRASH_COLOR,
      strokeWidth: 2,
      strokeStyle: 'dashed',
      boundElements: [{ type: 'text', id: TRASH_TEXT_ID }],
      customData: { wip: { kind: 'trash' } },
    }),
    text({
      id: TRASH_TEXT_ID,
      x: common.x + 5,
      y: y + 5,
      width: common.width - 10,
      height: 25,
      text: TRASH_LABEL,
      fontSize: 20,
      strokeColor: TRASH_COLOR,
      containerId: TRASH_ID,
      verticalAlign: 'top',
      customData: { wip: { kind: 'trashLabel' } },
    }),
  ];
};

/**
 * 前に描いたボードにゴミ箱を足す（共通の領域の上）。もうある・共通の領域がなければ、受け取った配列をそのまま返す。
 * 前に消した同じ ID は版を上げて置き換える。箱はいちばん後ろ（配列の先頭）に置く
 */
export const addTrash = (elements: readonly SceneElement[]): readonly SceneElement[] => {
  if (hasTrash(elements)) return elements;
  // boardLayout.ts がこのファイルを使うので、共通の領域はここで探す（循環を避ける）
  const common = elements.find((el) => {
    const data = wipDataOf(el) as WipCellData | null;
    return !el.isDeleted && data?.kind === 'cell' && data.member === null && data.column === 'new';
  });
  if (!common) return elements;
  const byId = new Map(elements.map((el) => [el.id, el]));
  const added = trashElements(common).map((el) => {
    const previous = byId.get(el.id);
    return previous ? { ...el, version: previous.version + 1 } : el;
  });
  const ids = new Set(added.map((el) => el.id));
  return [...added, ...elements.filter((el) => !ids.has(el.id))];
};
