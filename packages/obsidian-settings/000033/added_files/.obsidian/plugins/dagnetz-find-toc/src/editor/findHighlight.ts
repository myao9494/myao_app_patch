/**
 * CodeMirror 6 の拡張: 検索の一致・現在の一致・選択範囲内の範囲を装飾する。
 * 装飾の中身は FindSession が StateEffect で渡す。編集されたら位置だけ追従させる。
 */
import { StateEffect, StateField, type Range } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView } from "@codemirror/view";
import type { TextRange } from "../find/searchQuery";

export interface HighlightSpec {
  matches: TextRange[];
  current: number;
  scopes: TextRange[];
}

export const setFindHighlights = StateEffect.define<HighlightSpec | null>();

const matchMark = Decoration.mark({ class: "dft-match" });
const currentMark = Decoration.mark({ class: "dft-match dft-match-current" });
const scopeMark = Decoration.mark({ class: "dft-find-scope" });

function buildDecorations(spec: HighlightSpec | null, docLength: number): DecorationSet {
  if (!spec) return Decoration.none;
  const ranges: Range<Decoration>[] = [];
  for (const s of spec.scopes) {
    if (s.to > s.from && s.to <= docLength) ranges.push(scopeMark.range(s.from, s.to));
  }
  spec.matches.forEach((m, i) => {
    // 空の一致（^ など）は装飾できないので、件数と移動だけに使う
    if (m.to > m.from && m.to <= docLength) {
      ranges.push((i === spec.current ? currentMark : matchMark).range(m.from, m.to));
    }
  });
  return Decoration.set(ranges, true);
}

export const findHighlightField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    let next = value.map(tr.changes);
    for (const effect of tr.effects) {
      if (effect.is(setFindHighlights)) next = buildDecorations(effect.value, tr.state.doc.length);
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});
