/**
 * タスクのハイパーリンクの扱い（→ docs/SPECIFICATION.md の 3.8）。
 * - http:// / https:// はそのまま開く
 * - それ以外（ローカルの絶対パス）は、外部の open-path API 経由で開く（既定はポート8001。VITE_OPEN_PATH_API_URL で変更できる）
 */

const OPEN_PATH_API_URL = import.meta.env.VITE_OPEN_PATH_API_URL || 'http://localhost:8001/api/fullpath';

/** ハイパーリンクをブラウザで開けるURLにする（ローカルパスは open-path API 経由） */
export function formatHyperlink(link: string): string {
  if (!link) return '';
  if (link.startsWith('http://') || link.startsWith('https://')) {
    return link;
  }
  // すでにエンコードされている（%が含まれる）場合はそのまま渡す。
  // そうでない場合はエンコードして渡す（二重エンコード防止）
  const encodedPath = link.includes('%') ? link : encodeURIComponent(link);
  return `${OPEN_PATH_API_URL}?path=${encodedPath}`;
}

/** リンク先が Obsidian Vault（obsidianHome 配下）のファイルかどうか */
export function isObsidianLink(link: string, obsidianHome: string): boolean {
  const trimmedLink = link.trim();
  const trimmedHome = obsidianHome.trim();
  if (!trimmedLink || !trimmedHome) return false;
  return (
    trimmedLink === trimmedHome ||
    trimmedLink.startsWith(`${trimmedHome}/`) ||
    trimmedLink.startsWith(`${trimmedHome}\\`)
  );
}
