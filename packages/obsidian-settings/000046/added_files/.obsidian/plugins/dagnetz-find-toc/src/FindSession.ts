/**
 * 検索・置換の状態と、対象のエディタ（CodeMirror 6）への操作。
 *
 * - ノートごとの欄（FindTocPanel）が1つずつ持ち、対象はその欄のある Markdown ビュー
 * - 検索欄に入力すると、検索を始めた位置から後ろの最初の一致を選ぶ（VS Code の「入力しながら検索」）
 * - エディタの編集・選択の変化は updateListener から notifyEditorUpdate で受け取り、少し後にまとめて検索し直す
 *   （CodeMirror の更新中に別の更新を dispatch できないため）
 * - 編集画面の表の中は、エディタの装飾もスクロールも届かないため、TableHighlighter が画面のセルに対して行う
 */
import { EditorSelection, type ChangeDesc } from "@codemirror/state";
import { EditorView } from "@codemirror/view";
import type { MarkdownView } from "obsidian";
import { setFindHighlights } from "./editor/findHighlight";
import { currentMatchIndex, nextMatchIndex, prevMatchIndex } from "./find/navigation";
import { computeReplacement } from "./find/replace";
import { selectionScopes } from "./find/scope";
import { escapeRegExpCharacters, findMatches, type FindMatch, type TextRange } from "./find/searchQuery";
import { TableHighlighter } from "./table/TableHighlighter";

export interface FindState {
  query: string;
  replaceText: string;
  matchCase: boolean;
  wholeWord: boolean;
  regex: boolean;
  preserveCase: boolean;
  inSelection: boolean;
}

export const DEFAULT_FIND_STATE: FindState = {
  query: "",
  replaceText: "",
  matchCase: false,
  wholeWord: false,
  regex: false,
  preserveCase: false,
  inSelection: false,
};

/** Obsidian の Editor は CodeMirror 6 の EditorView を cm に持つ（型には無い） */
export function editorViewOf(view: MarkdownView | null): EditorView | null {
  if (!view || view.getMode() !== "source") return null;
  const cm = (view.editor as unknown as { cm?: EditorView }).cm;
  return cm instanceof EditorView ? cm : null;
}

export class FindSession {
  state: FindState;
  /** ハイライトを出している（検索欄を開いている）か */
  active = false;
  matches: FindMatch[] = [];
  current = -1;
  error: string | null = null;
  limitHit = false;
  scopes: TextRange[] = [];
  target: MarkdownView | null = null;

  private anchor = 0;
  private decoratedView: EditorView | null = null;
  private refreshTimer: number | null = null;
  private listeners = new Set<() => void>();
  private tables = new TableHighlighter();

  constructor(initial: Partial<FindState>) {
    this.state = { ...DEFAULT_FIND_STATE, ...initial, inSelection: false };
  }

  onChange(listener: () => void): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  private emit(): void {
    for (const listener of this.listeners) listener();
  }

  get editorView(): EditorView | null {
    return editorViewOf(this.target);
  }

  setTarget(view: MarkdownView | null): void {
    if (view === this.target) {
      this.refreshNow();
      return;
    }
    this.clearDecorations();
    this.target = view;
    this.resetScopes();
    this.matches = [];
    this.current = -1;
    this.refreshNow();
  }

  /** 対象のノートの中身が別のファイルに変わったとき */
  resetScopes(): void {
    this.scopes = [];
    this.state.inSelection = false;
  }

  /** Ctrl/Cmd+F: 選択またはカーソル位置の単語を検索欄に入れて検索を始める */
  open(): void {
    const cm = this.editorView;
    this.active = true;
    if (cm) {
      const sel = cm.state.selection.main;
      let seed = "";
      let seedFrom = sel.from;
      if (sel.empty) {
        const word = cm.state.wordAt(sel.head);
        if (word) {
          seed = cm.state.sliceDoc(word.from, word.to);
          seedFrom = word.from;
        }
      } else {
        const text = cm.state.sliceDoc(sel.from, sel.to);
        if (!text.includes("\n")) seed = text;
      }
      if (seed) this.state.query = this.state.regex ? escapeRegExpCharacters(seed) : seed;
      this.anchor = seedFrom;
      this.search(true);
    } else {
      this.search(false);
    }
  }

  setQuery(query: string): void {
    this.state.query = query;
    this.active = true;
    this.search(true);
  }

  setReplaceText(text: string): void {
    this.state.replaceText = text;
    this.emit();
  }

  toggle(key: "matchCase" | "wholeWord" | "regex" | "preserveCase"): void {
    this.state[key] = !this.state[key];
    this.active = true;
    if (key === "preserveCase") this.emit();
    else this.search(true);
  }

  toggleInSelection(): void {
    const cm = this.editorView;
    this.active = true;
    if (this.state.inSelection || !cm) {
      this.state.inSelection = false;
      this.scopes = [];
    } else {
      const text = cm.state.doc.toString();
      const currentMatch = this.current >= 0 ? this.matches[this.current] : null;
      this.scopes = selectionScopes(
        cm.state.selection.ranges.map((r) => ({ from: r.from, to: r.to })),
        text,
        currentMatch,
      );
      this.state.inSelection = true;
      this.anchor = this.scopes[0]?.from ?? 0;
    }
    this.search(this.state.inSelection);
  }

  next(): void {
    this.move(nextMatchIndex);
  }

  prev(): void {
    this.move(prevMatchIndex);
  }

  private move(pick: (m: FindMatch[], from: number, to: number) => number): void {
    const cm = this.editorView;
    if (!cm) return;
    this.active = true;
    this.search(false);
    const sel = cm.state.selection.main;
    const index = pick(this.matches, sel.from, sel.to);
    if (index >= 0) this.select(cm, index);
  }

  replaceOne(): void {
    const cm = this.editorView;
    if (!cm) return;
    this.active = true;
    this.search(false);
    const sel = cm.state.selection.main;
    const index = currentMatchIndex(this.matches, sel.from, sel.to);
    if (index < 0) {
      this.next();
      return;
    }
    const m = this.matches[index];
    const insert = this.replacementFor(cm, m);
    cm.dispatch({
      changes: { from: m.from, to: m.to, insert },
      selection: { anchor: m.from + insert.length },
      userEvent: "input.replace",
    });
    this.anchor = m.from + insert.length;
    this.search(false);
    const after = this.matches.findIndex((x) => x.from >= this.anchor);
    if (this.matches.length > 0) this.select(cm, after >= 0 ? after : 0);
  }

  /** すべて置換。1回の変更にまとめる（Undo 1回で戻る）。置換した数を返す */
  replaceAll(): number {
    const cm = this.editorView;
    if (!cm || !this.state.query) return 0;
    this.active = true;
    const text = cm.state.doc.toString();
    const all = findMatches(text, this.state, this.state.inSelection ? this.scopes : undefined, Infinity);
    if (all.matches.length === 0) return 0;
    const changes = all.matches.map((m) => ({ from: m.from, to: m.to, insert: this.replacementFor(cm, m) }));
    cm.dispatch({ changes, userEvent: "input.replace.all" });
    this.search(false);
    return changes.length;
  }

  private replacementFor(cm: EditorView, m: FindMatch): string {
    const groups = m.groups ?? [cm.state.sliceDoc(m.from, m.to)];
    return computeReplacement(groups, this.state.replaceText, this.state.regex, this.state.preserveCase);
  }

  /** CodeMirror の updateListener から呼ぶ（この中で dispatch してはいけない） */
  notifyEditorUpdate(view: EditorView, docChanged: boolean, changes: ChangeDesc): void {
    if (view !== this.editorView) return;
    if (docChanged && this.scopes.length > 0) {
      this.scopes = this.scopes.map((s) => ({
        from: changes.mapPos(s.from, -1),
        to: changes.mapPos(s.to, 1),
      }));
    }
    this.scheduleRefresh();
  }

  scheduleRefresh(): void {
    if (this.refreshTimer != null) window.clearTimeout(this.refreshTimer);
    this.refreshTimer = window.setTimeout(() => {
      this.refreshTimer = null;
      this.refreshNow();
    }, 60);
  }

  refreshNow(): void {
    if (this.active) this.search(false);
    else this.emit();
  }

  /** 検索し直す。reveal のときは、検索を始めた位置から後ろの最初の一致を選んで見せる */
  private search(reveal: boolean): void {
    const cm = this.editorView;
    if (!cm) {
      this.matches = [];
      this.current = -1;
      this.error = null;
      this.limitHit = false;
      this.emit();
      return;
    }
    const result = findMatches(
      cm.state.doc.toString(),
      this.state,
      this.state.inSelection ? this.scopes : undefined,
    );
    this.matches = result.matches;
    this.error = result.error;
    this.limitHit = result.limitHit;
    const sel = cm.state.selection.main;
    this.current = currentMatchIndex(this.matches, sel.from, sel.to);
    if (reveal && this.matches.length > 0) {
      const index = this.matches.findIndex((m) => m.from >= this.anchor);
      this.select(cm, index >= 0 ? index : 0);
      return;
    }
    this.applyDecorations(cm);
    this.emit();
  }

  private select(cm: EditorView, index: number): void {
    const m = this.matches[index];
    this.current = index;
    this.anchor = m.from;
    // 描かれている表の中の一致は、表の先頭へ動かさず、そのセルへ直接動かす
    const inDrawnTable = this.tables.isDrawn(cm, m);
    cm.dispatch({
      selection: EditorSelection.single(m.from, m.to),
      effects: [
        ...(inDrawnTable ? [] : [EditorView.scrollIntoView(m.from, { y: "center" })]),
        this.highlightEffect(),
      ],
    });
    this.decoratedView = cm;
    this.updateTables(cm);
    this.tables.reveal();
    this.emit();
  }

  private highlightEffect() {
    if (!this.active) return setFindHighlights.of(null);
    return setFindHighlights.of({
      matches: this.matches,
      current: this.current,
      scopes: this.state.inSelection ? this.scopes : [],
    });
  }

  private applyDecorations(cm: EditorView): void {
    cm.dispatch({ effects: this.highlightEffect() });
    this.decoratedView = cm;
    this.updateTables(cm);
  }

  private updateTables(cm: EditorView): void {
    if (this.active) this.tables.update(cm, { matches: this.matches, current: this.current, options: this.state });
    else this.tables.clear();
  }

  /** スクロールなどで画面の表が描き直されたとき */
  refreshTables(): void {
    if (this.active) this.tables.refresh();
  }

  clearDecorations(): void {
    const cm = this.decoratedView;
    this.decoratedView = null;
    this.tables.clear();
    if (cm && cm.dom.isConnected) cm.dispatch({ effects: setFindHighlights.of(null) });
  }

  destroy(): void {
    if (this.refreshTimer != null) window.clearTimeout(this.refreshTimer);
    this.clearDecorations();
    this.listeners.clear();
  }
}
