/**
 * レビューファイル（.handoff/reviews/<ノートのパス>.review.md）の書き出しと読み込み。
 * 人も AI もそのまま読める Markdown にし、対象とコメントはコードブロックに入れて、中身を一切変えずに残す。
 * AI が「状態」を書き換えたり「AIの返答」を足したりしても読み戻せるよう、読み込みは寛容にする。
 */
import {
  KIND_LABEL,
  kindFromLabel,
  type ReviewComment,
  type ReviewDoc,
  STATUS_LABEL,
  statusFromLabel,
} from "./model";
import { formatImageInfo, formatRegion, parseImageInfo, parseRegion } from "./region";

export const REVIEW_ROOT = ".handoff/reviews";
export const REVIEW_SUFFIX = ".review.md";

/** ノートのパスからレビューファイルのパス */
export function reviewPathFor(notePath: string): string {
  const base = notePath.replace(/\.md$/i, "");
  return `${REVIEW_ROOT}/${base}${REVIEW_SUFFIX}`;
}

/** AI に渡す画像（印付きの画像・切り出した画像）を置くフォルダ: `.handoff/reviews/<ノート>.review-images` */
export function reviewAssetDir(notePath: string): string {
  const base = notePath.replace(/\.md$/i, "");
  return `${REVIEW_ROOT}/${base}.review-images`;
}

/** 画像のファイル名から拡張子を1つ外したもの（`図_x.excalidraw.md` → `図_x.excalidraw`） */
export function imageStem(imagePath: string): string {
  const name = imagePath.split("/").pop() ?? imagePath;
  return name.replace(/\.[^.]+$/, "") || name;
}

/** 番号付きの枠を描き込んだ画像全体 */
export function markedImagePath(notePath: string, imagePath: string): string {
  return `${reviewAssetDir(notePath)}/${imageStem(imagePath)}_印.png`;
}

/** コメント1件の範囲を切り出した画像 */
export function cropImagePath(notePath: string, id: string): string {
  return `${reviewAssetDir(notePath)}/${id}.png`;
}

/** 画像ファイルでない図（Excalidraw など）を、範囲を付けたときに画面から写し取った画像 */
export function snapshotImagePath(notePath: string, imagePath: string): string {
  return `${reviewAssetDir(notePath)}/${imageStem(imagePath)}_元.png`;
}

/**
 * 保管庫のフォルダの絶対パスと保管庫からのパスをつないで、フルパスにする。
 * 保管庫のパスが Windows の形（`C:\\...`）なら区切りを `\\` にそろえる。base が空なら rel のまま。
 */
export function joinFullPath(base: string, rel: string): string {
  if (!base) return rel;
  const windows = /^[A-Za-z]:\\/.test(base) || (base.includes("\\") && !base.includes("/"));
  const sep = windows ? "\\" : "/";
  const b = base.replace(/[\\/]+$/, "");
  const r = rel.replace(/^[\\/]+/, "");
  return `${b}${sep}${windows ? r.replace(/\//g, "\\") : r}`;
}

/** レビューファイルに書くフルパス（AI が保管庫の外で動いていても辿れるように） */
export interface FullPaths {
  note: string;
  review: string;
  /** 保管庫のフォルダの絶対パス（範囲の画像のフルパスを作るのに使う。無ければ保管庫からのパスで書く） */
  base?: string;
  /** コメントの id → 範囲の付いた画像の、保管庫からのパス（リンクから辿ったもの） */
  images?: Record<string, string>;
}

/** 中身の中で一番長いバッククォートの並びより長い囲い（最低3つ） */
export function fenceFor(content: string): string {
  let longest = 0;
  for (const m of content.matchAll(/`+/g)) longest = Math.max(longest, m[0].length);
  return "`".repeat(Math.max(3, longest + 1));
}

function block(label: string, content: string): string {
  const fence = fenceFor(content);
  return `${label}:\n${fence}text\n${content}\n${fence}\n`;
}

function noteTitle(notePath: string): string {
  const name = notePath.split("/").pop() ?? notePath;
  return name.replace(/\.md$/i, "");
}

export function formatReviewFile(doc: ReviewDoc, updated: string, full?: FullPaths): string {
  const notePath = full?.note ?? doc.notePath;
  const reviewPath = full?.review ?? reviewPathFor(doc.notePath);
  const total = doc.comments.length;
  const open = doc.comments.filter((c) => c.status === "open").length;
  const lines: string[] = [];
  lines.push("---");
  lines.push(`note: ${notePath}`);
  lines.push(`review: ${reviewPath}`);
  lines.push(`updated: ${updated}`);
  lines.push(`comments: ${total}`);
  lines.push(`open: ${open}`);
  lines.push("---");
  lines.push(`# レビュー: ${noteTitle(doc.notePath)}`);
  lines.push("");
  lines.push(`人がノート \`${notePath}\` を読んで付けたコメント（${total}件、うち未対応 ${open}件）。`);
  lines.push("");
  lines.push("AI への依頼:");
  lines.push("- 各コメントの「対象」は、ノートの本文からそのまま切り出した文字列（図のときは埋め込みのリンク）。ノートの中で「対象」を探し（同じ文字列が複数あるときは「場所」の行に近いもの）、「コメント」に従って直す。");
  lines.push("- 状態が「未対応」のコメントだけを扱う。直したら「状態」を `対応済み` に、直さないと判断したら `見送り` にし、どちらも「AIの返答」に何をしたか（しなかった理由）を書く。");
  lines.push("- 図（種類が「図」）は、`.excalidraw.md` を文章として編集しない。直し方を「AIの返答」に書くか、新しい図として作り直す。");
  if (doc.comments.some((c) => c.region)) {
    lines.push("- 「範囲」があるコメントは、図の中のその部分への指摘（位置は画像の幅・高さに対する割合）。「印付きの画像」（枠の番号はこのファイルの `## ` の番号）と「切り出した画像」を開いて見てから直す。");
    lines.push("- 画像そのもの（画面写真など）は直せない。ノートの文で直せることは直し、画像の撮り直し・差し替えが要るものは `見送り` にして、何をすればよいかを「AIの返答」に書く。");
  }
  lines.push("- このファイルの「id」の行と、各コメントの区切り（`## ` の見出し）は消さない。");
  lines.push("");
  doc.comments.forEach((c, i) => {
    lines.push(`## ${i + 1}`);
    lines.push(`- id: ${c.id}`);
    lines.push(`- 状態: ${STATUS_LABEL[c.status]}`);
    lines.push(`- 種類: ${KIND_LABEL[c.kind]}`);
    lines.push(`- 場所: L${c.line}${c.heading ? `（${c.heading}）` : ""}`);
    if (c.region) {
      const base = full?.base ?? "";
      const imagePath = full?.images?.[c.id];
      lines.push(`- 範囲: ${formatRegion(c.region)}`);
      if (imagePath || c.image) {
        const where = imagePath ? joinFullPath(base, imagePath) : "（画像が見つからない）";
        lines.push(`- 画像: ${where}${c.image ? `（${formatImageInfo(c.image)}）` : ""}`);
      }
      if (imagePath) lines.push(`- 印付きの画像: ${joinFullPath(base, markedImagePath(doc.notePath, imagePath))}`);
      lines.push(`- 切り出した画像: ${joinFullPath(base, cropImagePath(doc.notePath, c.id))}`);
    }
    lines.push(`- 日時: ${c.created}`);
    lines.push("");
    lines.push(block("対象", c.target));
    lines.push(block("コメント", c.comment));
    if (c.reply) lines.push(block("AIの返答", c.reply));
  });
  return lines.join("\n").replace(/\n{3,}/g, "\n\n").trimEnd() + "\n";
}

const FIELD_RE = /^-\s*(id|状態|種類|場所|日時|範囲|画像|印付きの画像|切り出した画像)\s*[:：]\s*(.*)$/;
const BLOCK_LABEL_RE = /^(対象|コメント|AIの返答)\s*[:：]\s*$/;
const FENCE_OPEN_RE = /^(`{3,}|~{3,})[^`]*$/;

/** レビューファイルを読む。壊れた項目（id か対象が無い）は飛ばす */
export function parseReviewFile(text: string, notePathFallback: string): ReviewDoc {
  const src = text.replace(/\r\n?/g, "\n");
  const lines = src.split("\n");
  let notePath = notePathFallback;
  let i = 0;
  if (lines[0] === "---") {
    for (i = 1; i < lines.length && lines[i] !== "---"; i++) {
      const m = /^note:\s*(.+)$/.exec(lines[i]);
      if (m) notePath = m[1].trim();
    }
    i++;
  }

  const comments: ReviewComment[] = [];
  let cur: Partial<ReviewComment> | null = null;
  const flush = () => {
    if (cur && cur.id && cur.target != null) {
      comments.push({
        id: cur.id,
        kind: cur.kind ?? "text",
        status: cur.status ?? "open",
        target: cur.target,
        comment: cur.comment ?? "",
        reply: cur.reply ?? "",
        line: cur.line ?? 1,
        heading: cur.heading ?? "",
        created: cur.created ?? "",
        ...(cur.region ? { region: cur.region } : {}),
        ...(cur.image ? { image: cur.image } : {}),
      });
    }
    cur = null;
  };

  for (; i < lines.length; i++) {
    const line = lines[i];
    if (/^##\s+/.test(line)) {
      flush();
      cur = {};
      continue;
    }
    if (!cur) continue;
    const f = FIELD_RE.exec(line);
    if (f) {
      const value = f[2].trim();
      switch (f[1]) {
        case "id":
          cur.id = value;
          break;
        case "状態":
          cur.status = statusFromLabel(value);
          break;
        case "種類":
          cur.kind = kindFromLabel(value);
          break;
        case "場所": {
          const m = /^L(\d+)(?:[（(](.*)[)）])?/.exec(value);
          if (m) {
            cur.line = Number(m[1]);
            cur.heading = m[2] ?? "";
          }
          break;
        }
        case "日時":
          cur.created = value;
          break;
        case "範囲": {
          const r = parseRegion(value);
          if (r) cur.region = r;
          break;
        }
        case "画像": {
          const info = parseImageInfo(value);
          if (info) cur.image = info;
          break;
        }
        // 印付きの画像・切り出した画像は、保存のたびに作り直すので読まない
      }
      continue;
    }
    const b = BLOCK_LABEL_RE.exec(line);
    if (b && i + 1 < lines.length) {
      const open = FENCE_OPEN_RE.exec(lines[i + 1]);
      if (!open) continue;
      const fence = open[1];
      const body: string[] = [];
      let j = i + 2;
      const close = new RegExp(`^\\${fence[0]}{${fence.length},}\\s*$`);
      for (; j < lines.length; j++) {
        if (close.test(lines[j])) break;
        body.push(lines[j]);
      }
      const content = body.join("\n");
      if (b[1] === "対象") cur.target = content;
      else if (b[1] === "コメント") cur.comment = content;
      else cur.reply = content;
      i = j;
    }
  }
  flush();
  return { notePath, comments };
}
