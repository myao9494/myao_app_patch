/**
 * Dagnetz Review: ノートの文字列や図にレビューのコメントを付け、ノートの左の欄に一覧で出す。
 * コメントは .handoff/reviews/<ノートのパス>.review.md に、人も AI もそのまま読める形で保存する（ノートは変えない）。
 * 詳細は docs/review_comments_spec.md。
 *
 * キー（Mac は Control+R、Windows は Alt+R）:
 *   - 文字列を選んでいれば、コメントを付ける（欄が閉じていれば開く）
 *   - 選んでいなければ、欄を開く／閉じる
 */
import { Prec } from "@codemirror/state";
import { EditorView, keymap } from "@codemirror/view";
import { MarkdownView, Notice, Platform, Plugin, TFile } from "obsidian";
import { reviewMarkField } from "./editor/reviewHighlight";
import { type ReviewHost, ReviewPanel } from "./panel/ReviewPanel";
import { ImageExporter } from "./review/imageExport";
import { ReviewStore } from "./review/ReviewStore";
import { buildAiPrompt } from "./review/prompt";

interface StoredData {
  showOnlyOpen?: boolean;
}

export default class ReviewPlugin extends Plugin implements ReviewHost {
  store!: ReviewStore;
  exporter!: ImageExporter;
  showOnlyOpen = false;
  private panels = new Map<MarkdownView, ReviewPanel>();

  async onload(): Promise<void> {
    const data = ((await this.loadData()) ?? {}) as StoredData;
    this.showOnlyOpen = data.showOnlyOpen ?? false;
    this.store = new ReviewStore(this.app);
    this.exporter = new ImageExporter(this.app);

    this.registerEditorExtension([
      reviewMarkField,
      EditorView.updateListener.of((update) => {
        if (!update.docChanged) return;
        for (const panel of this.panels.values()) {
          const cm = (panel.view.editor as unknown as { cm?: EditorView }).cm;
          if (cm === update.view) panel.scheduleResolve();
        }
      }),
      // 欄を開いているとき、エディタの Esc で閉じる（選択中・他の欄が使うときは渡す）
      Prec.low(
        keymap.of([
          {
            key: "Escape",
            run: (view) => {
              if (!view.state.selection.main.empty) return false;
              for (const panel of this.panels.values()) {
                const cm = (panel.view.editor as unknown as { cm?: EditorView }).cm;
                if (cm === view) {
                  this.closePanel(panel);
                  return true;
                }
              }
              return false;
            },
          },
        ]),
      ),
    ]);

    // Cmd+R は「ファイル名の変更」、Ctrl+Alt+R（Windows の Mod+Alt+R）は右サイドバーの開閉に使っているので避ける
    const mainHotkey = Platform.isMacOS ? { modifiers: ["Ctrl" as const], key: "R" } : { modifiers: ["Alt" as const], key: "R" };
    this.addCommand({
      id: "comment-or-toggle",
      name: "コメントを付ける（選択が無ければ欄を開く／閉じる）",
      hotkeys: [mainHotkey],
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (!view) return false;
        if (!checking) void this.commentOrToggle(view);
        return true;
      },
    });
    this.addCommand({
      id: "add-comment",
      name: "選んだ文字列にコメントを付ける",
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (!view || !this.hasSelection(view)) return false;
        if (!checking) void this.addFromSelection(view);
        return true;
      },
    });
    this.addCommand({
      id: "toggle-panel",
      name: "レビューの欄を開く／閉じる",
      checkCallback: (checking) => {
        const view = this.app.workspace.getActiveViewOfType(MarkdownView);
        if (!view) return false;
        if (!checking) this.togglePanel(view);
        return true;
      },
    });
    this.addCommand({
      id: "copy-ai-prompt",
      name: "AI への依頼文をコピー（このノートのレビュー）",
      checkCallback: (checking) => {
        const file = this.app.workspace.getActiveViewOfType(MarkdownView)?.file;
        if (!file) return false;
        if (!checking) void this.copyPromptFor(file.path);
        return true;
      },
    });

    this.registerEvent(
      this.app.workspace.on("editor-menu", (menu, editor, info) => {
        if (!(info instanceof MarkdownView) || !editor.somethingSelected()) return;
        menu.addItem((item) =>
          item
            .setTitle("レビューのコメントを付ける")
            .setIcon("message-square-plus")
            .setSection("selection")
            .onClick(() => void this.addFromSelection(info)),
        );
      }),
    );

    this.registerEvent(
      this.app.workspace.on("file-open", (file) => {
        for (const panel of this.panels.values()) {
          if (file && panel.view.file === file) panel.onFileChanged();
        }
      }),
    );
    this.registerEvent(
      this.app.workspace.on("layout-change", () => {
        for (const panel of this.panels.values()) panel.onLayoutChange();
      }),
    );
    // ノートの名前を変えた・移したら、レビューファイルも付いて行く
    this.registerEvent(
      this.app.vault.on("rename", (file, oldPath) => {
        if (!(file instanceof TFile) || file.extension !== "md") return;
        void this.store.rename(oldPath, file.path).then(() => {
          for (const panel of this.panels.values()) if (panel.view.file === file) panel.onFileChanged();
        });
      }),
    );
  }

  onunload(): void {
    for (const panel of [...this.panels.values()]) {
      panel.focusEditorOnClose = false;
      this.closePanel(panel);
    }
  }

  setShowOnlyOpen(value: boolean): void {
    this.showOnlyOpen = value;
    void this.saveData({ showOnlyOpen: value } satisfies StoredData);
  }

  closePanel(panel: ReviewPanel): void {
    this.panels.delete(panel.view);
    panel.view.removeChild(panel);
  }

  private openPanel(view: MarkdownView): ReviewPanel {
    const existing = this.panels.get(view);
    if (existing) return existing;
    const panel = new ReviewPanel(view, this);
    this.panels.set(view, panel);
    view.addChild(panel);
    panel.register(() => {
      if (this.panels.get(view) === panel) this.panels.delete(view);
    });
    return panel;
  }

  private togglePanel(view: MarkdownView): void {
    const panel = this.panels.get(view);
    if (panel) this.closePanel(panel);
    else this.openPanel(view);
  }

  private hasSelection(view: MarkdownView): boolean {
    if (view.getMode() === "source") return view.editor.somethingSelected();
    const sel = window.getSelection();
    return !!sel && !sel.isCollapsed && view.contentEl.contains(sel.anchorNode) && sel.toString().trim() !== "";
  }

  private async commentOrToggle(view: MarkdownView): Promise<void> {
    if (this.hasSelection(view)) await this.addFromSelection(view);
    else this.togglePanel(view);
  }

  /** コマンドからの依頼文のコピー（欄が無くても、範囲の画像を作り直してから、開いてほしい画像のパスを並べる） */
  private async copyPromptFor(notePath: string): Promise<void> {
    await this.store.refreshIfChanged(notePath);
    const doc = await this.store.load(notePath);
    if (doc.comments.some((c) => c.region)) {
      try {
        await this.exporter.exportAll(doc);
      } catch (e) {
        new Notice(`AI に渡す画像を作れませんでした: ${String(e)}`);
      }
    }
    const full = this.store.fullPaths(notePath);
    const images = this.store.aiImages(doc);
    await navigator.clipboard.writeText(buildAiPrompt({ notePath: full.note, reviewPath: full.review, images }));
    const count = images.marked.length + images.crops.length;
    new Notice(count ? `AI への依頼文をコピーしました（開いてほしい画像 ${count} 枚のパスつき）` : "AI への依頼文をコピーしました");
  }

  private async addFromSelection(view: MarkdownView): Promise<void> {
    const panel = this.openPanel(view);
    await panel.addFromSelection();
  }
}
