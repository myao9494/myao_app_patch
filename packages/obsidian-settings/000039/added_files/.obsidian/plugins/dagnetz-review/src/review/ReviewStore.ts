/**
 * レビューファイルの読み書き。ファイルは保管庫の隠しフォルダ（.handoff/reviews/）に置くので、
 * Obsidian の索引には入らない（vault のイベントも来ない）。adapter で直接読み書きし、
 * AI が書き換えたときは更新日時を見て読み直す。
 */
import type { App } from "obsidian";
import { formatJst, type ReviewDoc } from "./model";
import { resolveTargetFile } from "./imageExport";
import type { PromptImages } from "./prompt";
import {
  cropImagePath,
  type FullPaths,
  formatReviewFile,
  joinFullPath,
  markedImagePath,
  parseReviewFile,
  reviewAssetDir,
  reviewPathFor,
} from "./reviewFile";

type Listener = (doc: ReviewDoc) => void;

interface Entry {
  doc: ReviewDoc;
  mtime: number;
}

export class ReviewStore {
  private cache = new Map<string, Entry>();
  private listeners = new Map<string, Set<Listener>>();

  constructor(private app: App) {}

  reviewPath(notePath: string): string {
    return reviewPathFor(notePath);
  }

  /** 保管庫のフォルダの絶対パス（デスクトップ版の FileSystemAdapter のときだけ取れる） */
  basePath(): string {
    const adapter = this.app.vault.adapter as unknown as { getBasePath?: () => string };
    return adapter.getBasePath?.() ?? "";
  }

  /** ノートとレビューファイルのフルパス */
  fullPaths(notePath: string): FullPaths {
    const base = this.basePath();
    return { note: joinFullPath(base, notePath), review: joinFullPath(base, reviewPathFor(notePath)), base };
  }

  /**
   * 依頼文に並べる、AI に開いてほしい画像（保管庫からのパス）。未対応の範囲のコメントがある画像の印付きの画像と、
   * 未対応の範囲のコメントの切り出し（n はレビューファイルの `## n`）。
   */
  aiImagePaths(doc: ReviewDoc): PromptImages {
    const images = this.imagePaths(doc);
    const marked = new Set<string>();
    const crops: PromptImages["crops"] = [];
    doc.comments.forEach((c, i) => {
      if (!c.region || c.status !== "open") return;
      const image = images[c.id];
      if (image) marked.add(markedImagePath(doc.notePath, image));
      crops.push({ n: i + 1, path: cropImagePath(doc.notePath, c.id) });
    });
    return { marked: [...marked], crops };
  }

  /** aiImagePaths をフルパスにしたもの */
  aiImages(doc: ReviewDoc): PromptImages {
    const base = this.basePath();
    const rel = this.aiImagePaths(doc);
    return {
      marked: rel.marked.map((p) => joinFullPath(base, p)),
      crops: rel.crops.map((c) => ({ n: c.n, path: joinFullPath(base, c.path) })),
    };
  }

  /** 範囲の付いたコメントの、画像の保管庫からのパス（リンクから辿る） */
  private imagePaths(doc: ReviewDoc): Record<string, string> {
    const out: Record<string, string> = {};
    for (const c of doc.comments) {
      if (!c.region) continue;
      const file = resolveTargetFile(this.app, c.target, doc.notePath);
      if (file) out[c.id] = file.path;
    }
    return out;
  }

  async load(notePath: string): Promise<ReviewDoc> {
    const cached = this.cache.get(notePath);
    if (cached) return cached.doc;
    return this.read(notePath);
  }

  private async read(notePath: string): Promise<ReviewDoc> {
    const path = reviewPathFor(notePath);
    const adapter = this.app.vault.adapter;
    let doc: ReviewDoc = { notePath, comments: [] };
    let mtime = 0;
    if (await adapter.exists(path)) {
      const text = await adapter.read(path);
      doc = parseReviewFile(text, notePath);
      doc.notePath = notePath;
      mtime = (await adapter.stat(path))?.mtime ?? 0;
    }
    this.cache.set(notePath, { doc, mtime });
    return doc;
  }

  /** ファイルが外から（AI などに）書き換えられていたら読み直して知らせる */
  async refreshIfChanged(notePath: string): Promise<void> {
    const cached = this.cache.get(notePath);
    const path = reviewPathFor(notePath);
    const stat = await this.app.vault.adapter.stat(path);
    const mtime = stat?.mtime ?? 0;
    if (cached && cached.mtime === mtime) return;
    const doc = await this.read(notePath);
    this.emit(notePath, doc);
  }

  async save(doc: ReviewDoc): Promise<void> {
    const path = reviewPathFor(doc.notePath);
    const adapter = this.app.vault.adapter;
    // コメントが0件になってもファイルは消さない（.handoff のファイルを消すのは人）
    await this.ensureFolder(path);
    await adapter.write(
      path,
      formatReviewFile(doc, formatJst(new Date()), { ...this.fullPaths(doc.notePath), images: this.imagePaths(doc) }),
    );
    const mtime = (await adapter.stat(path))?.mtime ?? Date.now();
    this.cache.set(doc.notePath, { doc, mtime });
    this.emit(doc.notePath, doc);
  }

  async readText(notePath: string): Promise<string | null> {
    const path = reviewPathFor(notePath);
    const adapter = this.app.vault.adapter;
    return (await adapter.exists(path)) ? adapter.read(path) : null;
  }

  /** ノートの名前を変えた・移したとき、レビューファイルも付いて行かせる */
  async rename(oldNotePath: string, newNotePath: string): Promise<void> {
    const adapter = this.app.vault.adapter;
    const oldPath = reviewPathFor(oldNotePath);
    if (!(await adapter.exists(oldPath))) return;
    const doc = parseReviewFile(await adapter.read(oldPath), newNotePath);
    doc.notePath = newNotePath;
    this.cache.delete(oldNotePath);
    // AI に渡す画像のフォルダも一緒に移す（移した先に同じ名前が無いときだけ）
    const oldDir = reviewAssetDir(oldNotePath);
    const newDir = reviewAssetDir(newNotePath);
    if ((await adapter.exists(oldDir)) && !(await adapter.exists(newDir))) {
      await this.ensureFolder(`${newDir}/x`);
      await adapter.rmdir(newDir, false);
      await adapter.rename(oldDir, newDir);
    }
    await this.save(doc);
    await adapter.remove(oldPath);
  }

  onChange(notePath: string, listener: Listener): () => void {
    let set = this.listeners.get(notePath);
    if (!set) this.listeners.set(notePath, (set = new Set()));
    set.add(listener);
    return () => set?.delete(listener);
  }

  private emit(notePath: string, doc: ReviewDoc): void {
    for (const l of this.listeners.get(notePath) ?? []) l(doc);
  }

  private async ensureFolder(filePath: string): Promise<void> {
    const adapter = this.app.vault.adapter;
    const parts = filePath.split("/").slice(0, -1);
    let cur = "";
    for (const part of parts) {
      cur = cur ? `${cur}/${part}` : part;
      if (!(await adapter.exists(cur))) await adapter.mkdir(cur);
    }
  }
}
