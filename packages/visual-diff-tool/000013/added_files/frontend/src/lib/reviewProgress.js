/**
 * レビューの進み具合（ファイルごとの「確認済み」）と、変更一覧の絞り込み。
 *
 * 確認済みは localStorage の `visual-diff-git-reviewed` に { gitMemoKey(repo, path): { version, reviewedAt } } で持つ。
 * version は /api/git/files が返す作業ツリーのファイルの版（大きさと更新時刻。git_repo.working_tree_version）で、
 * 確認したあとにファイルが変わったら確認済みを外す（GitHub のプルリクエストの Viewed と同じ考え）。
 * version を返さない古いサーバーでは、変わったかどうかを見ずに確認済みのままにする。
 * DOM に依存しない（storage は引数で受け取る）ので node --test で確かめる。
 */
import { gitMemoKey } from "./memoStore.js";

export const REVIEWED_STORAGE_KEY = "visual-diff-git-reviewed";
const REVIEWED_MAX_FILES = 2000; // 古いものから捨て、localStorage を使い切らない

export const REVIEW_FILTERS = [
  { id: "all", label: "すべて" },
  { id: "unreviewed", label: "未確認" },
  { id: "commented", label: "コメントあり" },
];

export function loadReviewedMap(storage = globalThis.localStorage) {
  try {
    const value = JSON.parse(storage?.getItem(REVIEWED_STORAGE_KEY) || "{}");
    return value && typeof value === "object" && !Array.isArray(value) ? value : {};
  } catch {
    return {};
  }
}

export function saveReviewedMap(map, storage = globalThis.localStorage) {
  const entries = Object.entries(map ?? {});
  const kept = entries.length > REVIEWED_MAX_FILES
    ? entries.sort((a, b) => (Number(b[1]?.reviewedAt) || 0) - (Number(a[1]?.reviewedAt) || 0)).slice(0, REVIEWED_MAX_FILES)
    : entries;
  try {
    storage?.setItem(REVIEWED_STORAGE_KEY, JSON.stringify(Object.fromEntries(kept)));
  } catch {
    // 保存できなくても画面の状態は残す
  }
}

/** 確認済みか。確認したときの版と今の版が違えば（確認後に変わった）確認済みではない。 */
export function isFileReviewed(map, repoRoot, file) {
  const entry = map?.[gitMemoKey(repoRoot, file.path)];
  if (!entry) return false;
  if (file.version == null || entry.version == null) return true;
  return entry.version === file.version;
}

/** 確認済みを付ける・外す。新しい map を返す。 */
export function setFileReviewed(map, repoRoot, file, reviewed, now = Date.now()) {
  const key = gitMemoKey(repoRoot, file.path);
  const next = { ...(map ?? {}) };
  if (reviewed) next[key] = { version: file.version ?? null, reviewedAt: now };
  else delete next[key];
  return next;
}

export function reviewProgress(files, map, repoRoot) {
  const list = files ?? [];
  return { reviewed: list.filter((file) => isFileReviewed(map, repoRoot, file)).length, total: list.length };
}

/** 変更一覧の絞り込み（すべて / 未確認 / コメントあり）。commentCounts は { path: 未解決の件数 } */
export function filterReviewFiles(files, filter, { map, repoRoot, commentCounts = {} }) {
  if (filter === "unreviewed") return files.filter((file) => !isFileReviewed(map, repoRoot, file));
  if (filter === "commented") return files.filter((file) => (commentCounts[file.path] ?? 0) > 0);
  return files;
}
