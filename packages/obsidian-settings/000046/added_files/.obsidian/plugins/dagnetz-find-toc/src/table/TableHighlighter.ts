/**
 * 編集画面の表の中の一致に色を付け、今の一致のセルまでスクロールする。
 *
 * - 表の中身は書き換えない。色は CSS Custom Highlight API（文字の範囲だけを渡す）で付ける
 * - 使えない環境や、表示された文字と対応しない一致（リンク先の中など）は、セルに印のクラスを付ける
 * - 表は画面に入ったときに描かれるので、描かれた表が変わったら付け直す（refresh）
 */
import type { EditorView } from "@codemirror/view";
import { findMatches, type FindOptions, type TextRange } from "../find/searchQuery";
import { isDelimiterRow, locateInTable, renderedMatchIndex, splitTableRow, type TableLocation } from "./tableCells";

const MATCH_HIGHLIGHT = "dft-table-match";
const CURRENT_HIGHLIGHT = "dft-table-match-current";
const CELL_MATCH_CLASS = "dft-cell-match";
const CELL_CURRENT_CLASS = "dft-cell-current";
/** 表が描かれて位置が落ち着くまで待つ上限（描画の回数） */
const REVEAL_FRAMES = 60;
const STABLE_FRAMES = 3;

interface HighlightLike {
  priority: number;
  add(range: Range): unknown;
  delete(range: Range): boolean;
}
type HighlightWindow = Window & {
  CSS?: { highlights?: Map<string, HighlightLike> };
  Highlight?: new () => HighlightLike;
};

interface RenderedTable {
  widget: HTMLElement;
  table: HTMLTableElement;
  /** 見出しの行の行番号（1 始まり） */
  headerLine: number;
  from: number;
  to: number;
}

export interface TableSearch {
  matches: TextRange[];
  current: number;
  options: FindOptions;
}

/** 画面に描かれている表と、そのソースの範囲 */
function renderedTables(cm: EditorView): RenderedTable[] {
  const found: RenderedTable[] = [];
  for (const widget of Array.from(cm.contentDOM.querySelectorAll<HTMLElement>(".cm-table-widget"))) {
    const table = widget.querySelector("table");
    if (!table || table.rows.length === 0 || widget.closest(".cm-editor") !== cm.dom) continue;
    const doc = cm.state.doc;
    const header = doc.lineAt(cm.posAtDOM(widget));
    // 編集の途中で画面とソースがずれている表には付けない（次の更新で付け直す）
    if (header.number >= doc.lines || !isDelimiterRow(doc.line(header.number + 1).text)) continue;
    if (splitTableRow(header.text).length !== table.rows[0].cells.length) continue;
    const last = doc.line(Math.min(header.number + table.rows.length, doc.lines));
    found.push({ widget, table, headerLine: header.number, from: header.from, to: last.to });
  }
  return found;
}

/** セルの表示された文字と、その中の範囲を DOM の Range にする関数 */
function cellText(cell: HTMLElement): { text: string; range(from: number, to: number): Range } {
  const nodes: { node: globalThis.Text; start: number }[] = [];
  const doc = cell.ownerDocument;
  const walker = doc.createTreeWalker(cell, NodeFilter.SHOW_TEXT);
  let text = "";
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    nodes.push({ node: node as globalThis.Text, start: text.length });
    text += node.nodeValue ?? "";
  }
  return {
    text,
    range(from, to) {
      const range = doc.createRange();
      const first = nodes.filter((n) => n.start <= from).pop();
      const last = nodes.filter((n) => n.start < to).pop();
      if (first) range.setStart(first.node, from - first.start);
      if (last) range.setEnd(last.node, to - last.start);
      return range;
    },
  };
}

export class TableHighlighter {
  private cm: EditorView | null = null;
  private search: TableSearch | null = null;
  private drawn: { table: HTMLTableElement; rows: number }[] = [];
  private marks: { highlight: HighlightLike; range: Range }[] = [];
  private markedCells: HTMLElement[] = [];
  /** 今の一致の、表示された文字の範囲（無ければセル） */
  private currentTarget: Range | HTMLElement | null = null;
  private revealToken = 0;

  /** 一致が変わったとき */
  update(cm: EditorView, search: TableSearch): void {
    this.clearMarks();
    this.cm = cm;
    this.search = search;
    this.draw(renderedTables(cm));
  }

  /** スクロールなどで描かれている表が変わっていたら付け直す */
  refresh(): void {
    if (!this.cm || !this.search || this.search.matches.length === 0) return;
    const drawn = Array.from(this.cm.contentDOM.querySelectorAll<HTMLTableElement>(".cm-table-widget table"));
    const same =
      drawn.length === this.drawn.length &&
      drawn.every((table, i) => table === this.drawn[i].table && table.rows.length === this.drawn[i].rows);
    if (!same) this.update(this.cm, this.search);
  }

  /** 一致が、画面に描かれている表の中にあるか */
  isDrawn(cm: EditorView, match: TextRange): boolean {
    return renderedTables(cm).some((t) => locateInTable(cm.state.doc, t.headerLine, t.table.rows.length, match) != null);
  }

  /** 今の一致が表の中なら、その場所を画面の中央へ動かす。表がまだ描かれていなければ、描かれるまで待つ */
  reveal(): void {
    const token = ++this.revealToken;
    const cm = this.cm;
    if (!cm) return;
    const win = cm.dom.ownerDocument.defaultView ?? window;
    const cancel = (): void => {
      if (token === this.revealToken) this.revealToken++;
    };
    // 待っている間に利用者が動かしたら、そちらを優先する
    cm.scrollDOM.addEventListener("wheel", cancel, { once: true, passive: true });
    let frames = 0;
    let stable = 0;
    const step = (): void => {
      if (token !== this.revealToken || !cm.dom.isConnected || stable >= STABLE_FRAMES || ++frames > REVEAL_FRAMES) {
        cm.scrollDOM.removeEventListener("wheel", cancel);
        return;
      }
      this.refresh();
      if (this.currentTarget) stable = this.center(cm, this.currentTarget) ? stable + 1 : 0;
      win.requestAnimationFrame(step);
    };
    step();
  }

  clear(): void {
    this.revealToken++;
    this.clearMarks();
    this.cm = null;
    this.search = null;
  }

  /** 中央へ動かす。もう動かす必要が無ければ true */
  private center(cm: EditorView, target: Range | HTMLElement): boolean {
    const scroller = cm.scrollDOM;
    const rect = target.getBoundingClientRect();
    const box = scroller.getBoundingClientRect();
    const top = scroller.scrollTop;
    scroller.scrollTop += (rect.top + rect.bottom) / 2 - (box.top + box.bottom) / 2;
    const el = "startContainer" in target ? target.startContainer.parentElement : target;
    const widget = el?.closest<HTMLElement>(".cm-table-widget");
    if (widget && widget.scrollWidth > widget.clientWidth) {
      const wide = widget.getBoundingClientRect();
      if (rect.left < wide.left || rect.right > wide.right) {
        widget.scrollLeft += (rect.left + rect.right) / 2 - (wide.left + wide.right) / 2;
      }
    }
    return Math.abs(scroller.scrollTop - top) < 2;
  }

  private draw(tables: RenderedTable[]): void {
    const { cm, search } = this;
    if (!cm || !search) return;
    this.drawn = Array.from(cm.contentDOM.querySelectorAll<HTMLTableElement>(".cm-table-widget table")).map((table) => ({
      table,
      rows: table.rows.length,
    }));
    for (const t of tables) {
      // 同じセルの一致をまとめ、セルの文字は1回だけ調べる
      const byCell = new Map<HTMLElement, { at: TableLocation; indexes: number[] }>();
      search.matches.forEach((m, index) => {
        if (m.from < t.from || m.from > t.to || m.to === m.from) return;
        const at = locateInTable(cm.state.doc, t.headerLine, t.table.rows.length, m);
        const cell = at && t.table.rows[at.row]?.cells[at.col];
        if (!at || !cell) return;
        const entry = byCell.get(cell);
        if (entry) entry.indexes.push(index);
        else byCell.set(cell, { at, indexes: [index] });
      });
      for (const [cell, { at, indexes }] of byCell) this.drawCell(cm, search, cell, at, indexes);
    }
  }

  private drawCell(cm: EditorView, search: TableSearch, cell: HTMLElement, at: TableLocation, indexes: number[]): void {
    const source = findMatches(cm.state.sliceDoc(at.cell.from, at.cell.to), search.options).matches;
    const shown = cellText(cell);
    const rendered = findMatches(shown.text, search.options).matches;
    for (const index of indexes) {
      const m = search.matches[index];
      const isCurrent = index === search.current;
      const nth = renderedMatchIndex(source, rendered.length, { from: m.from - at.cell.from, to: m.to - at.cell.from });
      const range = nth >= 0 ? shown.range(rendered[nth].from, rendered[nth].to) : null;
      const highlight = range && this.highlight(cell, isCurrent ? CURRENT_HIGHLIGHT : MATCH_HIGHLIGHT, isCurrent ? 1 : 0);
      if (range && highlight) {
        highlight.add(range);
        this.marks.push({ highlight, range });
      } else {
        this.markCell(cell, CELL_MATCH_CLASS);
      }
      if (isCurrent) {
        this.markCell(cell, CELL_CURRENT_CLASS);
        this.currentTarget = range ?? cell;
      }
    }
  }

  /** 名前ごとに1つを、分割したノートの欄どうしで共有する（自分の範囲だけを足し引きする） */
  private highlight(el: HTMLElement, name: string, priority: number): HighlightLike | null {
    const win = el.ownerDocument.defaultView as HighlightWindow | null;
    const registry = win?.CSS?.highlights;
    if (!win?.Highlight || !registry) return null;
    let highlight = registry.get(name);
    if (!highlight) {
      highlight = new win.Highlight();
      highlight.priority = priority;
      registry.set(name, highlight);
    }
    return highlight;
  }

  private markCell(cell: HTMLElement, cls: string): void {
    cell.addClass(cls);
    this.markedCells.push(cell);
  }

  private clearMarks(): void {
    for (const { highlight, range } of this.marks) highlight.delete(range);
    for (const cell of this.markedCells) cell.removeClasses([CELL_MATCH_CLASS, CELL_CURRENT_CLASS]);
    this.marks = [];
    this.markedCells = [];
    this.drawn = [];
    this.currentTarget = null;
  }
}
