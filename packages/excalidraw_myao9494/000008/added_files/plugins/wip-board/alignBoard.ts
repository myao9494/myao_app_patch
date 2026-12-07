/**
 * 枠のずれを直す（その場の整えと一緒に、操作が終わってから行う）
 *
 * 段の高さ・列の幅を変えると、その段・列の枠と、下や右にある枠をまとめて動かす。2 人が同時に変えると、
 * 同時編集のマージは要素ごとに新しい方を残すため、1 つの枠だけ片方の変更を失って段・列からずれることがある
 * （例: 上の人の段が伸びて下の段が下がったのに、下の段の 1 つの枠だけ元の位置に残る）。
 * - 人の段: 5 つの枠と名前の四角の上端を多数決でそろえ、高さはいちばん高いものに合わせる（中身がはみ出さないように）。
 *   名前の文字は名前の四角と一緒に動かす
 * - 列: 全員のその列の枠の左端を多数決でそろえ、幅はいちばん広いものに合わせる。見出しは列の真ん中に置き直す
 * - 多数決で決まらなければ大きい方にそろえる（段を伸ばす・列を広げると、下・右のものは下・右へ動くため）
 * - 中の付箋・メモは動かさない（ずれるのは枠だけで、中身は動かした人の変更が残っている）。
 *   そろえた結果はみ出した付箋は、続く整え（growToFit）が枠を大きくする
 * - 左の共通の領域は利用者がマウスで自由に大きさを変えるので見ない
 * 直すものがなければ null を返す（図面を書き換えない。onChange の繰り返しを起こさない）。
 */
import { centerHeaders } from './resizeBoard';
import { bump } from './elements';
import { COLUMNS, wipDataOf, type SceneElement } from './types';

/** いちばん多い値（同じ数なら大きい方） */
const majority = (values: readonly number[]) => {
  const counts = new Map<number, number>();
  for (const value of values) counts.set(value, (counts.get(value) ?? 0) + 1);
  let best = values[0];
  for (const [value, count] of Array.from(counts)) {
    const bestCount = counts.get(best)!;
    if (count > bestCount || (count === bestCount && value > best)) best = value;
  }
  return best;
};

const laneParts = (elements: readonly SceneElement[], member: string) =>
  elements.filter((el) => {
    const data = wipDataOf(el);
    if (el.isDeleted || el.type === 'text') return false;
    if (data?.kind === 'cell') return data.member === member && data.column !== 'new';
    return data?.kind === 'label' && data.member === member;
  });

export const alignBoard = (elements: readonly SceneElement[]): SceneElement[] | null => {
  const changes = new Map<string, Partial<SceneElement>>();
  const set = (el: SceneElement, change: Partial<SceneElement>) =>
    changes.set(el.id, { ...changes.get(el.id), ...change });
  const byId = new Map(elements.map((el) => [el.id, el]));

  const members = new Set<string>();
  for (const el of elements) {
    const data = wipDataOf(el);
    if (!el.isDeleted && data?.kind === 'cell' && data.member !== null) members.add(data.member);
  }

  for (const member of Array.from(members)) {
    const parts = laneParts(elements, member);
    const top = majority(parts.map((el) => el.y));
    const height = Math.max(...parts.map((el) => el.height));
    for (const el of parts) {
      if (el.y === top && el.height === height) continue;
      set(el, { y: top, height });
      const labelText = wipDataOf(el)?.kind === 'label' ? byId.get(`${el.id}-text`) : undefined;
      if (labelText && !labelText.isDeleted && el.y !== top) set(labelText, { y: labelText.y + top - el.y });
    }
  }

  for (const { key } of COLUMNS) {
    const cells = elements.filter((el) => {
      const data = wipDataOf(el);
      return !el.isDeleted && data?.kind === 'cell' && data.member !== null && data.column === key;
    });
    if (!cells.length) continue;
    const left = majority(cells.map((el) => el.x));
    const width = Math.max(...cells.map((el) => el.width));
    for (const el of cells) {
      if (el.x !== left || el.width !== width) set(el, { x: left, width });
    }
  }

  if (!changes.size) return null;
  const aligned = elements.map((el) => {
    const change = changes.get(el.id);
    return change ? bump(el, change) : el;
  });
  return centerHeaders(aligned);
};
