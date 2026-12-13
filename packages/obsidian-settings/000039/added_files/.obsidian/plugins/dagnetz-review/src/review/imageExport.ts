/**
 * AI に渡す画像を作る: 画像ごとに「番号付きの枠を描き込んだ画像全体（印付きの画像）」、
 * コメントごとに「範囲を切り出した画像」。置き場所は `.handoff/reviews/<ノート>.review-images/`。
 * 画像ファイル（png など）は保管庫のファイルを読む。Excalidraw のような画像でない図は、範囲を付けたときに
 * 画面に出ている絵を写し取って `<名前>_元.png` に残し、それを元にする（図が画面の外でも作り直せるように）。
 */
import { type App, getLinkpath, TFile } from "obsidian";
import type { ReviewComment, ReviewDoc } from "./model";
import { cropRect, type ImageInfo, outputScale, type Region, regionToPixels } from "./region";
import { cropImagePath, markedImagePath, snapshotImagePath } from "./reviewFile";

const IMAGE_EXT = new Set(["png", "jpg", "jpeg", "gif", "webp", "bmp", "svg", "avif"]);
const MIME: Record<string, string> = {
  png: "image/png",
  jpg: "image/jpeg",
  jpeg: "image/jpeg",
  gif: "image/gif",
  webp: "image/webp",
  bmp: "image/bmp",
  svg: "image/svg+xml",
  avif: "image/avif",
};
/** 印付きの画像の長い辺の上限（AI に渡す画像は大きすぎても縮められるだけ） */
const MARKED_MAX = 2000;
/** 切り出した画像の長い辺（小さい範囲は拡大して読みやすくする） */
const CROP_MAX = 1600;
const CROP_MIN = 480;
/** 画像でない図を写し取るときの長い辺 */
const SNAPSHOT_MAX = 2400;

export const COLOR_OPEN = "#ff5a00";
export const COLOR_CLOSED = "#8a8a8a";

/** 対象 `![[sample.png|300]]` のリンクの先のファイル */
export function resolveTargetFile(app: App, target: string, notePath: string): TFile | null {
  const m = /^!\[\[([^\]]+)\]\]$/.exec(target.trim());
  if (!m) return null;
  const link = getLinkpath(m[1].split("|")[0]);
  const file = app.metadataCache.getFirstLinkpathDest(link, notePath);
  return file instanceof TFile ? file : null;
}

export function isImageFile(file: TFile): boolean {
  return IMAGE_EXT.has(file.extension.toLowerCase());
}

/** 埋め込みの中で、範囲を付けられる絵（img・svg・canvas） */
export function mediaOf(embed: HTMLElement): HTMLElement | null {
  if (!embed.classList.contains("image-embed")) return null;
  return embed.querySelector<HTMLElement>("img, svg, canvas");
}

function loadImage(blob: Blob): Promise<HTMLImageElement> {
  const url = URL.createObjectURL(blob);
  return new Promise((resolve, reject) => {
    const img = new Image();
    img.onload = () => resolve(img);
    img.onerror = () => {
      URL.revokeObjectURL(url);
      reject(new Error("画像を読めませんでした"));
    };
    img.src = url;
  }).then((img) => {
    URL.revokeObjectURL(url);
    return img as HTMLImageElement;
  });
}

/** 元の大きさ（SVG で大きさの無いものは表示の大きさの2倍） */
function naturalSize(img: HTMLImageElement, fallback?: { width: number; height: number }): { width: number; height: number } {
  if (img.naturalWidth > 0 && img.naturalHeight > 0) return { width: img.naturalWidth, height: img.naturalHeight };
  const f = fallback ?? { width: 1000, height: 1000 };
  return { width: Math.round(f.width * 2), height: Math.round(f.height * 2) };
}

function canvasToPng(canvas: HTMLCanvasElement): Promise<ArrayBuffer> {
  return new Promise((resolve, reject) => {
    canvas.toBlob((blob) => {
      if (!blob) reject(new Error("PNG にできませんでした"));
      else void blob.arrayBuffer().then(resolve, reject);
    }, "image/png");
  });
}

/** 画面の絵（img・svg・canvas）を、PNG の Blob にする */
async function captureMedia(media: HTMLElement): Promise<Blob> {
  let source: Blob;
  if (media instanceof HTMLCanvasElement) {
    return new Promise((resolve, reject) => media.toBlob((b) => (b ? resolve(b) : reject(new Error("写し取れませんでした"))), "image/png"));
  } else if (media instanceof HTMLImageElement) {
    source = await (await fetch(media.currentSrc || media.src)).blob();
  } else {
    source = new Blob([new XMLSerializer().serializeToString(media)], { type: "image/svg+xml" });
  }
  const rect = media.getBoundingClientRect();
  const img = await loadImage(source);
  const size = naturalSize(img, { width: rect.width, height: rect.height });
  const scale = outputScale(size.width, size.height, SNAPSHOT_MAX);
  const canvas = document.createElement("canvas");
  canvas.width = Math.max(1, Math.round(size.width * scale));
  canvas.height = Math.max(1, Math.round(size.height * scale));
  const ctx = canvas.getContext("2d");
  if (!ctx) throw new Error("canvas が使えません");
  ctx.fillStyle = "#ffffff";
  ctx.fillRect(0, 0, canvas.width, canvas.height);
  ctx.drawImage(img, 0, 0, canvas.width, canvas.height);
  return new Blob([await canvasToPng(canvas)], { type: "image/png" });
}

interface Mark {
  n: number;
  region: Region;
  open: boolean;
}

/** 枠（またはピン）と番号を描く。座標は描いている canvas の px */
function drawMark(ctx: CanvasRenderingContext2D, mark: Mark, box: { x: number; y: number; w: number; h: number }, unit: number): void {
  const color = mark.open ? COLOR_OPEN : COLOR_CLOSED;
  const lw = Math.max(2, Math.round(unit / 250));
  const font = Math.max(14, Math.round(unit / 28));
  const r = font * 0.75;
  ctx.save();
  ctx.lineJoin = "round";
  let cx: number;
  let cy: number;
  if (mark.region.shape === "rect") {
    // 白い縁取りの上に色の線（どんな背景でも見えるように）
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = lw + 4;
    ctx.strokeRect(box.x, box.y, box.w, box.h);
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    ctx.strokeRect(box.x, box.y, box.w, box.h);
    // 番号は枠の左上の角（画像の外へ出ないように）
    cx = Math.max(r + 1, box.x);
    cy = Math.max(r + 1, box.y);
  } else {
    // ピン: 指した点に十字と輪、番号はその右上
    ctx.strokeStyle = "#ffffff";
    ctx.lineWidth = lw + 4;
    ctx.beginPath();
    ctx.arc(box.x, box.y, r * 0.9, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = color;
    ctx.lineWidth = lw;
    ctx.beginPath();
    ctx.arc(box.x, box.y, r * 0.9, 0, Math.PI * 2);
    ctx.moveTo(box.x - r * 1.4, box.y);
    ctx.lineTo(box.x + r * 1.4, box.y);
    ctx.moveTo(box.x, box.y - r * 1.4);
    ctx.lineTo(box.x, box.y + r * 1.4);
    ctx.stroke();
    cx = box.x + r * 1.6;
    cy = Math.max(r + 1, box.y - r * 1.6);
  }
  // 番号の無い印（書く前の見本）は、枠だけ
  if (mark.n <= 0) {
    ctx.restore();
    return;
  }
  ctx.fillStyle = color;
  ctx.strokeStyle = "#ffffff";
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.arc(cx, cy, r, 0, Math.PI * 2);
  ctx.fill();
  ctx.stroke();
  ctx.fillStyle = "#ffffff";
  ctx.font = `bold ${Math.round(font * 0.85)}px sans-serif`;
  ctx.textAlign = "center";
  ctx.textBaseline = "middle";
  ctx.fillText(String(mark.n), cx, cy + 1);
  ctx.restore();
}

export interface SourceImage {
  img: HTMLImageElement;
  width: number;
  height: number;
}

export class ImageExporter {
  constructor(private app: App) {}

  private get adapter() {
    return this.app.vault.adapter;
  }

  /**
   * 範囲を付ける図の元の絵を用意する。画像ファイルはそのまま、画像でない図は画面から写し取って
   * `_元.png` に残す（media は今画面に出ている絵。無ければ前に写し取ったもの）。
   */
  async prepareSource(notePath: string, file: TFile, media: HTMLElement | null): Promise<SourceImage | null> {
    if (isImageFile(file)) return this.loadFromVault(file);
    const snap = snapshotImagePath(notePath, file.path);
    if (media) {
      const blob = await captureMedia(media);
      await this.ensureFolder(snap);
      await this.adapter.writeBinary(snap, await blob.arrayBuffer());
      const img = await loadImage(blob);
      return { img, ...naturalSize(img) };
    }
    if (await this.adapter.exists(snap)) {
      const img = await loadImage(new Blob([await this.adapter.readBinary(snap)], { type: "image/png" }));
      return { img, ...naturalSize(img) };
    }
    return null;
  }

  private async loadFromVault(file: TFile): Promise<SourceImage> {
    const data = await this.app.vault.readBinary(file);
    const img = await loadImage(new Blob([data], { type: MIME[file.extension.toLowerCase()] ?? "application/octet-stream" }));
    return { img, ...naturalSize(img) };
  }

  /** 画像の大きさと容量（範囲を付けたときに記録して、差し替わったかを見分ける） */
  imageInfo(file: TFile, source: SourceImage): ImageInfo {
    return { width: source.width, height: source.height, bytes: file.stat.size };
  }

  /** 書く前に窓で見せる、切り出しの絵（data URL） */
  cropPreview(source: SourceImage, region: Region): string {
    return this.drawCrop(source, { n: 0, region, open: true }).toDataURL("image/png");
  }

  /**
   * レビュー1つ分の画像を書き出す。番号はレビューファイルの `## n` と同じ（doc.comments の順）。
   * 画像が見つからない・写し取ったものも無い図は飛ばし、その名前を返す。
   */
  async exportAll(doc: ReviewDoc, findMedia?: (file: TFile) => HTMLElement | null): Promise<string[]> {
    const groups = new Map<string, { file: TFile; marks: Array<Mark & { comment: ReviewComment }> }>();
    const failed: string[] = [];
    doc.comments.forEach((c, i) => {
      if (!c.region) return;
      const file = resolveTargetFile(this.app, c.target, doc.notePath);
      if (!file) {
        failed.push(c.target);
        return;
      }
      let g = groups.get(file.path);
      if (!g) groups.set(file.path, (g = { file, marks: [] }));
      g.marks.push({ n: i + 1, region: c.region, open: c.status === "open", comment: c });
    });
    for (const { file, marks } of groups.values()) {
      let source: SourceImage | null = null;
      try {
        source = isImageFile(file)
          ? await this.loadFromVault(file)
          : await this.prepareSource(doc.notePath, file, (await this.hasSnapshot(doc.notePath, file)) ? null : findMedia?.(file) ?? null);
      } catch {
        source = null;
      }
      if (!source) {
        failed.push(file.name);
        continue;
      }
      await this.write(markedImagePath(doc.notePath, file.path), this.drawMarked(source, marks));
      for (const m of marks) await this.write(cropImagePath(doc.notePath, m.comment.id), this.drawCrop(source, m));
    }
    return failed;
  }

  private async hasSnapshot(notePath: string, file: TFile): Promise<boolean> {
    return this.adapter.exists(snapshotImagePath(notePath, file.path));
  }

  private drawMarked(source: SourceImage, marks: Mark[]): HTMLCanvasElement {
    const scale = outputScale(source.width, source.height, MARKED_MAX);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(source.width * scale));
    canvas.height = Math.max(1, Math.round(source.height * scale));
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(source.img, 0, 0, canvas.width, canvas.height);
    const unit = Math.min(canvas.width, canvas.height);
    // 対応済み・見送りを先に、未対応を上に描く
    const ordered = [...marks].sort((a, b) => Number(a.open) - Number(b.open));
    for (const m of ordered) {
      const p = regionToPixels(m.region, canvas.width, canvas.height);
      drawMark(ctx, m, p, unit);
    }
    return canvas;
  }

  private drawCrop(source: SourceImage, mark: Mark): HTMLCanvasElement {
    const c = cropRect(mark.region, source.width, source.height);
    const scale = outputScale(c.w, c.h, CROP_MAX, CROP_MIN);
    const canvas = document.createElement("canvas");
    canvas.width = Math.max(1, Math.round(c.w * scale));
    canvas.height = Math.max(1, Math.round(c.h * scale));
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#ffffff";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(source.img, c.x, c.y, c.w, c.h, 0, 0, canvas.width, canvas.height);
    const p = regionToPixels(mark.region, source.width, source.height);
    const box = { x: (p.x - c.x) * scale, y: (p.y - c.y) * scale, w: p.w * scale, h: p.h * scale };
    drawMark(ctx, mark, box, Math.min(canvas.width, canvas.height) * 1.5);
    return canvas;
  }

  private async write(path: string, canvas: HTMLCanvasElement): Promise<void> {
    await this.ensureFolder(path);
    await this.adapter.writeBinary(path, await canvasToPng(canvas));
  }

  private async ensureFolder(filePath: string): Promise<void> {
    const parts = filePath.split("/").slice(0, -1);
    let cur = "";
    for (const part of parts) {
      cur = cur ? `${cur}/${part}` : part;
      if (!(await this.adapter.exists(cur))) await this.adapter.mkdir(cur);
    }
  }
}
