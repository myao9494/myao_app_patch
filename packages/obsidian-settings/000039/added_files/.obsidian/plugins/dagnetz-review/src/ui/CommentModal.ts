/**
 * コメントを書く窓。Ctrl/Cmd+Enter で保存、Esc かキャンセルで閉じる。
 * 本文を見ながら書けるよう、タイトルや対象の引用をつかんで動かせる。後ろは暗くせず、本文のスクロールや
 * クリックもできる（窓の外を押しても閉じない）。動かした位置は次に開くときも使う（Obsidian を閉じるまで）。
 */
import { type App, Modal } from "obsidian";
import type { ReviewKind } from "../review/model";
import { clampPosition } from "./clampPosition";

export interface CommentModalOptions {
  target: string;
  kind: ReviewKind;
  initial?: string;
  title?: string;
  /** 図の範囲を切り出した絵（data URL）。あれば対象の下に出す */
  preview?: string;
}

/** 最後に動かした窓の位置（画面の左上からの px） */
let lastPosition: { left: number; top: number } | null = null;

export function openCommentModal(app: App, options: CommentModalOptions): Promise<string | null> {
  return new Promise((resolve) => new CommentModal(app, options, resolve).open());
}

class CommentModal extends Modal {
  private result: string | null = null;

  constructor(
    app: App,
    private options: CommentModalOptions,
    private done: (value: string | null) => void,
  ) {
    super(app);
  }

  onOpen(): void {
    const { contentEl, titleEl } = this;
    this.modalEl.addClass("drv-modal");
    this.containerEl.addClass("drv-modal-container");
    titleEl.setText(
      this.options.title ??
        (this.options.preview ? "図の範囲にコメントを付ける" : this.options.kind === "figure" ? "図にコメントを付ける" : "コメントを付ける"),
    );

    const quote = contentEl.createDiv({ cls: "drv-modal-target" });
    quote.setText(this.options.target);
    titleEl.setAttr("title", "ドラッグで動かせます");
    const handles = [titleEl, quote];
    if (this.options.preview) {
      const img = contentEl.createEl("img", { cls: "drv-modal-preview", attr: { src: this.options.preview, alt: "コメントを付ける範囲" } });
      img.draggable = false;
      handles.push(img);
    }
    this.makeDraggable(handles);
    if (lastPosition) this.place(lastPosition.left, lastPosition.top);

    const input = contentEl.createEl("textarea", { cls: "drv-modal-input" });
    input.value = this.options.initial ?? "";
    input.placeholder = "レビューのコメント（そのまま AI に渡ります）";
    input.rows = 6;

    const hint = contentEl.createDiv({ cls: "drv-modal-hint" });
    hint.setText("Ctrl/Cmd+Enter で保存");

    const buttons = contentEl.createDiv({ cls: "drv-modal-buttons" });
    const cancel = buttons.createEl("button", { text: "キャンセル" });
    const save = buttons.createEl("button", { text: "保存", cls: "mod-cta" });

    const submit = () => {
      const value = input.value.replace(/\s+$/, "");
      if (!value.trim()) {
        input.focus();
        return;
      }
      this.result = value;
      this.close();
    };
    save.addEventListener("click", submit);
    cancel.addEventListener("click", () => this.close());
    input.addEventListener("keydown", (evt) => {
      if (evt.isComposing) return;
      if (evt.key === "Enter" && (evt.ctrlKey || evt.metaKey)) {
        evt.preventDefault();
        submit();
      }
    });
    window.setTimeout(() => {
      input.focus();
      input.setSelectionRange(input.value.length, input.value.length);
    }, 0);
  }

  private place(left: number, top: number): void {
    const rect = this.modalEl.getBoundingClientRect();
    const pos = clampPosition(left, top, rect.width, { width: window.innerWidth, height: window.innerHeight });
    const style = this.modalEl.style;
    style.position = "fixed";
    style.margin = "0";
    style.left = `${pos.left}px`;
    style.top = `${pos.top}px`;
    lastPosition = pos;
  }

  /** handles のどれかをつかんで、窓を動かす */
  private makeDraggable(handles: HTMLElement[]): void {
    for (const handle of handles) {
      handle.addClass("drv-drag-handle");
      handle.addEventListener("pointerdown", (evt) => {
        if (evt.button !== 0) return;
        const rect = this.modalEl.getBoundingClientRect();
        const dx = evt.clientX - rect.left;
        const dy = evt.clientY - rect.top;
        evt.preventDefault();
        handle.setPointerCapture(evt.pointerId);
        this.modalEl.addClass("is-dragging");
        const move = (e: PointerEvent) => this.place(e.clientX - dx, e.clientY - dy);
        const up = (e: PointerEvent) => {
          handle.releasePointerCapture(e.pointerId);
          handle.removeEventListener("pointermove", move);
          handle.removeEventListener("pointerup", up);
          handle.removeEventListener("pointercancel", up);
          this.modalEl.removeClass("is-dragging");
        };
        handle.addEventListener("pointermove", move);
        handle.addEventListener("pointerup", up);
        handle.addEventListener("pointercancel", up);
      });
    }
  }

  onClose(): void {
    this.contentEl.empty();
    this.done(this.result);
  }
}
