/**
 * WIP ボードの段・列（枠）
 *
 * 設定から、鍵をかけた四角（枠）と見出しの文字を描く。行 = 人、列 = 状態。
 * 共通の「Redmine 新規（担当者なし）」は人の段の左に置く大きな四角で、鍵をかけない（利用者がマウスで自由に大きくできる）。
 * 塗りつぶさないので、中をクリックしても選ばれない（枠の線で選ぶ）。見出しは四角の中の文字なので、動かしても一緒に動く。
 * 付箋がどの枠に入っているかは、付箋の中心点がどの枠の中にあるかで決める（Excalidraw のフレームは使わない）。
 * 要素の ID は設定から決まるので、2 人が同時に「ボードを描く」を押しても同時編集のマージで 1 つにまとまる。
 */
import { rectangle, text } from './elements';
import { trashElements } from './trash';
import { unitsElements } from './units';
import { COLUMNS, wipDataOf, type CellColumn, type SceneElement, type WipCellData, type WipConfig } from './types';

export const LABEL_WIDTH = 180;
export const CELL_WIDTH = 340;
/** 共通の領域の最初の幅（付箋 2 枚が横に並ぶ）と、人の段との間 */
export const COMMON_WIDTH = 700;
export const BOARD_GAP = 60;
/** 共通の領域の中で、見出しの文字の分だけ付箋を下げる */
export const COMMON_LABEL_SPACE = 56;
export const COMMON_LABEL = 'Redmine 新規（担当者なし）';
export const HEADER_HEIGHT = 64;
export const LANE_HEIGHT = 520;
export const COMMON_COLOR = '#e9ecef';
const GRID_COLOR = '#868e96';

const cellData = (member: string | null, column: CellColumn): WipCellData => ({ kind: 'cell', member, column });

const label = (
  id: string,
  member: string | null,
  x: number,
  y: number,
  width: number,
  height: number,
  caption: string,
  color: string,
) => [
  rectangle({
    id,
    x,
    y,
    width,
    height,
    backgroundColor: color,
    strokeColor: GRID_COLOR,
    locked: true,
    customData: { wip: { kind: 'label', member } },
  }),
  text({
    id: `${id}-text`,
    x: x + 16,
    y: y + 16,
    width: width - 32,
    height: 60,
    text: caption,
    fontSize: 24,
    locked: true,
    customData: { wip: { kind: 'label', member } },
  }),
];

const cell = (id: string, x: number, y: number, width: number, height: number, data: WipCellData) =>
  rectangle({ id, x, y, width, height, strokeColor: GRID_COLOR, locked: true, customData: { wip: data } });

/**
 * 列の見出しの位置と大きさ。列の幅いっぱい（左右 16 ずつ内側）の中央そろえで、幅は文字に合わせて縮めない
 * （幅を自動で合わせると、読み込み直したときに文字の幅に縮んで左に寄る）
 */
export const headerBox = (column: { x: number; width: number }) => ({
  x: column.x + 16,
  width: column.width - 32,
  textAlign: 'center',
  autoResize: false,
});

/** 設定から枠と見出しを作る（左上が origin） */
export const buildBoardElements = (config: WipConfig, origin = { x: 0, y: 0 }): SceneElement[] => {
  const { x: left, y: top } = origin;
  const lanesTop = top + HEADER_HEIGHT;
  const commonId = 'wip-cell-common-new';
  const commonTextId = `${commonId}-text`;
  const elements: SceneElement[] = [
    rectangle({
      id: commonId,
      x: left,
      y: top,
      width: COMMON_WIDTH,
      height: HEADER_HEIGHT + config.members.length * LANE_HEIGHT,
      strokeColor: GRID_COLOR,
      strokeWidth: 2,
      strokeStyle: 'dashed',
      boundElements: [{ type: 'text', id: commonTextId }],
      customData: { wip: cellData(null, 'new') },
    }),
    text({
      id: commonTextId,
      x: left + 5,
      y: top + 5,
      width: COMMON_WIDTH - 10,
      height: 30,
      text: COMMON_LABEL,
      fontSize: 24,
      containerId: commonId,
      customData: { wip: { kind: 'label', member: null } },
    }),
  ];

  // ゴミ箱は共通の領域の上（いちばん後ろに置く）
  elements.unshift(...trashElements({ x: left, y: top, width: COMMON_WIDTH }));
  // ユニットの領域はゴミ箱の上（いちばん後ろに置く）
  elements.unshift(...unitsElements({ x: left, y: top, width: COMMON_WIDTH }));

  const laneLeft = left + COMMON_WIDTH + BOARD_GAP;
  const gridLeft = laneLeft + LABEL_WIDTH;
  COLUMNS.forEach((column, i) => {
    elements.push(
      text({
        id: `wip-head-${column.key}`,
        ...headerBox({ x: gridLeft + i * CELL_WIDTH, width: CELL_WIDTH }),
        y: top + 16,
        height: 36,
        text: column.label,
        fontSize: 28,
        locked: true,
        customData: { wip: { kind: 'header', column: column.key } },
      }),
    );
  });

  config.members.forEach((member, row) => {
    const laneTop = lanesTop + row * LANE_HEIGHT;
    elements.push(...label(`wip-label-${member.key}`, member.key, laneLeft, laneTop, LABEL_WIDTH, LANE_HEIGHT, member.name, member.color));
    COLUMNS.forEach((column, i) => {
      elements.push(
        cell(
          `wip-cell-${member.key}-${column.key}`,
          gridLeft + i * CELL_WIDTH,
          laneTop,
          CELL_WIDTH,
          LANE_HEIGHT,
          cellData(member.key, column.key),
        ),
      );
    });
  });
  return elements;
};

const liveCells = (elements: readonly SceneElement[]) =>
  elements.filter((el) => !el.isDeleted && wipDataOf(el)?.kind === 'cell');

export const hasBoard = (elements: readonly SceneElement[]) => liveCells(elements).length > 0;

/** 点（図面の座標）が入っている枠 */
export const findCellAt = (
  elements: readonly SceneElement[],
  x: number,
  y: number,
): { member: string | null; column: CellColumn } | null => {
  const hit = liveCells(elements).find(
    (el) => x >= el.x && x <= el.x + el.width && y >= el.y && y <= el.y + el.height,
  );
  if (!hit) {
    return null;
  }
  const data = wipDataOf(hit) as WipCellData;
  return { member: data.member, column: data.column };
};

/** 人と列から枠の四角を探す */
export const cellRectFor = (
  elements: readonly SceneElement[],
  member: string | null,
  column: CellColumn,
): SceneElement | null =>
  liveCells(elements).find((el) => {
    const data = wipDataOf(el) as WipCellData;
    return data.member === member && data.column === column;
  }) ?? null;

export const centerOf = (el: SceneElement) => ({ x: el.x + el.width / 2, y: el.y + el.height / 2 });

/**
 * 設定に足した人の段を、いちばん下の段の下に足す（列の位置と幅は今のボードに合わせる）。
 * 段のない人がいなければ、受け取った配列をそのまま返す。
 */
export const addMissingLanes = (elements: readonly SceneElement[], config: WipConfig): readonly SceneElement[] => {
  const live = liveCells(elements);
  const withLanes = new Set(live.map((el) => (wipDataOf(el) as WipCellData).member).filter((m): m is string => m !== null));
  const template = config.members.find((m) => withLanes.has(m.key))?.key;
  const missing = config.members.filter((m) => !withLanes.has(m.key));
  if (!template || !missing.length) return elements;

  const columns = COLUMNS.map((column) => cellRectFor(elements, template, column.key)!);
  const templateLabel = elements.find((el) => {
    const data = wipDataOf(el);
    return !el.isDeleted && el.type === 'rectangle' && data?.kind === 'label' && data.member === template;
  })!;
  let top = Math.max(
    ...live.filter((el) => (wipDataOf(el) as WipCellData).member !== null).map((el) => el.y + el.height),
  );
  const added: SceneElement[] = [];
  for (const member of missing) {
    added.push(...label(`wip-label-${member.key}`, member.key, templateLabel.x, top, templateLabel.width, LANE_HEIGHT, member.name, member.color));
    COLUMNS.forEach((column, i) => {
      added.push(cell(`wip-cell-${member.key}-${column.key}`, columns[i].x, top, columns[i].width, LANE_HEIGHT, cellData(member.key, column.key)));
    });
    top += LANE_HEIGHT;
  }
  // 前に消した同じ ID の要素があれば、版を上げて置き換える（同時編集のマージで新しい方が勝つ）
  const result = [...elements];
  for (const el of added) {
    const index = result.findIndex((existing) => existing.id === el.id);
    if (index >= 0) result[index] = { ...el, version: result[index].version + 1 };
    else result.push(el);
  }
  return result;
};

/** 設定にいるのにボードに段がない人 */
export const membersWithoutLane = (elements: readonly SceneElement[], config: WipConfig) => {
  const withLanes = new Set(liveCells(elements).map((el) => (wipDataOf(el) as WipCellData).member));
  return config.members.filter((m) => !withLanes.has(m.key));
};
