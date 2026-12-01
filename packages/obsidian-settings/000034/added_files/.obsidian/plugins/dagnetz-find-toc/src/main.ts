/**
 * Dagnetz Find & TOC: Ctrl/Cmd+F で、ノートの画面の右側に目次と VS Code 風の検索・置換の欄を出す。
 * もう一度 Ctrl/Cmd+F、または Esc で閉じる。右サイドバーは使わない。詳細は docs/find_toc_spec.md。
 */
import { Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { MarkdownView, Platform, Plugin, TFile } from "obsidian";
import { DrawingSearch } from "./drawing/DrawingSearch";
import { findHighlightField } from "./editor/findHighlight";
import type { FindSession, FindState } from "./FindSession";
import { SearchHistory } from "./find/history";
import { FindTocPanel, type FindTocHost } from "./panel/FindTocPanel";

interface StoredData {
  state?: Partial<FindState>;
  history?: string[];
  replaceExpanded?: boolean;
}

/** 以前の版（右サイドバーに出していた版）のビューの種類。残っていたら閉じる */
const OLD_SIDEBAR_VIEW_TYPE = "dagnetz-find-toc-view";

export default class FindTocPlugin extends Plugin implements FindTocHost {
  history!: SearchHistory;
  drawingSearch!: DrawingSearch;
  replaceExpanded = false;
  lastState: Partial<FindState> = {};
  private panels = new Map<MarkdownView, FindTocPanel>();
  private saveTimer: number | null = null;

  async onload(): Promise<void> {
    const data = ((await this.loadData()) ?? {}) as StoredData;
    this.lastState = data.state ?? {};
    this.history = new SearchHistory(data.history ?? []);
    this.drawingSearch = new DrawingSearch(this.app);
    this.replaceExpanded = data.replaceExpanded ?? false;

    this.registerEditorExtension([
      findHighlightField,
      EditorView.updateListener.of((update) => {
        if (!update.docChanged && !update.selectionSet) return;
        for (const panel of this.panels.values()) {
          panel.session.notifyEditorUpdate(update.view, update.docChanged, update.changes);
        }
      }),
      // エディタで Esc を押したら、そのノートの欄を閉じる（欄が無ければ他へ渡す）
      Prec.high(
        keymap.of([
          {
            key: "Escape",
            run: (view) => {
              const panel = this.panelOfEditor(view);
              if (!panel) return false;
              this.closePanel(panel);
              return true;
            },
          },
        ]),
      ),
    ]);

    this.addCommand({
      id: "toggle-find",
      name: "目次と検索を開く／閉じる",
      hotkeys: [{ modifiers: ["Mod"], key: "F" }],
      checkCallback: (checking) => this.runToggleCommand(checking, false),
    });
    this.addCommand({
      id: "toggle-replace",
      name: "目次と置換を開く／閉じる",
      // Mac の Option の組み合わせは Obsidian のホットキーで拾えないことがあるため、下の keydown で受ける
      hotkeys: Platform.isMacOS ? [] : [{ modifiers: ["Ctrl"], key: "H" }],
      checkCallback: (checking) => this.runToggleCommand(checking, true),
    });
    this.addCommand({
      id: "find-next",
      name: "次の一致へ移動",
      hotkeys: [{ modifiers: [], key: "F3" }],
      checkCallback: (checking) => this.runInPanel(checking, (panel) => panel.runAction("next")),
    });
    this.addCommand({
      id: "find-previous",
      name: "前の一致へ移動",
      hotkeys: [{ modifiers: ["Shift"], key: "F3" }],
      checkCallback: (checking) => this.runInPanel(checking, (panel) => panel.runAction("prev")),
    });

    if (Platform.isMacOS) {
      this.registerDomEvent(
        document,
        "keydown",
        (evt) => {
          if (evt.code !== "KeyF" || !evt.metaKey || !evt.altKey || evt.ctrlKey || evt.shiftKey) return;
          if (!this.runToggleCommand(true, true)) return;
          evt.preventDefault();
          evt.stopPropagation();
          this.runToggleCommand(false, true);
        },
        { capture: true },
      );
    }

    this.registerEvent(
      this.app.workspace.on("file-open", (file) => {
        for (const panel of this.panels.values()) {
          if (file && panel.view.file === file) panel.onFileChanged();
        }
      }),
    );
    // 貼り付けている Excalidraw の図が変わったら、図の中を検索し直す
    this.registerEvent(
      this.app.vault.on("modify", (file) => {
        if (!(file instanceof TFile)) return;
        for (const panel of this.panels.values()) panel.onVaultModify(file);
      }),
    );
    // 閲覧モード・編集モードの切り替え
    this.registerEvent(
      this.app.workspace.on("layout-change", () => {
        for (const panel of this.panels.values()) panel.session.refreshNow();
      }),
    );

    this.app.workspace.onLayoutReady(() => {
      this.app.workspace.iterateAllLeaves((leaf) => {
        if (leaf.getViewState().type === OLD_SIDEBAR_VIEW_TYPE) leaf.detach();
      });
    });
  }

  onunload(): void {
    for (const panel of [...this.panels.values()]) {
      panel.focusEditorOnClose = false;
      this.closePanel(panel);
    }
    if (this.saveTimer != null) {
      window.clearTimeout(this.saveTimer);
      void this.saveData(this.storedData());
    }
  }

  private storedData(): StoredData {
    return { state: this.lastState, history: this.history.items, replaceExpanded: this.replaceExpanded };
  }

  persist(session: FindSession): void {
    const { inSelection: _inSelection, ...state } = session.state;
    this.lastState = state;
    if (this.saveTimer != null) window.clearTimeout(this.saveTimer);
    this.saveTimer = window.setTimeout(() => {
      this.saveTimer = null;
      void this.saveData(this.storedData());
    }, 1000);
  }

  closePanel(panel: FindTocPanel): void {
    this.panels.delete(panel.view);
    panel.view.removeChild(panel);
  }

  private openPanel(view: MarkdownView, replace: boolean): void {
    const panel = new FindTocPanel(view, this);
    this.panels.set(view, panel);
    view.addChild(panel);
    // ビューが閉じられて欄が消えたら一覧からも外す
    panel.register(() => {
      if (this.panels.get(view) === panel) this.panels.delete(view);
    });
    panel.start(replace);
  }

  private panelOfEditor(cm: EditorView): FindTocPanel | null {
    for (const panel of this.panels.values()) {
      if (panel.session.editorView === cm) return panel;
    }
    return null;
  }

  private runToggleCommand(checking: boolean, replace: boolean): boolean {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    if (!view) return false;
    if (checking) return true;
    const panel = this.panels.get(view);
    if (panel) this.closePanel(panel);
    else this.openPanel(view, replace);
    return true;
  }

  private runInPanel(checking: boolean, action: (panel: FindTocPanel) => void): boolean {
    const view = this.app.workspace.getActiveViewOfType(MarkdownView);
    const panel = view ? this.panels.get(view) : undefined;
    if (!panel || !panel.session.editorView) return false;
    if (!checking) action(panel);
    return true;
  }
}
