/**
 * テキスト差分の「変更のない行を畳む」と「変更箇所へ移動」の計算（DOM に依存しない）。
 *
 * 長いファイルで数か所だけ変わったとき、変更のない行がずっと続いて変更を探すことになるため、
 * GitHub と同じく変更の前後 context 行だけを残し、間を「n 行の変更なし」の1行に畳む。
 * 畳んだ行はクリックで開ける（expanded に畳みの先頭の行の添字を入れる）。
 * 変更の行（kind が equal / format 以外）と keep の行（コメントのある行・入力中の行）は畳まない。
 * 書式だけの違いの行（format）は変更ではないので畳む対象に入れ、畳みの説明に件数を出す。
 */

export const FOLD_CONTEXT_LINES = 3;
const MIN_FOLD_LINES = 4; // これより短い変更なしの並びは畳まない（開く手間の方が大きい）

function isChangeRow(row) {
  return row.kind !== "equal" && row.kind !== "format";
}

/**
 * @param {object[]} rows 差分の行
 * @param {{context?: number, keep?: Set<number>, expanded?: Set<number>, foldEnabled?: boolean}} options
 * @returns {({type: "row", index: number} | {type: "fold", start: number, end: number, count: number, formatCount: number})[]}
 *   fold の end は含まない（start 〜 end-1 を畳む）
 */
export function foldUnchangedRows(rows, { context = FOLD_CONTEXT_LINES, keep = new Set(), expanded = new Set(), foldEnabled = true } = {}) {
  const list = rows ?? [];
  if (!foldEnabled) return list.map((_, index) => ({ type: "row", index }));
  const anchor = list.map((row, index) => isChangeRow(row) || keep.has(index));
  // 変更・残す行から context 行以内は見せる
  const visible = new Array(list.length).fill(false);
  anchor.forEach((isAnchor, index) => {
    if (!isAnchor) return;
    for (let offset = -context; offset <= context; offset += 1) {
      const target = index + offset;
      if (target >= 0 && target < list.length) visible[target] = true;
    }
  });
  const items = [];
  let index = 0;
  while (index < list.length) {
    if (visible[index]) {
      items.push({ type: "row", index });
      index += 1;
      continue;
    }
    let end = index;
    while (end < list.length && !visible[end]) end += 1;
    const count = end - index;
    if (count < MIN_FOLD_LINES || expanded.has(index)) {
      for (let row = index; row < end; row += 1) items.push({ type: "row", index: row });
    } else {
      const formatCount = list.slice(index, end).filter((row) => row.kind === "format").length;
      items.push({ type: "fold", start: index, end, count, formatCount });
    }
    index = end;
  }
  return items;
}

/** 変更箇所（連続した変更の行のまとまり）の先頭の行の添字。「次の変更／前の変更」の移動先 */
export function changeHunkStarts(rows) {
  const starts = [];
  (rows ?? []).forEach((row, index) => {
    if (isChangeRow(row) && (index === 0 || !isChangeRow(rows[index - 1]))) starts.push(index);
  });
  return starts;
}

/**
 * いま見ている位置（画面の上端にある行の添字）から、次（step=1）または前（step=-1）の変更箇所を選ぶ。
 * 端では反対の端へ回る。
 */
export function nextHunkIndex(starts, currentRow, step) {
  if (!starts.length) return null;
  if (step > 0) return starts.find((start) => start > currentRow) ?? starts[0];
  const before = starts.filter((start) => start < currentRow);
  return before.length ? before[before.length - 1] : starts[starts.length - 1];
}
