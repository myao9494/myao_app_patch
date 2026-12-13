/**
 * Markdown エディタの左右スクロール同期
 * - 対応点: 「エディタでその行が表示される高さ」と「プレビューでその行から作った要素の高さ」の組
 *   （プレビューの要素には元の行番号 data-source-line が付いている。markdownPreview.ts を参照）
 * - 対応点の間は直線で補間する。先頭どうし・末尾（スクロールの上限）どうしは必ず合わせる
 * - エディタは折り返すので、各行の高さは後ろに重ねた色分けの行から読む（readOverlayLineTops）。
 *   色分けしていない大きな文書では、同じ幅・書式の写し（ミラー）で測る（measureTextareaLineTops）
 */

export interface ScrollAnchor {
  editor: number;
  preview: number;
}

export interface ScrollAnchorInput {
  /** エディタの各行（0 始まり）の、内容の先頭からの高さ */
  lineTops: number[];
  /** プレビューの要素: 元の行番号と、プレビューの内容の先頭からの高さ */
  blocks: { line: number; top: number }[];
  /** エディタのスクロールの上限（scrollHeight - clientHeight） */
  editorMax: number;
  /** プレビューのスクロールの上限 */
  previewMax: number;
}

export function buildScrollAnchors({ lineTops, blocks, editorMax, previewMax }: ScrollAnchorInput): ScrollAnchor[] {
  const anchors: ScrollAnchor[] = [{ editor: 0, preview: 0 }];
  const sorted = [...blocks].sort((a, b) => a.line - b.line || a.top - b.top);
  for (const block of sorted) {
    const editor = lineTops[block.line];
    if (editor === undefined) continue;
    const last = anchors[anchors.length - 1];
    if (editor <= last.editor || block.top <= last.preview) continue;
    if (editor >= editorMax || block.top >= previewMax) continue;
    anchors.push({ editor, preview: block.top });
  }
  const last = anchors[anchors.length - 1];
  if (editorMax > last.editor && previewMax > last.preview) {
    anchors.push({ editor: editorMax, preview: previewMax });
  }
  return anchors;
}

/** from 側のスクロール位置 value を、もう一方の位置に変換する */
export function mapScrollPosition(anchors: ScrollAnchor[], from: "editor" | "preview", value: number): number {
  if (anchors.length < 2) return 0;
  const to = from === "editor" ? "preview" : "editor";
  if (value <= anchors[0][from]) return anchors[0][to];
  for (let i = 1; i < anchors.length; i += 1) {
    const a = anchors[i - 1];
    const b = anchors[i];
    if (value <= b[from]) {
      const ratio = (value - a[from]) / (b[from] - a[from]);
      return a[to] + ratio * (b[to] - a[to]);
    }
  }
  return anchors[anchors.length - 1][to];
}

const MIRRORED_STYLES = [
  "boxSizing", "paddingTop", "paddingRight", "paddingBottom", "paddingLeft",
  "borderTopWidth", "borderRightWidth", "borderBottomWidth", "borderLeftWidth",
  "fontFamily", "fontSize", "fontWeight", "fontStyle", "letterSpacing", "lineHeight",
  "tabSize", "textIndent", "textTransform", "whiteSpace", "wordBreak", "overflowWrap", "wordSpacing",
] as const;

/** テキストエリアの各行が、内容の先頭から何 px の高さにあるか（折り返しを含めて）を測る */
export function measureTextareaLineTops(textarea: HTMLTextAreaElement, text: string): number[] {
  const style = window.getComputedStyle(textarea);
  const mirror = document.createElement("div");
  for (const key of MIRRORED_STYLES) {
    mirror.style[key] = style[key];
  }
  mirror.style.position = "absolute";
  mirror.style.visibility = "hidden";
  mirror.style.top = "0";
  mirror.style.left = "-99999px";
  mirror.style.height = "auto";
  mirror.style.overflow = "hidden";
  // スクロールバーを除いた、文字が並ぶ幅に合わせる
  mirror.style.boxSizing = "content-box";
  const horizontalPadding = parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
  mirror.style.width = `${Math.max(0, textarea.clientWidth - horizontalPadding)}px`;

  const fragment = document.createDocumentFragment();
  const lineElements = text.split("\n").map((line) => {
    const el = document.createElement("div");
    el.textContent = line || "​";
    fragment.appendChild(el);
    return el;
  });
  mirror.appendChild(fragment);
  document.body.appendChild(mirror);
  const paddingTop = parseFloat(style.paddingTop);
  const tops = lineElements.map((el) => el.offsetTop - paddingTop);
  mirror.remove();
  return tops;
}

/** エディタの後ろに重ねた色分けの各行（.md-src-line）の、内容の先頭からの高さ。重ねた側がなければ null */
export function readOverlayLineTops(overlay: HTMLElement | null): number[] | null {
  if (!overlay) return null;
  const paddingTop = parseFloat(window.getComputedStyle(overlay).paddingTop) || 0;
  return [...overlay.children].map((line) => (line as HTMLElement).offsetTop - paddingTop);
}

/** プレビュー内の data-source-line を持つ要素の、行番号と内容の先頭からの高さ */
export function collectPreviewBlocks(preview: HTMLElement): { line: number; top: number }[] {
  const previewTop = preview.getBoundingClientRect().top - preview.scrollTop;
  const paddingTop = parseFloat(window.getComputedStyle(preview).paddingTop) || 0;
  return [...preview.querySelectorAll<HTMLElement>("[data-source-line]")].map((el) => ({
    line: Number(el.dataset.sourceLine),
    top: el.getBoundingClientRect().top - previewTop - paddingTop,
  })).filter((block) => Number.isFinite(block.line));
}
