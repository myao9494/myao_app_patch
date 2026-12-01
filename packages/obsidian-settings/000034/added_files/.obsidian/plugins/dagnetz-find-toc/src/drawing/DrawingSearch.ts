/**
 * ノートに貼り付けた Excalidraw の図の中の文字を検索する（検索だけ。置換はしない）。
 * 図のファイルの文字は、ファイルの更新日時ごとに覚えておき、変わったときだけ読み直す。
 */
import { TFile, type App } from "obsidian";
import { findMatches, MATCH_LIMIT, type FindOptions, type TextRange } from "../find/searchQuery";
import { findEmbedLinks, normalizeDrawingText, parseTextElements, type EmbedLink } from "./excalidrawText";

export interface DrawingMatch {
  file: TFile;
  link: EmbedLink;
  elementId: string | null;
  /** 整えた（折り返しの改行を除いた）図の文字 */
  text: string;
  from: number;
  to: number;
}

interface CachedDrawing {
  mtime: number;
  elements: { id: string | null; text: string }[];
}

export function isExcalidrawFile(app: App, file: TFile): boolean {
  if (file.extension !== "md") return false;
  if (file.path.endsWith(".excalidraw.md")) return true;
  return app.metadataCache.getFileCache(file)?.frontmatter?.["excalidraw-plugin"] != null;
}

export class DrawingSearch {
  private cache = new Map<string, CachedDrawing>();

  constructor(private app: App) {}

  private async load(file: TFile): Promise<CachedDrawing> {
    const cached = this.cache.get(file.path);
    if (cached && cached.mtime === file.stat.mtime) return cached;
    const content = await this.app.vault.cachedRead(file);
    const entry: CachedDrawing = {
      mtime: file.stat.mtime,
      elements: parseTextElements(content).map((e) => ({ id: e.id, text: normalizeDrawingText(e.text) })),
    };
    this.cache.set(file.path, entry);
    return entry;
  }

  /** ノートの本文に貼り付けた図を探し、その中の一致を返す。scopes があれば、その中の埋め込みだけ */
  async search(noteText: string, sourcePath: string, options: FindOptions, scopes?: TextRange[]): Promise<DrawingMatch[]> {
    if (!options.query) return [];
    const matches: DrawingMatch[] = [];
    for (const link of findEmbedLinks(noteText)) {
      if (scopes && !scopes.some((s) => link.from >= s.from && link.to <= s.to)) continue;
      const file = this.app.metadataCache.getFirstLinkpathDest(link.linkpath, sourcePath);
      if (!(file instanceof TFile) || !isExcalidrawFile(this.app, file)) continue;
      const drawing = await this.load(file);
      for (const element of drawing.elements) {
        const result = findMatches(element.text, options);
        if (result.error) return [];
        for (const m of result.matches) {
          if (m.to <= m.from) continue;
          matches.push({ file, link, elementId: element.id, text: element.text, from: m.from, to: m.to });
          if (matches.length >= MATCH_LIMIT) return matches;
        }
      }
    }
    return matches;
  }
}
