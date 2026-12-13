/**
 * 元に戻せる（Cmd/Ctrl+Z が効く）テキストエリアの書き換え
 * - テキストエリアの value を直接書き換えると、ブラウザの「元に戻す」の履歴が切れる
 *   （Enter でのリスト継続の後に Cmd+Z を押しても、何も戻らなくなる）
 * - そこで、変わった範囲だけを選んで document.execCommand("insertText") で入れる。
 *   これはブラウザにとって利用者の入力と同じなので、履歴に残り input イベントも出る
 * - execCommand が使えない環境や、結果が期待と違うときは false を返し、呼び出し側が直接書き換える
 */

export interface TextReplacement {
  start: number;
  end: number;
  text: string;
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}

function isLowSurrogate(code: number): boolean {
  return code >= 0xdc00 && code <= 0xdfff;
}

/** before を after にするために置き換える最小の範囲と文字（同じなら null） */
export function computeTextReplacement(before: string, after: string): TextReplacement | null {
  if (before === after) return null;
  let start = 0;
  const maxPrefix = Math.min(before.length, after.length);
  while (start < maxPrefix && before.charCodeAt(start) === after.charCodeAt(start)) start += 1;
  // サロゲートペアの途中で区切らない
  if (start > 0 && isHighSurrogate(before.charCodeAt(start - 1))) start -= 1;

  let endBefore = before.length;
  let endAfter = after.length;
  while (endBefore > start && endAfter > start && before.charCodeAt(endBefore - 1) === after.charCodeAt(endAfter - 1)) {
    endBefore -= 1;
    endAfter -= 1;
  }
  if (endBefore < before.length && isLowSurrogate(before.charCodeAt(endBefore))) {
    endBefore += 1;
    endAfter += 1;
  }
  return { start, end: endBefore, text: after.slice(start, endAfter) };
}

/** textarea の内容を nextText にする。元に戻せる入力として入れられたら true */
export function applyUndoableReplacement(textarea: HTMLTextAreaElement, nextText: string): boolean {
  const replacement = computeTextReplacement(textarea.value, nextText);
  if (!replacement) return true;
  if (typeof document.execCommand !== "function") return false;

  if (document.activeElement !== textarea) textarea.focus({ preventScroll: true });
  textarea.setSelectionRange(replacement.start, replacement.end);
  const ok = replacement.text
    ? document.execCommand("insertText", false, replacement.text)
    : document.execCommand("delete", false, undefined);
  return ok && textarea.value === nextText;
}
