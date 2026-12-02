/**
 * レビューのコメント（画像メモ・テキストのメモ・3D注記）の件数と、3D注記の保存。
 *
 * コメントは種類ごとに保存先が違う:
 *   - 画像メモ（差分メモ画面のメモ・付箋）: memoStore（IndexedDB）。ID は gitImageMemoId(repo, path[#表示])
 *   - テキストのメモ（ファイル単位）: localStorage（storage.js の GIT_TEXT_MEMO_STORAGE_KEY）。キーは gitMemoKey(repo, path)
 *   - 3D注記（3D差分ビューアのピン）: このモジュールの localStorage。キーは threeAnnotationKey(repo, path, rev)
 *   - テキストの行コメント（行に結び付いたコメント）: localStorage の `visual-diff-git-line-comments`。キーは gitMemoKey(repo, path)
 * 変更一覧のバッジや右パネルで「どこにコメントしたか」を見せるため、件数はここでまとめて数える。
 * どのコメントも「本文（text）・状態（status: "open" / "resolved"）」を持ち、場所だけが種類ごとに違う
 * （画像は画像に対する %、行コメントは側・ファイル上の行・行の内容、3D はモデル上の座標）。
 * 件数は未解決（open）のものだけ数える（解決済みはレビューの残りではないため）。
 * DOM に依存しない（読み書き先の storage と memo の読み込み関数は引数で受け取る）ので node --test で確かめる。
 */
import { cadViewMode } from "../cad-view/cadViewModel.js";
import { gitImageMemoId, gitMemoKey } from "./memoStore.js";

export const THREE_ANNOTATION_STORAGE_KEY = "visual-diff-3d-annotations";
export const LINE_COMMENT_STORAGE_KEY = "visual-diff-git-line-comments";
export const COMMENT_STATUSES = ["open", "resolved"];
const THREE_ANNOTATION_MAX_FILES = 300; // 古いファイルの注記から捨て、localStorage を使い切らない

export function normalizeCommentStatus(status) {
  return COMMENT_STATUSES.includes(status) ? status : "open";
}

export function isOpenComment(comment) {
  return normalizeCommentStatus(comment?.status) === "open";
}

/** 画像メモの未解決の件数（メモと付箋）。壊れた保存データは数えない。 */
export function imageMemoCommentCount(payload) {
  const notes = Array.isArray(payload?.notes) ? payload.notes.filter((note) => note && typeof note === "object") : [];
  const stickies = Array.isArray(payload?.stickies) ? payload.stickies.filter((sticky) => sticky && typeof sticky === "object") : [];
  return [...notes, ...stickies].filter(isOpenComment).length;
}

/** テキストのメモはファイルに1つなので、何か書いてあれば1件。 */
export function textMemoCommentCount(text) {
  return typeof text === "string" && text.trim() ? 1 : 0;
}

/** 3D注記の保存キー。過去のコミットの段は版ごとに分け、作業ツリーの注記と混ぜない。 */
export function threeAnnotationKey(repoRoot, path, rev = null) {
  return `${repoRoot || "repo"}::${path}@${rev || "worktree"}`;
}

/** 3D注記の配列を、保存・復元できる形（座標が数値のもの）だけに絞る。 */
export function normalizeThreeAnnotations(annotations) {
  if (!Array.isArray(annotations)) return [];
  return annotations.filter((annotation) => (
    annotation
    && typeof annotation === "object"
    && annotation.id
    && ["x", "y", "z"].every((axis) => Number.isFinite(Number(annotation.point?.[axis])))
  ));
}

function readThreeAnnotationMap(storage) {
  try {
    const value = JSON.parse(storage?.getItem(THREE_ANNOTATION_STORAGE_KEY) || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

export function loadThreeAnnotations(key, storage = globalThis.localStorage) {
  if (!key) return [];
  return normalizeThreeAnnotations(readThreeAnnotationMap(storage)[key]?.annotations);
}

export function saveThreeAnnotations(key, annotations, storage = globalThis.localStorage) {
  if (!key || !storage) return;
  const map = readThreeAnnotationMap(storage);
  const normalized = normalizeThreeAnnotations(annotations);
  if (normalized.length) map[key] = { annotations: normalized, updatedAt: Date.now() };
  else delete map[key];
  const keys = Object.keys(map);
  if (keys.length > THREE_ANNOTATION_MAX_FILES) {
    keys
      .sort((a, b) => (Number(map[a]?.updatedAt) || 0) - (Number(map[b]?.updatedAt) || 0))
      .slice(0, keys.length - THREE_ANNOTATION_MAX_FILES)
      .forEach((oldKey) => { delete map[oldKey]; });
  }
  try {
    storage.setItem(THREE_ANNOTATION_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // 容量超過などで保存できなくても、表示中の注記は残す
  }
}

/* ---- テキストの行コメント ---- */

/** 行コメントの配列を、表示・保存できる形に整える（本文が文字列で、場所が分かるものだけ）。 */
export function normalizeLineComments(comments) {
  if (!Array.isArray(comments)) return [];
  return comments
    .filter((comment) => comment && typeof comment === "object" && comment.id && typeof comment.text === "string")
    .filter((comment) => (comment.side === "old" || comment.side === "new") && Number.isInteger(Number(comment.index)) && Number(comment.index) >= 0)
    .map((comment) => ({
      id: String(comment.id),
      side: comment.side,
      index: Number(comment.index),
      lineText: typeof comment.lineText === "string" ? comment.lineText : "",
      text: comment.text,
      status: normalizeCommentStatus(comment.status),
      createdAt: Number(comment.createdAt) || 0,
    }));
}

export function loadLineCommentMap(storage = globalThis.localStorage) {
  try {
    const value = JSON.parse(storage?.getItem(LINE_COMMENT_STORAGE_KEY) || "{}");
    if (!value || typeof value !== "object" || Array.isArray(value)) return {};
    return Object.fromEntries(Object.entries(value)
      .map(([key, comments]) => [key, normalizeLineComments(comments)])
      .filter(([, comments]) => comments.length));
  } catch {
    return {};
  }
}

export function saveLineCommentMap(map, storage = globalThis.localStorage) {
  try {
    const compact = Object.fromEntries(Object.entries(map ?? {}).filter(([, comments]) => comments?.length));
    storage?.setItem(LINE_COMMENT_STORAGE_KEY, JSON.stringify(compact));
  } catch {
    // 容量超過などで保存できなくても、表示中のコメントは残す
  }
}

/**
 * 差分の行にコメントを付けるときの場所。変更後の行があれば変更後（作業ツリーのファイルの行）、
 * 削除された行なら変更前（HEAD の行）に付ける。行番号の列は左右共通の通し番号なので使わず、
 * ファイル上の行（0 始まりの index）と行の内容を持つ。
 */
export function lineCommentAnchor(row) {
  if (!row) return null;
  if (typeof row.new === "string" && Number.isInteger(row.new_index)) return { side: "new", index: row.new_index, lineText: row.new };
  if (typeof row.old === "string" && Number.isInteger(row.old_index)) return { side: "old", index: row.old_index, lineText: row.old };
  return null;
}

export function createLineComment(row, text, { id = null, now = Date.now() } = {}) {
  const anchor = lineCommentAnchor(row);
  if (!anchor) return null;
  return { id: id ?? `line-${now}-${Math.random().toString(36).slice(2, 8)}`, ...anchor, text, status: "open", createdAt: now };
}

/**
 * 場所の名前。差分の行番号の列は左右共通の通し番号でファイル上の行と食い違うので、番号を出すときは
 * 「変更後のファイル 12行目」とファイル上の行であることを書く（一覧・HTML出力・行が変わったコメント）。
 * 行のすぐ下に出すスレッドでは番号を出さない（withNumber: false）。
 */
export function lineCommentLabel(comment, { withNumber = true } = {}) {
  if (!withNumber) return comment.side === "old" ? "変更前の行（削除された行）" : "変更後の行";
  return `${comment.side === "old" ? "変更前" : "変更後"}のファイル ${comment.index + 1}行目`;
}

/**
 * 行コメントを差分の行へ置く。
 * 1. 同じ側・同じ行で内容も同じ行
 * 2. 同じ側で内容が同じ行のうち、もとの行にいちばん近いもの（上に行を足す・消すと行がずれるため）
 * 3. 見つからなければ「行が変わったコメント」（outdated）として別に返す（GitHub の Outdated と同じ考え）
 * @returns {{byRow: Map<number, object[]>, outdated: object[]}} byRow のキーは rows の添字
 */
export function placeLineComments(rows, comments) {
  const byRow = new Map();
  const outdated = [];
  const indexOf = { old: new Map(), new: new Map() };
  (rows ?? []).forEach((row, rowIndex) => {
    if (typeof row.new === "string" && Number.isInteger(row.new_index)) indexOf.new.set(row.new_index, rowIndex);
    if (typeof row.old === "string" && Number.isInteger(row.old_index)) indexOf.old.set(row.old_index, rowIndex);
  });
  const lineOf = (side, rowIndex) => rows[rowIndex]?.[side];
  for (const comment of normalizeLineComments(comments)) {
    let rowIndex = indexOf[comment.side].get(comment.index);
    if (rowIndex === undefined || lineOf(comment.side, rowIndex) !== comment.lineText) {
      rowIndex = undefined;
      let bestDistance = Infinity;
      for (const [lineIndex, candidate] of indexOf[comment.side]) {
        if (lineOf(comment.side, candidate) !== comment.lineText) continue;
        const distance = Math.abs(lineIndex - comment.index);
        if (distance < bestDistance) {
          bestDistance = distance;
          rowIndex = candidate;
        }
      }
    }
    if (rowIndex === undefined) {
      outdated.push(comment);
      continue;
    }
    byRow.set(rowIndex, [...(byRow.get(rowIndex) ?? []), comment]);
  }
  return { byRow, outdated };
}

/**
 * 変更一覧（作業ツリー）の各ファイルのコメント件数 { path: 件数 }。0件のファイルは入れない。
 * Markdown は本文のメモに加えて、埋め込みExcalidraw図・3D表示のサブ項目の画像メモも数える。
 * @param {{repoRoot: string, files: object[], textMemos: Object<string,string>, lineComments?: Object<string,object[]>, readMemo: (id: string) => Promise<object|null>, storage?: Storage}} options
 */
export async function gitFileCommentCounts({ repoRoot, files, textMemos = {}, lineComments = {}, readMemo, storage = globalThis.localStorage }) {
  const counts = {};
  await Promise.all((files ?? []).map(async (file) => {
    let count = textMemoCommentCount(textMemos[gitMemoKey(repoRoot, file.path)]);
    count += normalizeLineComments(lineComments[gitMemoKey(repoRoot, file.path)]).filter(isOpenComment).length;
    const memoPaths = [];
    if (file.kind === "image") memoPaths.push(file.path);
    if (file.embedded_excalidraw) memoPaths.push(`${file.path}#excalidraw`);
    for (const view of file.cad_views ?? []) memoPaths.push(`${file.path}#${cadViewMode(view.key)}`);
    const payloads = await Promise.all(memoPaths.map((memoPath) => readMemo(gitImageMemoId(repoRoot, memoPath)).catch(() => null)));
    count += payloads.reduce((total, payload) => total + imageMemoCommentCount(payload), 0);
    if (file.kind === "3d") count += loadThreeAnnotations(threeAnnotationKey(repoRoot, file.path), storage).filter(isOpenComment).length;
    if (count > 0) counts[file.path] = count;
  }));
  return counts;
}
