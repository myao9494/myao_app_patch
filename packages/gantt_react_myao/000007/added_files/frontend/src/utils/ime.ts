/**
 * 日本語入力（IME）の変換中かどうかの判定。
 *
 * 変換を確定するための Enter で、保存・送信・追加をしてしまわないように、Enter を受けるところはすべてこれを使う。
 * ブラウザーによって、確定の Enter の届き方が違う:
 * - Chrome など: keydown の isComposing が true
 * - Safari: isComposing が false のことがあるが、keyCode が 229（IME が処理中のキー）になる
 * - 確定（compositionend）のすぐあとに keydown が来るブラウザーもあるので、確定から少しの間も変換中とみなす
 */

/** 確定（compositionend）のすぐあとの Enter も、確定の Enter とみなす時間（ms） */
const AFTER_COMPOSITION_MS = 100;

let lastCompositionEnd = -Infinity;

if (typeof window !== 'undefined') {
  window.addEventListener(
    'compositionend',
    (event) => {
      lastCompositionEnd = event.timeStamp || performance.now();
    },
    true,
  );
}

type KeyEventLike = Pick<KeyboardEvent, 'isComposing' | 'keyCode' | 'timeStamp'>;

/** その keydown が日本語入力の変換中（確定の Enter を含む）なら true。React のイベントもそのまま渡せる */
export function isImeComposing(event: KeyEventLike | { nativeEvent: KeyEventLike }): boolean {
  const native = 'nativeEvent' in event ? event.nativeEvent : event;
  if (native.isComposing || native.keyCode === 229) return true;
  const now = native.timeStamp || performance.now();
  return now - lastCompositionEnd >= 0 && now - lastCompositionEnd < AFTER_COMPOSITION_MS;
}

/** 日本語入力の確定ではない、ふつうの Enter か（保存・送信・追加に使ってよい Enter） */
export function isPlainEnter(event: (KeyEventLike & { key: string }) | { key: string; nativeEvent: KeyEventLike }): boolean {
  return event.key === 'Enter' && !isImeComposing(event);
}
