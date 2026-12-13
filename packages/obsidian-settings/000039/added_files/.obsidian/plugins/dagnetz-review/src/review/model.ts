/** レビューのコメント1件と、ノート1つ分のレビュー */
import type { ImageInfo, Region } from "./region";

export type ReviewKind = "text" | "figure";
export type ReviewStatus = "open" | "done" | "skipped";

export const STATUS_LABEL: Record<ReviewStatus, string> = {
  open: "未対応",
  done: "対応済み",
  skipped: "見送り",
};

export const KIND_LABEL: Record<ReviewKind, string> = {
  text: "文字列",
  figure: "図",
};

export interface ReviewComment {
  id: string;
  kind: ReviewKind;
  status: ReviewStatus;
  /** ノートの本文からそのまま切り出した文字列（図のときは埋め込みのリンク `![[...]]`） */
  target: string;
  /** 人が書いたコメント（そのまま保存する） */
  comment: string;
  /** AI が対応したときの返答（任意） */
  reply: string;
  /** 対象が見つかった行（1始まり）。同じ文字列が複数あるときの手がかりにも使う */
  line: number;
  /** 対象がある見出し（無ければ空） */
  heading: string;
  /** 付けた日時（JST の YYYY-MM-DD HH:mm:ss） */
  created: string;
  /** 図の中の範囲（図全体へのコメントなら無し） */
  region?: Region;
  /** 範囲を付けたときの画像の大きさと容量（差し替わったかを見分ける） */
  image?: ImageInfo;
}

export interface ReviewDoc {
  /** 保管庫からのノートのパス */
  notePath: string;
  comments: ReviewComment[];
}

export function statusFromLabel(label: string): ReviewStatus {
  const t = label.trim();
  for (const [key, value] of Object.entries(STATUS_LABEL)) {
    if (t === value || t === key) return key as ReviewStatus;
  }
  return "open";
}

export function kindFromLabel(label: string): ReviewKind {
  const t = label.trim();
  return t === KIND_LABEL.figure || t === "figure" ? "figure" : "text";
}

/** JST の YYYY-MM-DD HH:mm:ss */
export function formatJst(date: Date): string {
  const jst = new Date(date.getTime() + 9 * 60 * 60 * 1000);
  const p = (n: number) => String(n).padStart(2, "0");
  return (
    `${jst.getUTCFullYear()}-${p(jst.getUTCMonth() + 1)}-${p(jst.getUTCDate())} ` +
    `${p(jst.getUTCHours())}:${p(jst.getUTCMinutes())}:${p(jst.getUTCSeconds())}`
  );
}

export function newId(date: Date = new Date()): string {
  return `rv-${date.getTime().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
}
