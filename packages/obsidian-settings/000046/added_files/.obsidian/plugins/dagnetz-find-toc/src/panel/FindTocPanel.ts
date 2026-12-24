/**
 * ノートごとの欄: ノートの画面の右側に、上に検索・置換（VS Code の検索ウィジェット風）、下に目次を出す。
 * 本文（.markdown-source-view / .markdown-reading-view）を狭めて横に並べる。
 * MarkdownView の子の Component として作り、ビューを閉じれば一緒に消える。
 */
import { EditorView } from "@codemirror/view";
import { Component, getLinkpath, Notice, Platform, setIcon, type MarkdownView, type TFile } from "obsidian";
import type { DrawingMatch, DrawingSearch } from "../drawing/DrawingSearch";
import { snippetParts } from "../drawing/excalidrawText";
import { editorViewOf, FindSession, type FindState } from "../FindSession";
import type { SearchHistory } from "../find/history";
import { findWidgetKeyAction, type FindWidgetAction } from "../find/keys";
import { formatMatchCount } from "../find/navigation";
import { findHeadingNumberEdits } from "../toc/headingNumbers";
import { countMatchesPerHeading, currentHeadingIndex, parseHeadings, type Heading } from "../toc/headings";

export interface FindTocHost {
  history: SearchHistory;
  drawingSearch: DrawingSearch;
  replaceExpanded: boolean;
  /** 新しい欄の検索語・切り替えの初期値（最後に使った値） */
  lastState: Partial<FindState>;
  persist(session: FindSession): void;
  closePanel(panel: FindTocPanel): void;
}

type ToggleKey = "matchCase" | "wholeWord" | "regex" | "preserveCase";

const MOD = Platform.isMacOS ? "Cmd+Option+" : "Alt+";
const HAS_PANEL_CLASS = "dft-has-panel";
const DRAWING_MATCH_CLASS = "dft-drawing-has-match";
const DRAWING_CURRENT_CLASS = "dft-drawing-current";
/** 図の中の一致の一覧に出す最大の件数 */
const DRAWING_LIST_LIMIT = 300;

export class FindTocPanel extends Component {
  readonly session: FindSession;
  private panelEl!: HTMLElement;
  private findArea!: HTMLElement;
  private findInput!: HTMLTextAreaElement;
  private replaceInput!: HTMLTextAreaElement;
  private replaceRow!: HTMLElement;
  private expandButton!: HTMLElement;
  private countEl!: HTMLElement;
  private messageEl!: HTMLElement;
  private tocEl!: HTMLElement;
  private drawingEl!: HTMLElement;
  private toggleButtons = new Map<ToggleKey | "inSelection", HTMLElement>();

  private headings: Heading[] = [];
  private headingsSource: string | null = null;
  private tocItems: HTMLElement[] = [];
  private tocTimer: number | null = null;
  private scrollFrame: number | null = null;
  private drawingMatches: DrawingMatch[] = [];
  private drawingKey: string | null = null;
  private drawingTimer: number | null = null;
  private drawingToken = 0;
  /** 閉じるときにエディタへフォーカスを戻すか */
  focusEditorOnClose = true;

  constructor(
    readonly view: MarkdownView,
    private host: FindTocHost,
  ) {
    super();
    this.session = new FindSession(host.lastState);
    this.session.setTarget(view);
  }

  onload(): void {
    const contentEl = this.view.contentEl;
    contentEl.addClass(HAS_PANEL_CLASS);
    this.panelEl = contentEl.createDiv({ cls: "dft-panel" });
    this.findArea = this.panelEl.createDiv({ cls: "dft-find" });
    this.buildFindArea(this.findArea);
    this.drawingEl = this.panelEl.createDiv({ cls: "dft-drawings is-hidden" });
    this.tocEl = this.panelEl.createDiv({ cls: "dft-toc" });

    this.register(this.session.onChange(() => this.render()));
    // ノートのスクロールに合わせて「今いる見出し」を変える（scroll は伝わらないのでキャプチャで受ける）
    this.registerDomEvent(contentEl, "scroll", (evt) => this.onNoteScroll(evt), { capture: true, passive: true });
    this.render();
  }

  onunload(): void {
    if (this.tocTimer != null) window.clearTimeout(this.tocTimer);
    if (this.scrollFrame != null) window.cancelAnimationFrame(this.scrollFrame);
    if (this.drawingTimer != null) window.clearTimeout(this.drawingTimer);
    this.drawingToken++;
    this.drawingMatches = [];
    this.applyEmbedHighlights();
    this.session.destroy();
    this.panelEl?.remove();
    this.view.contentEl.removeClass(HAS_PANEL_CLASS);
    if (this.focusEditorOnClose && this.view.getMode() === "source") this.view.editor.focus();
  }

  /** 開いた直後: 選択またはカーソル位置の単語で検索を始め、検索欄（または置換欄）へ */
  start(replace: boolean): void {
    this.session.open();
    this.focusInput(replace);
  }

  /** 対象のノートの中身が別のファイルに変わったとき */
  onFileChanged(): void {
    this.session.resetScopes();
    this.headingsSource = null;
    this.drawingKey = null;
    this.session.refreshNow();
  }

  /** 保管庫のファイルが変わったとき: 貼り付けている図なら検索し直す */
  onVaultModify(file: TFile): void {
    if (this.drawingMatches.some((m) => m.file === file) || this.embedsFile(file)) {
      this.drawingKey = null;
      this.scheduleDrawingSearch();
    }
  }

  private embedsFile(file: TFile): boolean {
    const links = this.view.file ? this.view.app.metadataCache.getFileCache(this.view.file)?.embeds ?? [] : [];
    return links.some(
      (e) => this.view.app.metadataCache.getFirstLinkpathDest(getLinkpath(e.link), this.view.file?.path ?? "") === file,
    );
  }

  // ---- 検索欄 ----

  private buildFindArea(area: HTMLElement): void {
    const findRow = area.createDiv({ cls: "dft-row" });
    this.expandButton = findRow.createDiv({ cls: "dft-expand clickable-icon", attr: { "aria-label": "置換の切り替え" } });
    this.expandButton.addEventListener("click", () => this.setReplaceExpanded(!this.host.replaceExpanded));

    const findBox = findRow.createDiv({ cls: "dft-input-box" });
    this.findInput = this.createInput(findBox, "検索", "find");
    const toggles = findBox.createDiv({ cls: "dft-toggles" });
    this.createToggle(toggles, "matchCase", "Aa", `大文字と小文字を区別する (${MOD}C)`);
    this.createToggle(toggles, "wholeWord", "ab", `単語単位で検索する (${MOD}W)`, "dft-toggle-word");
    this.createToggle(toggles, "regex", ".*", `正規表現を使用する (${MOD}R)`);

    const navRow = area.createDiv({ cls: "dft-row dft-nav-row" });
    this.countEl = navRow.createDiv({ cls: "dft-count" });
    this.createIconButton(navRow, "arrow-up", "前の一致 (Shift+Enter)", () => this.runAction("prev"));
    this.createIconButton(navRow, "arrow-down", "次の一致 (Enter)", () => this.runAction("next"));
    const inSel = this.createIconButton(navRow, "text-select", `選択範囲内を検索 (${MOD}L)`, () =>
      this.runAction("toggleInSelection"),
    );
    inSel.addClass("dft-toggle");
    this.toggleButtons.set("inSelection", inSel);
    this.createIconButton(navRow, "list-x", "見出しの手書きの番号を消す（## 1. 概要 → ## 概要）", () =>
      this.removeHeadingNumbers(),
    );
    const fKey = Platform.isMacOS ? "Cmd+F" : "Ctrl+F";
    this.createIconButton(navRow, "x", `閉じる (Esc / ${fKey})`, () => this.runAction("close"));

    this.replaceRow = area.createDiv({ cls: "dft-row dft-replace-row" });
    const replaceBox = this.replaceRow.createDiv({ cls: "dft-input-box" });
    this.replaceInput = this.createInput(replaceBox, "置換", "replace");
    const replaceToggles = replaceBox.createDiv({ cls: "dft-toggles" });
    this.createToggle(replaceToggles, "preserveCase", "AB", `大文字と小文字を保持する (${MOD}P)`);
    const replaceButtons = this.replaceRow.createDiv({ cls: "dft-replace-buttons" });
    const mod = Platform.isMacOS ? "Cmd" : "Ctrl";
    this.createIconButton(replaceButtons, "replace", `置換 (Enter / ${mod}+Shift+1)`, () => this.runAction("replaceOne"));
    this.createIconButton(
      replaceButtons,
      "replace-all",
      `すべて置換 (${mod}+Enter / ${mod}+${Platform.isMacOS ? "Option" : "Alt"}+Enter)`,
      () => this.runAction("replaceAll"),
    );

    this.messageEl = area.createDiv({ cls: "dft-message" });

    this.findInput.value = this.session.state.query;
    this.replaceInput.value = this.session.state.replaceText;
    this.setReplaceExpanded(this.host.replaceExpanded, false);
  }

  private createInput(parent: HTMLElement, placeholder: string, field: "find" | "replace"): HTMLTextAreaElement {
    const input = parent.createEl("textarea", { cls: "dft-input", attr: { rows: "1", placeholder, spellcheck: "false" } });
    input.addEventListener("input", () => {
      this.autoGrow(input);
      if (field === "find") this.session.setQuery(input.value);
      else this.session.setReplaceText(input.value);
      this.host.persist(this.session);
    });
    input.addEventListener("keydown", (evt) => this.onInputKeyDown(evt, input, field));
    return input;
  }

  private createToggle(parent: HTMLElement, key: ToggleKey, label: string, tooltip: string, extraCls?: string): void {
    const button = parent.createDiv({ cls: "dft-toggle", text: label, attr: { "aria-label": tooltip, role: "checkbox" } });
    if (extraCls) button.addClass(extraCls);
    button.addEventListener("mousedown", (evt) => evt.preventDefault());
    button.addEventListener("click", () => this.runAction(TOGGLE_ACTIONS[key]));
    this.toggleButtons.set(key, button);
  }

  private createIconButton(parent: HTMLElement, icon: string, tooltip: string, onClick: () => void): HTMLElement {
    const button = parent.createDiv({ cls: "dft-icon-button clickable-icon", attr: { "aria-label": tooltip } });
    setIcon(button, icon);
    button.addEventListener("mousedown", (evt) => evt.preventDefault());
    button.addEventListener("click", onClick);
    return button;
  }

  private autoGrow(input: HTMLTextAreaElement): void {
    input.style.height = "auto";
    input.style.height = `${input.scrollHeight}px`;
  }

  private onInputKeyDown(evt: KeyboardEvent, input: HTMLTextAreaElement, field: "find" | "replace"): void {
    const action = findWidgetKeyAction(evt, field, Platform.isMacOS);
    if (action) {
      evt.preventDefault();
      evt.stopPropagation();
      if (action === "insertNewline") {
        input.setRangeText("\n", input.selectionStart, input.selectionEnd, "end");
        input.dispatchEvent(new Event("input"));
        return;
      }
      this.runAction(action);
      return;
    }
    // ↑↓ で検索語の履歴（複数行の入力では行の移動を優先する）
    const plainArrow =
      (evt.key === "ArrowUp" || evt.key === "ArrowDown") && !evt.altKey && !evt.metaKey && !evt.ctrlKey && !evt.shiftKey;
    if (field === "find" && plainArrow) {
      if (input.value.includes("\n") || evt.isComposing) return;
      const value = evt.key === "ArrowUp" ? this.host.history.previous(input.value) : this.host.history.next(input.value);
      evt.preventDefault();
      if (value != null) {
        input.value = value;
        this.autoGrow(input);
        this.session.setQuery(value);
        input.select();
      }
    }
  }

  runAction(action: FindWidgetAction): void {
    const s = this.session;
    switch (action) {
      case "next":
        this.host.history.add(s.state.query);
        s.next();
        break;
      case "prev":
        this.host.history.add(s.state.query);
        s.prev();
        break;
      case "toggleCase":
        s.toggle("matchCase");
        break;
      case "toggleWord":
        s.toggle("wholeWord");
        break;
      case "toggleRegex":
        s.toggle("regex");
        break;
      case "togglePreserveCase":
        s.toggle("preserveCase");
        break;
      case "toggleInSelection":
        s.toggleInSelection();
        break;
      case "replaceOne":
        this.host.history.add(s.state.query);
        s.replaceOne();
        break;
      case "replaceAll":
        this.host.history.add(s.state.query);
        s.replaceAll();
        break;
      case "close":
        this.host.history.add(s.state.query);
        this.host.persist(s);
        this.host.closePanel(this);
        return;
      default:
        break;
    }
    this.host.persist(s);
  }

  private setReplaceExpanded(expanded: boolean, save = true): void {
    this.host.replaceExpanded = expanded;
    this.replaceRow.toggleClass("is-hidden", !expanded);
    setIcon(this.expandButton, expanded ? "chevron-down" : "chevron-right");
    if (save) this.host.persist(this.session);
  }

  focusInput(replace: boolean): void {
    if (replace) this.setReplaceExpanded(true);
    this.findInput.value = this.session.state.query;
    this.autoGrow(this.findInput);
    const input = replace ? this.replaceInput : this.findInput;
    window.setTimeout(() => {
      input.focus();
      input.select();
    }, 0);
  }

  // ---- 表示の更新 ----

  private render(): void {
    if (!this.findInput) return;
    const s = this.session;
    const state = s.state;
    if (document.activeElement !== this.findInput && this.findInput.value !== state.query) {
      this.findInput.value = state.query;
      this.autoGrow(this.findInput);
    }
    for (const [key, button] of this.toggleButtons) {
      const on = key === "inSelection" ? state.inSelection : state[key];
      button.toggleClass("is-active", on);
      button.setAttr("aria-checked", String(on));
    }

    const editable = editorViewOf(this.view) != null;
    this.findArea.toggleClass("is-disabled", !editable);
    this.messageEl.empty();
    if (!editable) {
      this.messageEl.setText("閲覧モードでは検索・置換を使えません。");
      const button = this.messageEl.createEl("button", { text: "編集モードに切り替える" });
      button.addEventListener("click", () => void this.switchToEditMode());
    } else if (s.error) {
      this.messageEl.setText(`正規表現が正しくありません: ${s.error}`);
    }
    this.findInput.toggleClass("is-invalid", s.error != null);
    this.countEl.setText(state.query && editable ? formatMatchCount(s.current, s.matches.length, s.limitHit) : "");
    this.countEl.toggleClass("is-empty", !!state.query && editable && s.matches.length === 0);

    this.scheduleTocUpdate();
    this.scheduleDrawingSearch();
  }

  /** 見出しの手書きの番号（## 1. 概要 など）をまとめて消す。1回の変更にまとめる（Undo 1回で戻る） */
  private removeHeadingNumbers(): void {
    const cm = editorViewOf(this.view);
    if (!cm) {
      new Notice("見出しの番号は編集モードで消せます");
      return;
    }
    const edits = findHeadingNumberEdits(cm.state.doc.toString());
    if (edits.length === 0) {
      new Notice("番号の付いた見出しはありません");
      return;
    }
    cm.dispatch({ changes: edits.map((e) => ({ from: e.from, to: e.to, insert: "" })), userEvent: "delete.heading-numbers" });
    new Notice(`見出しの番号を ${edits.length} か所消しました（Cmd/Ctrl+Z で戻せます）`);
  }

  private async switchToEditMode(): Promise<void> {
    const leaf = this.view.leaf;
    const state = leaf.getViewState();
    await leaf.setViewState({ ...state, state: { ...state.state, mode: "source" } });
    this.session.refreshNow();
    this.focusInput(false);
  }

  // ---- 目次 ----

  private scheduleTocUpdate(): void {
    if (this.tocTimer != null) return;
    this.tocTimer = window.setTimeout(() => {
      this.tocTimer = null;
      this.renderToc();
    }, 150);
  }

  private noteText(): string {
    const cm = editorViewOf(this.view);
    return cm ? cm.state.doc.toString() : this.view.getViewData();
  }

  private renderToc(): void {
    const text = this.noteText();
    if (text !== this.headingsSource) {
      this.headingsSource = text;
      this.headings = parseHeadings(text);
      this.buildTocList();
    }
    this.updateTocCounts();
    this.updateCurrentHeading();
  }

  private buildTocList(): void {
    this.tocEl.empty();
    this.tocItems = [];
    if (this.headings.length === 0) {
      this.tocEl.createDiv({ cls: "dft-toc-empty", text: "見出しがありません" });
      return;
    }
    const minLevel = Math.min(...this.headings.map((h) => h.level));
    this.headings.forEach((heading, index) => {
      const item = this.tocEl.createDiv({ cls: "dft-toc-item", attr: { "data-level": String(heading.level) } });
      item.style.setProperty("--dft-indent", String(heading.level - minLevel));
      item.createSpan({ cls: "dft-toc-text", text: heading.text || "（見出しなし）" });
      item.createSpan({ cls: "dft-toc-count" });
      item.addEventListener("click", () => this.jumpToHeading(index));
      this.tocItems.push(item);
    });
  }

  private updateTocCounts(): void {
    const s = this.session;
    const froms = s.state.query ? s.matches.map((m) => m.from) : [];
    for (const m of this.drawingMatches) froms.push(m.link.from);
    froms.sort((a, b) => a - b);
    const counts = froms.length > 0 ? countMatchesPerHeading(this.headings, froms) : [];
    this.tocItems.forEach((item, i) => {
      const count = counts[i] ?? 0;
      const badge = item.querySelector(".dft-toc-count") as HTMLElement | null;
      if (badge) badge.setText(count > 0 ? String(count) : "");
      item.toggleClass("has-matches", count > 0);
    });
  }

  private jumpToHeading(index: number): void {
    const heading = this.headings[index];
    if (!heading) return;
    const cm = editorViewOf(this.view);
    if (cm) {
      const line = cm.state.doc.line(Math.min(heading.line + 1, cm.state.doc.lines));
      cm.dispatch({
        selection: { anchor: line.from },
        effects: EditorView.scrollIntoView(line.from, { y: "start", yMargin: 40 }),
      });
      cm.focus();
    } else {
      this.view.previewMode.applyScroll(heading.line);
    }
    this.markCurrent(index);
  }

  private onNoteScroll(evt: Event): void {
    const el = evt.target;
    if (!(el instanceof Node) || this.panelEl.contains(el)) return;
    if (this.scrollFrame != null) return;
    this.scrollFrame = window.requestAnimationFrame(() => {
      this.scrollFrame = null;
      this.updateCurrentHeading();
      // 画面の外にあった図は、スクロールして描画されてから印を付ける
      this.applyEmbedHighlights();
      this.session.refreshTables();
    });
  }

  private updateCurrentHeading(): void {
    if (this.headings.length === 0) return;
    let topLine = 0;
    const cm = editorViewOf(this.view);
    if (cm) {
      const rect = cm.scrollDOM.getBoundingClientRect();
      const pos = cm.posAtCoords({ x: rect.left + rect.width / 2, y: rect.top + 8 }, false);
      topLine = cm.state.doc.lineAt(pos).number - 1;
    } else {
      topLine = Math.floor(this.view.previewMode.getScroll());
    }
    this.markCurrent(currentHeadingIndex(this.headings, topLine));
  }

  private markCurrent(index: number): void {
    this.tocItems.forEach((item, i) => item.toggleClass("is-current", i === index));
    const current = this.tocItems[index];
    if (current) {
      const box = this.tocEl.getBoundingClientRect();
      const r = current.getBoundingClientRect();
      if (r.top < box.top || r.bottom > box.bottom) current.scrollIntoView({ block: "nearest" });
    }
  }

  // ---- 貼り付けた Excalidraw の図の中の検索（検索だけ） ----

  private scheduleDrawingSearch(): void {
    if (this.drawingTimer != null) window.clearTimeout(this.drawingTimer);
    this.drawingTimer = window.setTimeout(() => {
      this.drawingTimer = null;
      void this.runDrawingSearch();
    }, 200);
  }

  private async runDrawingSearch(): Promise<void> {
    const s = this.session;
    const state = s.state;
    const text = this.noteText();
    const scopes = state.inSelection ? s.scopes : undefined;
    const key = JSON.stringify([state.query, state.matchCase, state.wholeWord, state.regex, scopes ?? null, text]);
    if (key === this.drawingKey) return;
    this.drawingKey = key;
    const token = ++this.drawingToken;
    let matches: DrawingMatch[] = [];
    if (state.query && !s.error) {
      matches = await this.host.drawingSearch.search(text, this.view.file?.path ?? "", state, scopes);
    }
    if (token !== this.drawingToken) return;
    this.drawingMatches = matches;
    this.renderDrawingList();
    this.updateTocCounts();
    this.applyEmbedHighlights();
  }

  private renderDrawingList(): void {
    const el = this.drawingEl;
    el.empty();
    const matches = this.drawingMatches;
    el.toggleClass("is-hidden", matches.length === 0);
    if (matches.length === 0) return;
    el.createDiv({ cls: "dft-drawings-header", text: `図の中: ${matches.length} 件` });
    const list = el.createDiv({ cls: "dft-drawings-list" });
    let lastLink: DrawingMatch["link"] | null = null;
    for (const m of matches.slice(0, DRAWING_LIST_LIMIT)) {
      if (m.link !== lastLink) {
        lastLink = m.link;
        const name = list.createDiv({ cls: "dft-drawing-name", text: m.file.basename.replace(/\.excalidraw$/, "") });
        setIcon(name.createSpan({ cls: "dft-drawing-icon" }), "pencil");
        name.prepend(name.lastElementChild as HTMLElement);
        name.addEventListener("click", () => this.revealDrawing(m));
      }
      const item = list.createDiv({ cls: "dft-drawing-item" });
      const parts = snippetParts(m.text, m.from, m.to);
      item.appendText(parts.before);
      item.createEl("mark", { text: parts.match });
      item.appendText(parts.after);
      item.addEventListener("click", () => this.revealDrawing(m));
    }
    if (matches.length > DRAWING_LIST_LIMIT) {
      list.createDiv({ cls: "dft-drawing-more", text: `ほか ${matches.length - DRAWING_LIST_LIMIT} 件` });
    }
  }

  /** 図の埋め込みの位置へスクロールし、図を点滅させる */
  private revealDrawing(m: DrawingMatch): void {
    const cm = editorViewOf(this.view);
    if (cm) {
      const pos = Math.min(m.link.from, cm.state.doc.length);
      cm.dispatch({ effects: EditorView.scrollIntoView(pos, { y: "center" }) });
    } else {
      this.view.previewMode.applyScroll(m.link.line);
    }
    window.setTimeout(() => {
      this.applyEmbedHighlights();
      for (const el of this.embedElementsOf(m.file)) {
        el.removeClass(DRAWING_CURRENT_CLASS);
        void el.offsetWidth;
        el.addClass(DRAWING_CURRENT_CLASS);
        window.setTimeout(() => el.removeClass(DRAWING_CURRENT_CLASS), 1600);
      }
    }, 150);
  }

  private embedFileOf(el: Element): TFile | null {
    const src = el.getAttribute("src");
    if (!src) return null;
    return this.view.app.metadataCache.getFirstLinkpathDest(getLinkpath(src), this.view.file?.path ?? "");
  }

  private embedElementsOf(file: TFile): HTMLElement[] {
    return Array.from(this.view.contentEl.querySelectorAll<HTMLElement>(".internal-embed")).filter(
      (el) => this.embedFileOf(el) === file,
    );
  }

  /** 一致のある図の埋め込みに枠を付ける（一致が無くなったら外す） */
  private applyEmbedHighlights(): void {
    const files = new Set(this.drawingMatches.map((m) => m.file.path));
    for (const el of Array.from(this.view.contentEl.querySelectorAll<HTMLElement>(".internal-embed"))) {
      const file = files.size > 0 ? this.embedFileOf(el) : null;
      el.toggleClass(DRAWING_MATCH_CLASS, file != null && files.has(file.path));
    }
  }

}

const TOGGLE_ACTIONS: Record<ToggleKey, FindWidgetAction> = {
  matchCase: "toggleCase",
  wholeWord: "toggleWord",
  regex: "toggleRegex",
  preserveCase: "togglePreserveCase",
};
