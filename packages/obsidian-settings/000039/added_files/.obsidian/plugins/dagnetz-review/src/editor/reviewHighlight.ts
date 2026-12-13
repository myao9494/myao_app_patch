/**
 * CodeMirror 6 の拡張: コメントの付いた文字列を色付けする。
 * 範囲はパネル（ReviewPanel）が StateEffect で渡す。編集されたら位置だけ追従させ、
 * パネルが少し後に文字列で探し直して渡し直す。
 */
import { StateEffect, StateField, type Range } from "@codemirror/state";
import { Decoration, type DecorationSet, EditorView } from "@codemirror/view";
import type { ReviewStatus } from "../review/model";

export interface MarkSpec {
  id: string;
  from: number;
  to: number;
  status: ReviewStatus;
  comment: string;
  active: boolean;
}

export const setReviewMarks = StateEffect.define<MarkSpec[]>();

function build(specs: MarkSpec[], docLength: number): DecorationSet {
  const ranges: Range<Decoration>[] = [];
  for (const s of specs) {
    if (s.to <= s.from || s.to > docLength) continue;
    const cls = `drv-mark drv-status-${s.status}${s.active ? " drv-mark-active" : ""}`;
    ranges.push(
      Decoration.mark({
        class: cls,
        attributes: { "data-review-id": s.id, title: s.comment },
      }).range(s.from, s.to),
    );
  }
  return Decoration.set(ranges, true);
}

export const reviewMarkField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(value, tr) {
    let next = value.map(tr.changes);
    for (const effect of tr.effects) {
      if (effect.is(setReviewMarks)) next = build(effect.value, tr.state.doc.length);
    }
    return next;
  },
  provide: (field) => EditorView.decorations.from(field),
});
