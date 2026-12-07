/**
 * 定期タスクの枠（1月〜12月）: 毎年同じ月にやるタスク（予算申請の見積取得、固定資産税の支払い、確定申告など）の置き場
 *
 * - Done の右に、全員共通の 12 か月の箱を 3 つずつ 4 段（1 段が四半期）に並べる。高さは人の段の範囲に収める
 *   （段・列の大きさを変えたときに、右にあるものとして一緒に動く）
 * - 箱は段・列の枠（kind: 'cell'）とは別の種類（kind: 'month'）。担当者は箱では決めず、Redmine の担当のまま
 * - 箱は 1 つずつ独立した四角で、鍵をかけない（人がマウスで大きさを変えられる。左の共通の領域と同じ）。
 *   「1月」の字は箱に入れた文字（箱と一緒に動く）。中の付箋が下・右へはみ出したら自動で大きくする（growMonthBox。
 *   縮めるのは人が手で）。大きくした分、右・下の箱を中身ごとずらして重ならないようにする
 * - 箱に入れたタスクは Done にしない。同期で、開始日を「今の開始日の 1 年後の、その月の 1 日」に、期日を同じだけずらし、
 *   ステータスを ToDo に戻す（来年また同じタスクをやるので、同じチケットを使い回す）
 * 日付は YYYY-MM-DD の文字（Redmine と同じ）。Excalidraw に依存しない
 */
import { BOARD_GAP, CELL_WIDTH, HEADER_HEIGHT, headerBox } from './boardLayout';
import { bump, rectangle, text } from './elements';
import { wipDataOf, type SceneElement, type WipCellData } from './types';

export const MONTH_BLOCK_TITLE = '定期タスク（毎年）';
const MONTHS_PER_ROW = 3;
const ROWS = 4;
const GRID_COLOR = '#868e96';

export const monthBoxId = (month: number) => `wip-month-${month}`;
const TITLE_ID = 'wip-month-head';

const isMonthBox = (el: SceneElement) => !el.isDeleted && wipDataOf(el)?.kind === 'month';
/** 箱の中で、「1月」の字の下から付箋を置く所までの高さ */
export const MONTH_LABEL_SPACE = 44;

export const hasMonthBlock = (elements: readonly SceneElement[]) => elements.some(isMonthBox);

/** 月の箱（なければ null） */
export const monthBoxFor = (elements: readonly SceneElement[], month: number): SceneElement | null =>
  elements.find((el) => isMonthBox(el) && (wipDataOf(el) as { month: number }).month === month) ?? null;

/** 点（図面の座標）が入っている月の箱の月（1〜12。どの箱にも入っていなければ null） */
export const findMonthAt = (elements: readonly SceneElement[], x: number, y: number): number | null => {
  const hit = elements.find((el) => isMonthBox(el) && x >= el.x && x <= el.x + el.width && y >= el.y && y <= el.y + el.height);
  return hit ? (wipDataOf(hit) as { month: number }).month : null;
};

/** 人の段の範囲と Done の右端（定期タスクの枠を置く場所の目安）。段がなければ null */
const laneArea = (elements: readonly SceneElement[]) => {
  const cells = elements.filter((el) => {
    const data = wipDataOf(el);
    return !el.isDeleted && data?.kind === 'cell' && (data as WipCellData).member !== null;
  });
  if (!cells.length) return null;
  return {
    right: Math.max(...cells.map((el) => el.x + el.width)),
    top: Math.min(...cells.map((el) => el.y)),
    bottom: Math.max(...cells.map((el) => el.y + el.height)),
  };
};

const monthBlockElements = (area: { right: number; top: number; bottom: number }): SceneElement[] => {
  const left = area.right + BOARD_GAP;
  const height = (area.bottom - area.top) / ROWS;
  const elements: SceneElement[] = [
    text({
      id: TITLE_ID,
      ...headerBox({ x: left, width: CELL_WIDTH * MONTHS_PER_ROW }),
      y: area.top - HEADER_HEIGHT + 16,
      height: 36,
      text: MONTH_BLOCK_TITLE,
      fontSize: 28,
      locked: true,
      customData: { wip: { kind: 'monthLabel', month: 0 } },
    }),
  ];
  for (let month = 1; month <= 12; month += 1) {
    const x = left + ((month - 1) % MONTHS_PER_ROW) * CELL_WIDTH;
    const y = area.top + Math.floor((month - 1) / MONTHS_PER_ROW) * height;
    elements.push(
      rectangle({
        id: monthBoxId(month),
        x,
        y,
        width: CELL_WIDTH,
        height,
        strokeColor: GRID_COLOR,
        boundElements: [{ type: 'text', id: `${monthBoxId(month)}-text` }],
        customData: { wip: { kind: 'month', month } },
      }),
      text({
        id: `${monthBoxId(month)}-text`,
        x: x + 5,
        y: y + 5,
        width: CELL_WIDTH - 10,
        height: 25,
        text: `${month}月`,
        fontSize: 20,
        strokeColor: GRID_COLOR,
        containerId: monthBoxId(month),
        customData: { wip: { kind: 'monthLabel', month } },
      }),
    );
  }
  return elements;
};

/**
 * 定期タスクの枠を足す（Done の右）。もうあれば、受け取った配列をそのまま返す。
 * 要素の ID は決まっているので、2 人が同時に足しても同時編集のマージで 1 つにまとまる。前に消した同じ ID は版を上げて置き換える。
 * 箱は鍵をかけないので、いちばん後ろ（配列の先頭）に置く。前に置くと、付箋をつかんだつもりで箱が動いてしまう
 */
export const addMonthBlock = (elements: readonly SceneElement[]): readonly SceneElement[] => {
  if (hasMonthBlock(elements)) return elements;
  const area = laneArea(elements);
  if (!area) return elements;
  const byId = new Map(elements.map((el) => [el.id, el]));
  const block = monthBlockElements(area).map((el) => {
    const previous = byId.get(el.id);
    return previous ? { ...el, version: previous.version + 1 } : el;
  });
  const ids = new Set(block.map((el) => el.id));
  return [...block, ...elements.filter((el) => !ids.has(el.id))];
};

// --- 大きさ ---

const centerIn = (point: { x: number; y: number }, box: SceneElement) =>
  point.x >= box.x && point.x <= box.x + box.width && point.y >= box.y && point.y <= box.y + box.height;

/** 動かすかどうかを決める点（枠に入った文字は入れ物の中心） */
const anchorResolver = (elements: readonly SceneElement[]) => {
  const byId = new Map(elements.map((el) => [el.id, el]));
  return (el: SceneElement) => {
    const box = (el.containerId && byId.get(el.containerId)) || el;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
};

/**
 * 定期タスクの枠の一部かどうか（月の箱・その字・見出し・箱の中の付箋とメモ）。
 * 段・列の大きさを変えたときに、ボードの右にあるものとして枠ごと一緒に動かすのに使う
 */
export const monthBlockMember = (elements: readonly SceneElement[]) => {
  const boxes = elements.filter(isMonthBox);
  const anchorOf = anchorResolver(elements);
  return (el: SceneElement) => {
    if (el.isDeleted) return false;
    const kind = wipDataOf(el)?.kind;
    if (kind === 'month' || kind === 'monthLabel') return true;
    const point = anchorOf(el);
    return boxes.some((box) => centerIn(point, box));
  };
};

/**
 * 月の箱を大きくする（width・height は新しい大きさ。今より小さい値は無視する）。
 * 右へ広げた分は、同じ高さに並ぶ右の箱を、下へ伸ばした分は、下にある箱（同じ段の行ごと）を中身ごとずらす（重ならないように）。
 * 変えたものがなければ受け取った配列をそのまま返す
 */
export const growMonthBox = (
  elements: readonly SceneElement[],
  boxId: string,
  size: { width?: number; height?: number },
): readonly SceneElement[] => {
  const box = elements.find((el) => el.id === boxId && isMonthBox(el));
  if (!box) return elements;
  const width = Math.max(box.width, size.width ?? 0);
  const height = Math.max(box.height, size.height ?? 0);
  const dx = width - box.width;
  const dy = height - box.height;
  if (dx <= 0 && dy <= 0) return elements;

  const right = box.x + box.width;
  const bottom = box.y + box.height;
  const others = elements.filter((el) => isMonthBox(el) && el.id !== box.id);
  // ずらす箱と、ずらす量
  const shift = new Map<string, { x: number; y: number }>();
  for (const other of others) {
    const toRight = dx > 0 && other.x >= right - 1 && other.y < bottom && other.y + other.height > box.y;
    const below = dy > 0 && other.y >= bottom - 1;
    if (toRight || below) shift.set(other.id, { x: toRight ? dx : 0, y: below ? dy : 0 });
  }
  const anchorOf = anchorResolver(elements);
  const ownerOf = (el: SceneElement) => {
    if (el.containerId && shift.has(el.containerId)) return el.containerId;
    if (shift.has(el.id)) return el.id;
    const kind = wipDataOf(el)?.kind;
    if (kind === 'month' || kind === 'monthLabel') return null;
    const point = anchorOf(el);
    return others.find((other) => shift.has(other.id) && centerIn(point, other))?.id ?? null;
  };
  return elements.map((el) => {
    if (el.isDeleted) return el;
    if (el.id === box.id) return bump(el, { width, height });
    if (el.containerId === box.id) return bump(el, { width: width - 10 });
    const owner = ownerOf(el);
    if (!owner) return el;
    const move = shift.get(owner)!;
    return bump(el, { x: el.x + move.x, y: el.y + move.y });
  });
};

// --- 日付 ---

const DAY_MS = 24 * 60 * 60 * 1000;
const pad = (n: number) => String(n).padStart(2, '0');
const partsOf = (date: string) => date.split('-').map(Number) as [number, number, number];
const dayNumber = (date: string) => {
  const [y, m, d] = partsOf(date);
  return Date.UTC(y, m - 1, d) / DAY_MS;
};
const fromDayNumber = (day: number) => {
  const date = new Date(day * DAY_MS);
  return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())}`;
};
/** その年の月日（2/29 がない年は 2/28） */
const dateIn = (year: number, month: number, day: number) => {
  const last = new Date(Date.UTC(year, month, 0)).getUTCDate();
  return `${year}-${pad(month)}-${pad(Math.min(day, last))}`;
};

/**
 * 月の箱に入れたタスクの次の開始日（その月の 1 日）
 * - ほかの列から入れた: 今の開始日の翌年。開始日がなければ今年
 * - 別の月の箱から移した: もう 1 年後にしてあるので、今の開始日の年のまま
 * どちらも今日より後になるまで 1 年ずつ進める（開始日が古い・ないときは、今日より後で最初に来るその月の 1 日）
 */
export const nextRecurringStart = ({
  month,
  start,
  fromMonthBox,
  today,
}: {
  month: number;
  start: string | null;
  fromMonthBox: boolean;
  today: string;
}): string => {
  let year = start ? partsOf(start)[0] + (fromMonthBox ? 0 : 1) : partsOf(today)[0];
  while (dateIn(year, month, 1) <= today) year += 1;
  return dateIn(year, month, 1);
};

/**
 * 期日を開始日と同じだけずらす（開始日から期日までの日数を保つ）。期日がなければ null。
 * 開始日がなければ、同じ月日で新しい開始日以降の最初の日。新しい開始日より前にはしない（Redmine が受け付けない）
 */
export const shiftDue = ({ due, start, nextStart }: { due: string | null; start: string | null; nextStart: string }): string | null => {
  if (!due) return null;
  if (start) return fromDayNumber(dayNumber(nextStart) + Math.max(0, dayNumber(due) - dayNumber(start)));
  const [, month, day] = partsOf(due);
  let year = partsOf(nextStart)[0];
  while (dateIn(year, month, day) < nextStart) year += 1;
  return dateIn(year, month, day);
};
