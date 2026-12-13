/**
 * 画像の範囲（四角かピン）。画像の左上を 0、右下を 100 とした割合（％）で持つので、
 * `|500` などで表示の大きさが変わってもずれない（W3C の注釈の `xywh=percent:` と同じ考え方）。
 */

export type RegionShape = "rect" | "pin";

export interface Region {
  shape: RegionShape;
  /** 左上（ピンは指した点）の位置。画像の幅・高さに対する割合（0〜100） */
  x: number;
  y: number;
  /** 幅・高さの割合（ピンは 0） */
  w: number;
  h: number;
}

/** 画像の元の大きさと容量（画像が差し替わったかを見分ける） */
export interface ImageInfo {
  width: number;
  height: number;
  bytes: number;
}

export const SHAPE_LABEL: Record<RegionShape, string> = { rect: "四角", pin: "ピン" };

/** これより小さいドラッグは、ピン（クリック）として扱う（画面の px） */
export const PIN_THRESHOLD_PX = 6;

const round1 = (n: number) => Math.round(n * 10) / 10;
const clamp = (n: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, n));

/** 画面上でドラッグした2点（画像の表示の矩形の中の px）から、範囲を作る */
export function regionFromDrag(
  start: { x: number; y: number },
  end: { x: number; y: number },
  box: { width: number; height: number },
): Region {
  const sx = clamp(start.x, 0, box.width);
  const sy = clamp(start.y, 0, box.height);
  const ex = clamp(end.x, 0, box.width);
  const ey = clamp(end.y, 0, box.height);
  const dragged = Math.abs(ex - sx) >= PIN_THRESHOLD_PX || Math.abs(ey - sy) >= PIN_THRESHOLD_PX;
  if (!dragged || box.width <= 0 || box.height <= 0) {
    return { shape: "pin", x: round1((sx / (box.width || 1)) * 100), y: round1((sy / (box.height || 1)) * 100), w: 0, h: 0 };
  }
  const left = Math.min(sx, ex);
  const top = Math.min(sy, ey);
  return {
    shape: "rect",
    x: round1((left / box.width) * 100),
    y: round1((top / box.height) * 100),
    w: round1((Math.abs(ex - sx) / box.width) * 100),
    h: round1((Math.abs(ey - sy) / box.height) * 100),
  };
}

/** レビューファイルに書く形: `四角 x=12.3% y=40% w=20% h=15%`、`ピン x=50% y=20%` */
export function formatRegion(r: Region): string {
  const f = (n: number) => `${round1(n)}%`;
  if (r.shape === "pin") return `${SHAPE_LABEL.pin} x=${f(r.x)} y=${f(r.y)}`;
  return `${SHAPE_LABEL.rect} x=${f(r.x)} y=${f(r.y)} w=${f(r.w)} h=${f(r.h)}`;
}

export function parseRegion(text: string): Region | null {
  const t = text.trim();
  const shape: RegionShape | null = t.startsWith(SHAPE_LABEL.rect) || /^rect\b/i.test(t)
    ? "rect"
    : t.startsWith(SHAPE_LABEL.pin) || /^pin\b/i.test(t)
      ? "pin"
      : null;
  if (!shape) return null;
  const num = (key: string): number | null => {
    const m = new RegExp(`\\b${key}\\s*=\\s*(-?\\d+(?:\\.\\d+)?)\\s*%?`).exec(t);
    return m ? Number(m[1]) : null;
  };
  const x = num("x");
  const y = num("y");
  if (x == null || y == null) return null;
  if (shape === "pin") return { shape, x: clamp(x, 0, 100), y: clamp(y, 0, 100), w: 0, h: 0 };
  const w = num("w");
  const h = num("h");
  if (w == null || h == null) return null;
  return { shape, x: clamp(x, 0, 100), y: clamp(y, 0, 100), w: clamp(w, 0, 100 - clamp(x, 0, 100)), h: clamp(h, 0, 100 - clamp(y, 0, 100)) };
}

/** `1200×800px、12345バイト` */
export function formatImageInfo(info: ImageInfo): string {
  return `${info.width}×${info.height}px、${info.bytes}バイト`;
}

export function parseImageInfo(text: string): ImageInfo | null {
  const m = /(\d+)\s*[×x]\s*(\d+)\s*px[^\d]*(\d+)\s*バイト/.exec(text);
  return m ? { width: Number(m[1]), height: Number(m[2]), bytes: Number(m[3]) } : null;
}

export interface PixelRect {
  x: number;
  y: number;
  w: number;
  h: number;
}

/** 範囲を元の画像の px にする（ピンは点なので w・h は 0） */
export function regionToPixels(r: Region, width: number, height: number): PixelRect {
  return { x: (r.x / 100) * width, y: (r.y / 100) * height, w: (r.w / 100) * width, h: (r.h / 100) * height };
}

/**
 * 切り出す矩形（元の画像の px、整数）。範囲のまわりに少し余白を付けて、どこの一部かが分かるようにする。
 * ピンは、指した点を中心に、画像の短い辺の 1/4（最低 120px）の正方形。
 */
export function cropRect(r: Region, width: number, height: number): PixelRect {
  const p = regionToPixels(r, width, height);
  let x0: number;
  let y0: number;
  let x1: number;
  let y1: number;
  if (r.shape === "pin") {
    const half = Math.max(60, Math.min(width, height) / 8);
    x0 = p.x - half;
    y0 = p.y - half;
    x1 = p.x + half;
    y1 = p.y + half;
  } else {
    const mx = Math.max(16, p.w * 0.15);
    const my = Math.max(16, p.h * 0.15);
    x0 = p.x - mx;
    y0 = p.y - my;
    x1 = p.x + p.w + mx;
    y1 = p.y + p.h + my;
  }
  x0 = Math.floor(clamp(x0, 0, width));
  y0 = Math.floor(clamp(y0, 0, height));
  x1 = Math.ceil(clamp(x1, 0, width));
  y1 = Math.ceil(clamp(y1, 0, height));
  return { x: x0, y: y0, w: Math.max(1, x1 - x0), h: Math.max(1, y1 - y0) };
}

/** 書き出す画像の倍率: 長い辺を max 以下に縮め、短すぎる切り出しは min まで拡大する */
export function outputScale(w: number, h: number, max: number, min = 0): number {
  const long = Math.max(w, h, 1);
  if (long > max) return max / long;
  if (min > 0 && long < min) return min / long;
  return 1;
}
