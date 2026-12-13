/**
 * ノートごとのレビュー欄: ノートの画面の左側に、コメントの一覧を出す。
 * 本文を狭めて横に並べる（Find & TOC の右の欄と同じ作り。両方開けば 左=レビュー・中=本文・右=検索）。
 * MarkdownView の子の Component として作り、ビューを閉じれば一緒に消える。
 */
import type { EditorView } from "@codemirror/view";
import { Component, getLinkpath, Menu, Notice, Scope, setIcon, type MarkdownView } from "obsidian";
import { type MarkSpec, setReviewMarks } from "../editor/reviewHighlight";
import { embedNear, findAnchor, findEmbed, headingAt, lineAt, matchesLink, type TextRange } from "../review/anchor";
import {
  formatJst,
  newId,
  type ReviewComment,
  type ReviewDoc,
  type ReviewKind,
  type ReviewStatus,
  STATUS_LABEL,
} from "../review/model";
import { type ImageExporter, isImageFile, mediaOf, resolveTargetFile } from "../review/imageExport";
import { buildAiPrompt, hasPromptImages } from "../review/prompt";
import { type ImageInfo, type Region, regionFromDrag } from "../review/region";
import { cropImagePath } from "../review/reviewFile";
import type { ReviewStore } from "../review/ReviewStore";
import { openCommentModal } from "../ui/CommentModal";

export interface ReviewHost {
  store: ReviewStore;
  exporter: ImageExporter;
  showOnlyOpen: boolean;
  setShowOnlyOpen(value: boolean): void;
  closePanel(panel: ReviewPanel): void;
}

const HAS_PANEL_CLASS = "drv-has-panel";
const FIGURE_CLASS = "drv-figure-commented";
const FIGURE_ACTIVE_CLASS = "drv-figure-active";
const EMBED_SELECTOR = ".internal-embed";
/** AI がレビューファイルを書き換えたかを確かめる間隔 */
const POLL_MS = 2000;

export function editorViewOf(view: MarkdownView): EditorView | null {
  if (view.getMode() !== "source") return null;
  const cm = (view.editor as unknown as { cm?: EditorView }).cm;
  return cm ?? null;
}

export class ReviewPanel extends Component {
  private panelEl!: HTMLElement;
  private headerCountEl!: HTMLElement;
  private filterButton!: HTMLElement;
  private listEl!: HTMLElement;
  private figureButton!: HTMLElement;
  private regionButton!: HTMLElement;
  private hoveredEmbed: HTMLElement | null = null;
  /** 範囲を囲んでいる最中の、図の上に重ねた層と、それをやめる処理 */
  private drawCleanup: (() => void) | null = null;
  /** 図の上の番号の枠を、図の大きさに合わせて置き直す */
  private resizeObserver: ResizeObserver | null = null;
  private observedMedia = new WeakSet<Element>();
  private mutationObserver: MutationObserver | null = null;
  private overlayTimer: number | null = null;
  /** 札に出す切り出しの絵（id → blob URL と、そのファイルの更新日時） */
  private thumbs = new Map<string, { url: string; mtime: number }>();

  private doc: ReviewDoc = { notePath: "", comments: [] };
  private resolved = new Map<string, TextRange | null>();
  private activeId: string | null = null;
  /** 札の中で直しているコメントの id と、書きかけの中身 */
  private editingId: string | null = null;
  private editingDraft = "";
  /** 札の入力欄のキーの範囲を外す処理（描き直すときに呼ぶ） */
  private editorScopeCleanup: Array<() => void> = [];
  private resolveTimer: number | null = null;
  private unsubscribe: (() => void) | null = null;
  private loadToken = 0;
  focusEditorOnClose = true;

  constructor(
    readonly view: MarkdownView,
    private host: ReviewHost,
  ) {
    super();
  }

  get notePath(): string {
    return this.view.file?.path ?? "";
  }

  onload(): void {
    const contentEl = this.view.contentEl;
    contentEl.addClass(HAS_PANEL_CLASS);
    this.panelEl = contentEl.createDiv({ cls: "drv-panel" });
    // 左側に置く（CSS の order でも前に出すが、DOM の上でも先頭に入れる）
    contentEl.prepend(this.panelEl);
    this.buildHeader();
    this.listEl = this.panelEl.createDiv({ cls: "drv-list" });

    // 図にマウスを乗せたら「コメント」（図全体）と「範囲」（図の中を囲む）のボタンを出す
    this.figureButton = contentEl.createDiv({ cls: "drv-figure-button is-hidden" });
    const whole = this.figureButton.createDiv({ cls: "drv-figure-action", attr: { "aria-label": "この図全体にコメントを付ける" } });
    setIcon(whole.createSpan(), "message-square-plus");
    whole.createSpan({ text: "コメント" });
    this.regionButton = this.figureButton.createDiv({
      cls: "drv-figure-action",
      attr: { "aria-label": "図の中の範囲にコメントを付ける（ドラッグで四角、クリックでピン）" },
    });
    setIcon(this.regionButton.createSpan(), "scan");
    this.regionButton.createSpan({ text: "範囲" });
    this.figureButton.addEventListener("mousedown", (evt) => evt.preventDefault());
    const onAction = (evt: MouseEvent, region: boolean) => {
      evt.preventDefault();
      evt.stopPropagation();
      const embed = this.hoveredEmbed;
      this.hideFigureButton();
      if (!embed) return;
      if (region) this.startRegionDraw(embed);
      else void this.addFigureComment(embed);
    };
    whole.addEventListener("click", (evt) => onAction(evt, false));
    this.regionButton.addEventListener("click", (evt) => onAction(evt, true));

    // 図の上の番号の枠: 図の大きさが変わったら置き直し、図が描き直されたら付け直す
    this.resizeObserver = new ResizeObserver((entries) => {
      for (const entry of entries) {
        const embed = (entry.target as HTMLElement).closest<HTMLElement>(EMBED_SELECTOR);
        const layer = embed?.querySelector<HTMLElement>(":scope > .drv-region-layer");
        if (embed && layer) positionLayer(embed, entry.target as HTMLElement, layer);
      }
    });
    this.mutationObserver = new MutationObserver((records) => {
      const relevant = records.some((r) =>
        Array.from(r.addedNodes).some(
          (n) => n instanceof HTMLElement && !n.className.toString().includes("drv-") && (n.matches?.(`${EMBED_SELECTOR}, img`) || n.querySelector?.(`${EMBED_SELECTOR}, img`)),
        ),
      );
      if (relevant) this.scheduleOverlays();
    });
    this.mutationObserver.observe(contentEl, { childList: true, subtree: true });
    this.registerDomEvent(contentEl, "mouseover", (evt) => this.onMouseOver(evt));
    // 本文がスクロールしたらボタンを隠す（図の中の要素のスクロール、たとえば Excalidraw の道具の欄は無視する）
    this.registerDomEvent(
      contentEl,
      "scroll",
      (evt) => {
        const target = evt.target as Node | null;
        if (this.hoveredEmbed && target && !target.contains(this.hoveredEmbed)) return;
        this.hideFigureButton();
      },
      { capture: true, passive: true },
    );

    // 本文の色付けをクリックしたら、その札へ
    this.registerDomEvent(contentEl, "click", (evt) => {
      const el = (evt.target as HTMLElement | null)?.closest?.("[data-review-id]") as HTMLElement | null;
      if (el && !this.panelEl.contains(el)) this.setActive(el.dataset.reviewId ?? null, true);
    });

    this.registerInterval(window.setInterval(() => void this.pollExternal(), POLL_MS));
    this.registerDomEvent(window, "focus", () => void this.pollExternal());
    void this.loadDoc();
  }

  onunload(): void {
    // 札の中で直しかけのコメントは、欄を閉じるときに保存する
    this.captureDraft();
    const editing = this.editingId ? this.doc.comments.find((c) => c.id === this.editingId) : undefined;
    if (editing && this.editingDraft.trim() && this.editingDraft !== editing.comment) {
      const id = editing.id;
      const value = this.editingDraft;
      void this.mutate((comments) => comments.map((x) => (x.id === id ? { ...x, comment: value } : x)));
    }
    this.editingId = null;
    for (const pop of this.editorScopeCleanup.splice(0)) pop();
    if (this.resolveTimer != null) window.clearTimeout(this.resolveTimer);
    this.unsubscribe?.();
    this.loadToken++;
    this.drawCleanup?.();
    this.mutationObserver?.disconnect();
    this.resizeObserver?.disconnect();
    if (this.overlayTimer != null) window.clearTimeout(this.overlayTimer);
    for (const t of this.thumbs.values()) URL.revokeObjectURL(t.url);
    this.thumbs.clear();
    this.applyMarks([]);
    this.applyFigureMarks(true);
    this.figureButton?.remove();
    this.panelEl?.remove();
    this.view.contentEl.removeClass(HAS_PANEL_CLASS);
    if (this.focusEditorOnClose && this.view.getMode() === "source") this.view.editor.focus();
  }

  /** 同じタブで別のノートを開いたとき */
  onFileChanged(): void {
    this.activeId = null;
    this.editingId = null;
    void this.loadDoc();
  }

  /** 本文が編集されたら、少し待って探し直す */
  scheduleResolve(): void {
    if (this.resolveTimer != null) window.clearTimeout(this.resolveTimer);
    this.resolveTimer = window.setTimeout(() => {
      this.resolveTimer = null;
      this.resolveAll();
      this.render();
    }, 300);
  }

  /** 閲覧モード・編集モードの切り替え */
  onLayoutChange(): void {
    this.resolveAll();
    this.render();
  }

  // ---- 読み込み ----

  private async loadDoc(): Promise<void> {
    const token = ++this.loadToken;
    const path = this.notePath;
    this.unsubscribe?.();
    this.unsubscribe = null;
    if (!path) return;
    const doc = await this.host.store.load(path);
    if (token !== this.loadToken) return;
    this.unsubscribe = this.host.store.onChange(path, (d) => {
      this.doc = d;
      this.resolveAll();
      this.render();
    });
    this.doc = doc;
    this.resolveAll();
    this.render();
    void this.host.store.refreshIfChanged(path);
  }

  private async pollExternal(): Promise<void> {
    if (!this.notePath || document.hidden) return;
    await this.host.store.refreshIfChanged(this.notePath);
  }

  private noteText(): string {
    const cm = editorViewOf(this.view);
    return cm ? cm.state.doc.toString() : this.view.getViewData();
  }

  private resolveAll(): void {
    const text = this.noteText();
    this.resolved.clear();
    for (const c of this.doc.comments) this.resolved.set(c.id, findAnchor(text, c.target, c.line));
  }

  // ---- コメントを付ける ----

  /** 文字列を選んだ状態から（source: エディタの選択、reading: 画面の選択） */
  async addFromSelection(): Promise<boolean> {
    const text = this.noteText();
    let range: TextRange | null = null;
    const cm = editorViewOf(this.view);
    if (cm) {
      const sel = cm.state.selection.main;
      if (!sel.empty) range = { from: sel.from, to: sel.to };
    } else {
      const selected = window.getSelection()?.toString() ?? "";
      if (selected.trim()) {
        range = findAnchor(text, selected, 1);
        if (!range) {
          new Notice("選んだ文字列が本文の Markdown の中に見つかりませんでした。編集モードで選んでください。");
          return true;
        }
      }
    }
    if (!range) return false;
    // 図の埋め込みだけを選んでいたら、図のコメントとして扱う
    const target = text.slice(range.from, range.to);
    const kind: ReviewKind = /^!\[\[[^\]]+\]\]$/.test(target.trim()) ? "figure" : "text";
    await this.addComment(kind, text, kind === "figure" ? trimRange(text, range) : range);
    return true;
  }

  private async addFigureComment(embedEl: HTMLElement): Promise<void> {
    const text = this.noteText();
    const range = this.embedRange(embedEl, text);
    if (!range) return;
    await this.addComment("figure", text, range);
  }

  /** 図の埋め込みの要素から、本文の `![[...]]` の位置 */
  private embedRange(embedEl: HTMLElement, text: string): TextRange | null {
    const src = embedEl.getAttribute("src") ?? "";
    let range: TextRange | null = null;
    const cm = editorViewOf(this.view);
    if (cm) {
      try {
        const pos = cm.posAtDOM(embedEl);
        range = embedNear(text, pos, src || undefined);
      } catch {
        range = null;
      }
    }
    if (!range && src) range = findEmbed(text, getLinkpath(src));
    if (!range) new Notice("この図の埋め込みのリンクが本文に見つかりませんでした。");
    return range;
  }

  /** 図の上に層を重ねて、ドラッグで四角、クリックでピンを付ける。Esc・右クリック・スクロールでやめる */
  private startRegionDraw(embed: HTMLElement): void {
    const media = mediaOf(embed);
    if (!media) return;
    this.drawCleanup?.();
    const rect = media.getBoundingClientRect();
    const layer = document.body.createDiv({ cls: "drv-draw-layer" });
    Object.assign(layer.style, { left: `${rect.left}px`, top: `${rect.top}px`, width: `${rect.width}px`, height: `${rect.height}px` });
    layer.createDiv({ cls: "drv-draw-hint", text: "ドラッグで四角、クリックでピン（Esc でやめる）" });
    const box = layer.createDiv({ cls: "drv-draw-box is-hidden" });
    let start: { x: number; y: number } | null = null;
    const local = (e: PointerEvent) => {
      const r = layer.getBoundingClientRect();
      return { x: e.clientX - r.left, y: e.clientY - r.top };
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== "Escape") return;
      e.preventDefault();
      e.stopPropagation();
      cleanup();
    };
    const onScroll = (e: Event) => {
      if (!layer.contains(e.target as Node)) cleanup();
    };
    const cleanup = () => {
      document.removeEventListener("keydown", onKey, true);
      window.removeEventListener("scroll", onScroll, true);
      window.removeEventListener("resize", cleanup);
      layer.remove();
      if (this.drawCleanup === cleanup) this.drawCleanup = null;
    };
    layer.addEventListener("pointerdown", (e) => {
      e.preventDefault();
      e.stopPropagation();
      if (e.button !== 0) {
        cleanup();
        return;
      }
      layer.setPointerCapture(e.pointerId);
      start = local(e);
    });
    layer.addEventListener("pointermove", (e) => {
      if (!start) return;
      const p = local(e);
      const r = layer.getBoundingClientRect();
      const x = Math.max(0, Math.min(start.x, p.x));
      const y = Math.max(0, Math.min(start.y, p.y));
      Object.assign(box.style, {
        left: `${x}px`,
        top: `${y}px`,
        width: `${Math.min(r.width, Math.max(start.x, p.x)) - x}px`,
        height: `${Math.min(r.height, Math.max(start.y, p.y)) - y}px`,
      });
      box.removeClass("is-hidden");
    });
    layer.addEventListener("pointerup", (e) => {
      if (!start) return;
      const r = layer.getBoundingClientRect();
      const region = regionFromDrag(start, local(e), { width: r.width, height: r.height });
      start = null;
      cleanup();
      void this.addRegionComment(embed, media, region);
    });
    layer.addEventListener("contextmenu", (e) => {
      e.preventDefault();
      cleanup();
    });
    document.addEventListener("keydown", onKey, true);
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", cleanup);
    this.drawCleanup = cleanup;
  }

  private async addRegionComment(embed: HTMLElement, media: HTMLElement, region: Region): Promise<void> {
    const text = this.noteText();
    const range = this.embedRange(embed, text);
    if (!range) return;
    const target = text.slice(range.from, range.to);
    const file = resolveTargetFile(this.view.app, target, this.notePath);
    if (!file) {
      new Notice("この図のファイルが見つかりませんでした。");
      return;
    }
    let source;
    try {
      source = await this.host.exporter.prepareSource(this.notePath, file, isImageFile(file) ? null : media);
    } catch (e) {
      new Notice(`図を読めませんでした: ${String(e)}`);
      return;
    }
    if (!source) {
      new Notice("図を読めませんでした。");
      return;
    }
    await this.addComment("figure", text, range, {
      region,
      image: this.host.exporter.imageInfo(file, source),
      preview: this.host.exporter.cropPreview(source, region),
    });
  }

  private async addComment(
    kind: ReviewKind,
    text: string,
    range: TextRange,
    extra?: { region: Region; image: ImageInfo; preview: string },
  ): Promise<void> {
    const target = text.slice(range.from, range.to);
    const comment = await openCommentModal(this.view.app, { target, kind, preview: extra?.preview });
    if (comment == null) return;
    const now = new Date();
    const entry: ReviewComment = {
      id: newId(now),
      kind,
      status: "open",
      target,
      comment,
      reply: "",
      line: lineAt(text, range.from),
      heading: headingAt(text, range.from),
      created: formatJst(now),
      ...(extra ? { region: extra.region, image: extra.image } : {}),
    };
    this.activeId = entry.id;
    await this.mutate((comments) => [...comments, entry]);
  }

  /** 札の中でコメントを直し始める（窓は出さない。本文が隠れないように） */
  private async startEdit(c: ReviewComment): Promise<void> {
    if (this.editingId === c.id) return;
    await this.commitEdit();
    this.editingId = c.id;
    this.editingDraft = c.comment;
    this.activeId = c.id;
    this.render();
    const ta = this.editorTextarea();
    if (ta) {
      ta.focus();
      ta.setSelectionRange(ta.value.length, ta.value.length);
    }
  }

  /** 直しているコメントを保存して、札を元に戻す（変わっていなければ戻すだけ） */
  private async commitEdit(): Promise<void> {
    if (!this.editingId) return;
    this.captureDraft();
    const id = this.editingId;
    const value = this.editingDraft.replace(/\s+$/, "");
    const current = this.doc.comments.find((c) => c.id === id);
    this.editingId = null;
    if (!current || !value.trim() || value === current.comment) {
      this.render();
      return;
    }
    await this.mutate((comments) => comments.map((x) => (x.id === id ? { ...x, comment: value } : x)));
  }

  private cancelEdit(): void {
    this.editingId = null;
    this.render();
  }

  private editorTextarea(): HTMLTextAreaElement | null {
    return this.listEl?.querySelector<HTMLTextAreaElement>("textarea.drv-card-editor") ?? null;
  }

  /** 札の中の入力欄の今の中身を覚える（一覧を描き直しても消えないように） */
  private captureDraft(): void {
    const ta = this.editorTextarea();
    if (ta) this.editingDraft = ta.value;
  }

  private async setStatus(c: ReviewComment, status: ReviewStatus): Promise<void> {
    await this.mutate((comments) => comments.map((x) => (x.id === c.id ? { ...x, status } : x)));
  }

  private async deleteComment(c: ReviewComment): Promise<void> {
    await this.mutate((comments) => comments.filter((x) => x.id !== c.id));
  }

  /**
   * 保存の前に、レビューファイルを読み直してから変える（AI が書き換えた直後や、欄を開いた直後でも、
   * 既存のコメントを上書きしないように）
   */
  private async mutate(change: (comments: ReviewComment[]) => ReviewComment[]): Promise<void> {
    const path = this.notePath;
    if (!path) return;
    await this.host.store.refreshIfChanged(path);
    const current = await this.host.store.load(path);
    await this.saveDoc(change(current.comments));
  }

  /** 保存するとき、見つかったコメントの行と見出しを今の本文に合わせ、本文の順に並べる */
  private async saveDoc(comments: ReviewComment[]): Promise<void> {
    const text = this.noteText();
    const withPos = comments.map((c, i) => {
      const r = findAnchor(text, c.target, c.line);
      const updated = r ? { ...c, line: lineAt(text, r.from), heading: headingAt(text, r.from) } : c;
      return { c: updated, key: r ? r.from : Number.MAX_SAFE_INTEGER, i };
    });
    withPos.sort((a, b) => a.key - b.key || a.i - b.i);
    const doc: ReviewDoc = { notePath: this.notePath, comments: withPos.map((x) => x.c) };
    try {
      await this.host.store.save(doc);
    } catch (e) {
      new Notice(`レビューファイルを保存できませんでした: ${String(e)}`);
      return;
    }
    await this.exportImages(doc);
  }

  /** 範囲のあるコメントの、AI に渡す画像（印付きの画像・切り出した画像）を作り直す */
  private async exportImages(doc: ReviewDoc): Promise<void> {
    if (!doc.comments.some((c) => c.region)) return;
    try {
      const failed = await this.host.exporter.exportAll(doc, (file) => this.mediaForFile(file.path));
      if (failed.length) new Notice(`AI に渡す画像を作れなかった図があります: ${failed.join("、")}`);
    } catch (e) {
      new Notice(`AI に渡す画像を作れませんでした: ${String(e)}`);
    }
    this.render();
  }

  /** 今の画面に出ている、そのファイルの図の絵 */
  private mediaForFile(path: string): HTMLElement | null {
    for (const el of Array.from(this.view.contentEl.querySelectorAll<HTMLElement>(EMBED_SELECTOR))) {
      const src = el.getAttribute("src");
      if (!src) continue;
      const file = this.view.app.metadataCache.getFirstLinkpathDest(getLinkpath(src), this.notePath);
      if (file?.path === path) {
        const media = mediaOf(el);
        if (media) return media;
      }
    }
    return null;
  }

  // ---- 画面 ----

  private buildHeader(): void {
    const header = this.panelEl.createDiv({ cls: "drv-header" });
    const title = header.createDiv({ cls: "drv-title" });
    title.createSpan({ text: "レビュー" });
    this.headerCountEl = title.createSpan({ cls: "drv-count" });

    const actions = header.createDiv({ cls: "drv-actions" });
    const copy = actions.createDiv({ cls: "clickable-icon", attr: { "aria-label": "AI への依頼文をコピー" } });
    setIcon(copy, "bot");
    copy.addEventListener("click", () => void this.copyPrompt(false));

    this.filterButton = actions.createDiv({ cls: "clickable-icon", attr: { "aria-label": "未対応だけを表示" } });
    setIcon(this.filterButton, "filter");
    this.filterButton.addEventListener("click", () => {
      this.host.setShowOnlyOpen(!this.host.showOnlyOpen);
      this.render();
    });

    const more = actions.createDiv({ cls: "clickable-icon", attr: { "aria-label": "その他" } });
    setIcon(more, "more-horizontal");
    more.addEventListener("click", (evt) => {
      const menu = new Menu();
      menu.addItem((i) => i.setTitle("AI への依頼文をコピー").setIcon("bot").onClick(() => void this.copyPrompt(false)));
      menu.addItem((i) =>
        i.setTitle("依頼文をレビュー全文つきでコピー").setIcon("clipboard-copy").onClick(() => void this.copyPrompt(true)),
      );
      menu.addItem((i) =>
        i.setTitle("AI に渡す画像のフォルダを表示").setIcon("images").onClick(() => this.showImageFolder()),
      );
      menu.addItem((i) =>
        i.setTitle("レビューファイルのパスをコピー").setIcon("link").onClick(() => {
          void navigator.clipboard.writeText(this.host.store.fullPaths(this.notePath).review);
          new Notice("パスをコピーしました");
        }),
      );
      menu.addItem((i) => i.setTitle("レビューファイルを既定のアプリで開く").setIcon("file-text").onClick(() => this.openReviewFile(false)));
      menu.addItem((i) => i.setTitle("レビューファイルをフォルダで表示").setIcon("folder-open").onClick(() => this.openReviewFile(true)));
      menu.addItem((i) => i.setTitle("読み直す").setIcon("refresh-cw").onClick(() => void this.pollExternal()));
      menu.addSeparator();
      menu.addItem((i) => i.setTitle("閉じる").setIcon("x").onClick(() => this.host.closePanel(this)));
      menu.showAtMouseEvent(evt);
    });

    const close = actions.createDiv({ cls: "clickable-icon", attr: { "aria-label": "閉じる" } });
    setIcon(close, "x");
    close.addEventListener("click", () => this.host.closePanel(this));
  }

  private render(): void {
    const comments = this.doc.comments;
    const open = comments.filter((c) => c.status === "open").length;
    this.headerCountEl.setText(comments.length ? `未対応 ${open} / ${comments.length}` : "");
    this.filterButton.toggleClass("is-active", this.host.showOnlyOpen);

    // 描き直しで、直しかけのコメントとカーソルの位置・フォーカスを失わないようにする
    const oldTa = this.editorTextarea();
    const keep = oldTa
      ? { start: oldTa.selectionStart, end: oldTa.selectionEnd, focused: document.activeElement === oldTa, scroll: this.listEl.scrollTop }
      : null;
    this.captureDraft();
    if (this.editingId && !comments.some((c) => c.id === this.editingId)) this.editingId = null;

    for (const pop of this.editorScopeCleanup.splice(0)) pop();
    this.listEl.empty();
    const shown = comments.filter((c) => !this.host.showOnlyOpen || c.status === "open");
    if (shown.length === 0) {
      const empty = this.listEl.createDiv({ cls: "drv-empty" });
      empty.createDiv({ text: comments.length ? "未対応のコメントはありません。" : "コメントはまだありません。" });
      empty.createDiv({ text: "文字列を選んで Control+R（Windows は Alt+R）でコメントを付けます。図はマウスを乗せて「コメント」（図全体）か「範囲」（図の中をドラッグで囲む・クリックでピン）を押します。札を押すと、札の中でコメントを直せます。" });
    }
    const ordered = [...shown].sort((a, b) => this.sortKey(a) - this.sortKey(b));
    for (const c of ordered) this.renderCard(c);

    const newTa = this.editorTextarea();
    if (newTa && keep) {
      this.listEl.scrollTop = keep.scroll;
      if (keep.focused) {
        newTa.focus();
        newTa.setSelectionRange(keep.start, keep.end);
      }
    }

    this.applyMarks(this.markSpecs());
    this.applyFigureMarks(false);
  }

  private sortKey(c: ReviewComment): number {
    const r = this.resolved.get(c.id);
    return r ? r.from : Number.MAX_SAFE_INTEGER;
  }

  private renderCard(c: ReviewComment): void {
    const range = this.resolved.get(c.id) ?? null;
    const card = this.listEl.createDiv({
      cls: `drv-card drv-status-${c.status}${range ? "" : " is-missing"}${c.id === this.activeId ? " is-active" : ""}`,
      attr: { "data-card-id": c.id },
    });

    const top = card.createDiv({ cls: "drv-card-top" });
    top.createSpan({ cls: "drv-card-number", text: `#${this.doc.comments.indexOf(c) + 1}` });
    const icon = top.createSpan({ cls: "drv-card-kind" });
    setIcon(icon, c.region ? "scan" : c.kind === "figure" ? "image" : "highlighter");
    const text = range ? this.noteText() : "";
    top.createSpan({ cls: "drv-card-line", text: range ? `L${lineAt(text, range.from)}` : "見つからない" });
    if (!range) top.setAttr("title", `本文が書き換わり、対象の文字列が見つかりません（前は L${c.line}）`);

    const status = top.createEl("select", { cls: "drv-card-status dropdown" });
    for (const [key, label] of Object.entries(STATUS_LABEL)) {
      const opt = status.createEl("option", { text: label, value: key });
      if (key === c.status) opt.selected = true;
    }
    status.addEventListener("click", (evt) => evt.stopPropagation());
    status.addEventListener("change", () => void this.setStatus(c, status.value as ReviewStatus));

    const menuButton = top.createDiv({ cls: "clickable-icon drv-card-menu", attr: { "aria-label": "操作" } });
    setIcon(menuButton, "more-vertical");
    menuButton.addEventListener("click", (evt) => {
      evt.stopPropagation();
      const menu = new Menu();
      menu.addItem((i) => i.setTitle("コメントを直す").setIcon("pencil").onClick(() => void this.startEdit(c)));
      menu.addItem((i) =>
        i.setTitle("コメントをコピー").setIcon("copy").onClick(() => void navigator.clipboard.writeText(c.comment)),
      );
      menu.addSeparator();
      menu.addItem((i) => i.setTitle("削除").setIcon("trash").setWarning(true).onClick(() => void this.deleteComment(c)));
      menu.showAtMouseEvent(evt);
    });

    card.createDiv({ cls: "drv-card-target", text: c.target });
    if (c.region) {
      const file = resolveTargetFile(this.view.app, c.target, this.notePath);
      if (file && c.image && file.stat.size !== c.image.bytes) {
        card.createDiv({
          cls: "drv-card-warning",
          text: "画像が変わった（範囲がずれているかもしれない）",
          attr: { title: `範囲を付けたときは ${c.image.width}×${c.image.height}px、${c.image.bytes}バイト。今は ${file.stat.size}バイト` },
        });
      }
      const thumb = card.createEl("img", { cls: "drv-card-thumb is-hidden", attr: { alt: "範囲を切り出した絵" } });
      thumb.draggable = false;
      void this.loadThumb(c.id, thumb);
    }
    if (c.id === this.editingId) this.renderEditor(card);
    else card.createDiv({ cls: "drv-card-comment", text: c.comment });
    if (c.reply) {
      const reply = card.createDiv({ cls: "drv-card-reply" });
      reply.createSpan({ cls: "drv-card-reply-label", text: "AI: " });
      reply.createSpan({ text: c.reply });
    }
    card.createDiv({ cls: "drv-card-date", text: c.created });

    // 札を押したら、本文の対象を見せて（フォーカスは移さない）、札の中で直せるようにする
    card.addEventListener("click", (evt) => {
      if ((evt.target as HTMLElement).closest(".drv-card-edit")) return;
      this.reveal(c);
      if (this.editingId === c.id) return;
      void this.startEdit(c);
    });
  }

  private renderEditor(card: HTMLElement): void {
    const box = card.createDiv({ cls: "drv-card-edit" });
    const ta = box.createEl("textarea", { cls: "drv-card-editor" });
    ta.value = this.editingDraft;
    ta.placeholder = "レビューのコメント（そのまま AI に渡ります）";
    const fit = () => {
      ta.style.height = "auto";
      ta.style.height = `${Math.min(ta.scrollHeight + 2, 400)}px`;
    };
    ta.addEventListener("input", () => {
      this.editingDraft = ta.value;
      fit();
    });
    // Cmd+Enter などは Obsidian のホットキーが先に取るので、入力欄にフォーカスがあるあいだだけキーの範囲（Scope）を足す
    const scope = new Scope(this.view.app.scope);
    scope.register(["Mod"], "Enter", (evt) => {
      if (evt.isComposing) return;
      evt.preventDefault();
      void this.commitEdit();
      return false;
    });
    scope.register(["Ctrl"], "Enter", (evt) => {
      if (evt.isComposing) return;
      evt.preventDefault();
      void this.commitEdit();
      return false;
    });
    scope.register([], "Escape", (evt) => {
      if (evt.isComposing) return;
      evt.preventDefault();
      this.cancelEdit();
      return false;
    });
    let pushed = false;
    const pop = () => {
      if (pushed) this.view.app.keymap.popScope(scope);
      pushed = false;
    };
    ta.addEventListener("focus", () => {
      if (!pushed) this.view.app.keymap.pushScope(scope);
      pushed = true;
    });
    ta.addEventListener("blur", pop);
    // 描き直しや欄を閉じるときにも外す
    this.editorScopeCleanup.push(pop);
    const row = box.createDiv({ cls: "drv-card-edit-row" });
    row.createSpan({ cls: "drv-card-edit-hint", text: "Ctrl/Cmd+Enter で保存、Esc でやめる" });
    const cancel = row.createEl("button", { text: "キャンセル" });
    const save = row.createEl("button", { text: "保存", cls: "mod-cta" });
    cancel.addEventListener("click", () => this.cancelEdit());
    save.addEventListener("click", () => void this.commitEdit());
    window.requestAnimationFrame(fit);
  }

  private setActive(id: string | null, scrollCard: boolean): void {
    this.activeId = id;
    for (const el of Array.from(this.listEl.querySelectorAll<HTMLElement>(".drv-card"))) {
      el.toggleClass("is-active", el.dataset.cardId === id);
      if (scrollCard && el.dataset.cardId === id) el.scrollIntoView({ block: "nearest" });
    }
    this.applyMarks(this.markSpecs());
    this.applyFigureMarks(false);
  }

  /** 札を押したら本文の対象へスクロールして選ぶ（入力は札に残すので、エディタへフォーカスは移さない） */
  private reveal(c: ReviewComment): void {
    const range = this.resolved.get(c.id);
    if (!range) {
      return;
    }
    const cm = editorViewOf(this.view);
    if (cm) {
      const editor = this.view.editor;
      const from = editor.offsetToPos(range.from);
      const to = editor.offsetToPos(range.to);
      // 図は選ぶと埋め込みのリンクの文字に戻ってしまうので、選ばずにスクロールだけする
      if (c.kind !== "figure") editor.setSelection(from, to);
      editor.scrollIntoView({ from, to }, true);
      return;
    }
    // 閲覧モード: 行へスクロール
    const text = this.noteText();
    this.view.setEphemeralState({ line: lineAt(text, range.from) - 1 });
  }

  private markSpecs(): MarkSpec[] {
    const specs: MarkSpec[] = [];
    for (const c of this.doc.comments) {
      const r = this.resolved.get(c.id);
      if (!r || c.kind === "figure") continue;
      if (this.host.showOnlyOpen && c.status !== "open") continue;
      specs.push({ id: c.id, from: r.from, to: r.to, status: c.status, comment: c.comment, active: c.id === this.activeId });
    }
    return specs;
  }

  private applyMarks(specs: MarkSpec[]): void {
    const cm = editorViewOf(this.view);
    if (cm) cm.dispatch({ effects: setReviewMarks.of(specs) });
  }

  /** コメントの付いた図に枠を付ける（埋め込みの src と、対象の `![[...]]` を突き合わせる） */
  private applyFigureMarks(clear: boolean): void {
    const embeds = Array.from(this.view.contentEl.querySelectorAll<HTMLElement>(EMBED_SELECTOR));
    const figures = clear
      ? []
      : this.doc.comments.filter(
          (c) => c.kind === "figure" && !c.region && this.resolved.get(c.id) && (!this.host.showOnlyOpen || c.status === "open"),
        );
    this.applyRegionOverlays(embeds, clear);
    for (const el of embeds) {
      const src = el.getAttribute("src") ?? "";
      const hits = figures.filter((c) => src && targetLinkMatches(c.target, src));
      el.toggleClass(FIGURE_CLASS, hits.length > 0);
      el.toggleClass(FIGURE_ACTIVE_CLASS, hits.some((c) => c.id === this.activeId));
      if (hits.length) {
        el.setAttr("data-review-id", hits[0].id);
        el.setAttr("title", hits.map((c) => c.comment).join("\n---\n"));
      } else if (el.hasAttribute("data-review-id")) {
        el.removeAttribute("data-review-id");
        el.removeAttribute("title");
      }
    }
  }

  private onMouseOver(evt: MouseEvent): void {
    const target = evt.target as HTMLElement | null;
    if (!target || this.figureButton.contains(target)) return;
    const embed = target.closest?.(EMBED_SELECTOR) as HTMLElement | null;
    if (!embed || this.panelEl.contains(embed)) {
      if (this.hoveredEmbed && !this.hoveredEmbed.contains(target)) this.hideFigureButton();
      return;
    }
    if (embed === this.hoveredEmbed) return;
    this.hoveredEmbed = embed;
    // 図は新しい描画で作り直されるので、次に一覧を描いたときにも枠が付くよう、ここでも付け直す
    this.applyFigureMarks(false);
    const host = this.view.contentEl.getBoundingClientRect();
    const rect = embed.getBoundingClientRect();
    this.figureButton.style.top = `${Math.max(rect.top - host.top + 4, 4)}px`;
    this.figureButton.style.left = `${rect.left - host.left + 4}px`;
    this.regionButton.toggleClass("is-hidden", !mediaOf(embed));
    this.figureButton.removeClass("is-hidden");
  }

  private hideFigureButton(): void {
    this.hoveredEmbed = null;
    this.figureButton?.addClass("is-hidden");
  }

  private scheduleOverlays(): void {
    if (this.overlayTimer != null) window.clearTimeout(this.overlayTimer);
    this.overlayTimer = window.setTimeout(() => {
      this.overlayTimer = null;
      this.applyFigureMarks(false);
    }, 150);
  }

  /** 範囲のあるコメントを、図の上に番号付きの枠（ピン）で重ねて出す。図そのものは変えない */
  private applyRegionOverlays(embeds: HTMLElement[], clear: boolean): void {
    const regions = clear
      ? []
      : this.doc.comments
          .map((c, i) => ({ c, n: i + 1 }))
          .filter(({ c }) => c.region && this.resolved.get(c.id) && (!this.host.showOnlyOpen || c.status === "open"));
    for (const el of embeds) {
      const src = el.getAttribute("src") ?? "";
      const hits = regions.filter(({ c }) => src && targetLinkMatches(c.target, src));
      let layer = el.querySelector<HTMLElement>(":scope > .drv-region-layer");
      const media = mediaOf(el);
      if (!hits.length || !media) {
        layer?.remove();
        el.removeClass("drv-has-regions");
        continue;
      }
      el.addClass("drv-has-regions");
      if (!layer) layer = el.createDiv({ cls: "drv-region-layer" });
      positionLayer(el, media, layer);
      if (!this.observedMedia.has(media)) {
        this.observedMedia.add(media);
        this.resizeObserver?.observe(media);
      }
      const sig = JSON.stringify(hits.map(({ c, n }) => [c.id, n, c.status, c.region, c.id === this.activeId]));
      if (layer.dataset.sig === sig) continue;
      layer.dataset.sig = sig;
      layer.empty();
      for (const { c, n } of hits) {
        const r = c.region!;
        const mark = layer.createDiv({
          cls: `drv-region drv-region-${r.shape} drv-status-${c.status}${c.id === this.activeId ? " is-active" : ""}`,
          attr: { "data-region-id": c.id, title: c.comment },
        });
        Object.assign(mark.style, { left: `${r.x}%`, top: `${r.y}%` });
        if (r.shape === "rect") Object.assign(mark.style, { width: `${r.w}%`, height: `${r.h}%` });
        mark.createSpan({ cls: "drv-region-label", text: String(n) });
        // 本文のエディタにクリックを渡さない（埋め込みのリンクの文字に戻らないように）
        mark.addEventListener("mousedown", (evt) => {
          evt.preventDefault();
          evt.stopPropagation();
        });
        mark.addEventListener("click", (evt) => {
          evt.preventDefault();
          evt.stopPropagation();
          this.setActive(c.id, true);
        });
      }
    }
  }

  /** 札に、範囲を切り出した絵を出す（書き出した PNG を読む。書き出し直したら読み直す） */
  private async loadThumb(id: string, img: HTMLImageElement): Promise<void> {
    const path = cropImagePath(this.notePath, id);
    const adapter = this.view.app.vault.adapter;
    const stat = await adapter.stat(path);
    if (!stat) return;
    let entry = this.thumbs.get(id);
    if (!entry || entry.mtime !== stat.mtime) {
      const data = await adapter.readBinary(path);
      if (entry) URL.revokeObjectURL(entry.url);
      entry = { url: URL.createObjectURL(new Blob([data], { type: "image/png" })), mtime: stat.mtime };
      this.thumbs.set(id, entry);
    }
    img.src = entry.url;
    img.removeClass("is-hidden");
  }

  // ---- AI へ ----

  private async copyPrompt(withText: boolean): Promise<void> {
    if (!this.notePath) return;
    const reviewText = withText ? await this.host.store.readText(this.notePath) : null;
    if (!this.doc.comments.length) {
      new Notice("コメントがありません。");
      return;
    }
    // 範囲の画像を、今のレビューファイルの番号で作り直してから渡す
    await this.exportImages(this.doc);
    const full = this.host.store.fullPaths(this.notePath);
    const images = this.host.store.aiImages(this.doc);
    const prompt = buildAiPrompt({
      notePath: full.note,
      reviewPath: full.review,
      reviewText: reviewText ?? undefined,
      images,
    });
    await navigator.clipboard.writeText(prompt);
    const count = images.marked.length + images.crops.length;
    if (withText && hasPromptImages(images)) {
      // チャットの AI はパスを開けないので、画像を添付してもらう
      new Notice(
        `依頼文（レビュー全文つき）をコピーしました。チャットに貼るときは、AI に渡す画像（${count} 枚）も添付してください。画像のフォルダを開きます。`,
        8000,
      );
      this.showImageFolder();
    } else {
      new Notice(
        withText
          ? "依頼文（レビュー全文つき）をコピーしました"
          : hasPromptImages(images)
            ? `AI への依頼文をコピーしました（開いてほしい画像 ${count} 枚のパスつき）`
            : "AI への依頼文をコピーしました",
      );
    }
  }

  /** AI に渡す画像のフォルダを、OS のファイルの画面で開く（印付きの画像を選んだ状態で） */
  private showImageFolder(): void {
    const app = this.view.app as unknown as { showInFolder?: (path: string) => void };
    const rel = this.host.store.aiImagePaths(this.doc);
    const first = rel.marked[0] ?? rel.crops[0]?.path;
    if (!first) {
      new Notice("AI に渡す画像はまだありません（図の範囲へのコメントを付けると作られます）。");
      return;
    }
    if (app.showInFolder) app.showInFolder(first);
    else new Notice(this.host.store.fullPaths(this.notePath).base ?? first);
  }

  private openReviewFile(inFolder: boolean): void {
    const app = this.view.app as unknown as {
      openWithDefaultApp?: (path: string) => void;
      showInFolder?: (path: string) => void;
    };
    const path = this.host.store.reviewPath(this.notePath);
    if (!this.doc.comments.length) {
      new Notice("まだレビューファイルがありません。");
      return;
    }
    if (inFolder && app.showInFolder) app.showInFolder(path);
    else if (!inFolder && app.openWithDefaultApp) app.openWithDefaultApp(path);
    else new Notice(path);
  }
}

/** 番号の枠の層を、埋め込みの中の絵にぴったり重ねる */
function positionLayer(embed: HTMLElement, media: HTMLElement, layer: HTMLElement): void {
  const er = embed.getBoundingClientRect();
  const mr = media.getBoundingClientRect();
  Object.assign(layer.style, {
    left: `${mr.left - er.left + embed.scrollLeft}px`,
    top: `${mr.top - er.top + embed.scrollTop}px`,
    width: `${mr.width}px`,
    height: `${mr.height}px`,
  });
}

function trimRange(text: string, r: TextRange): TextRange {
  let { from, to } = r;
  while (from < to && /\s/.test(text[from])) from++;
  while (to > from && /\s/.test(text[to - 1])) to--;
  return { from, to };
}

/** 対象 `![[図_x.excalidraw|1475]]` が、埋め込みの要素の src（`図_x.excalidraw`）と同じ図か */
function targetLinkMatches(target: string, src: string): boolean {
  const m = /^!\[\[([^\]]+)\]\]$/.exec(target.trim());
  return m != null && matchesLink(m[1], src);
}
