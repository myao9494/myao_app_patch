/**
 * @vitest-environment jsdom
 * 日本語入力の変換中かどうかの判定（utils/ime.ts）のテスト
 */
import { describe, expect, it } from 'vitest';
import { isImeComposing, isPlainEnter } from '../ime';

const keydown = (init: KeyboardEventInit & { keyCode?: number }) => {
  const event = new KeyboardEvent('keydown', init);
  if (init.keyCode !== undefined) Object.defineProperty(event, 'keyCode', { value: init.keyCode });
  return event;
};

describe('isImeComposing / isPlainEnter', () => {
  it('変換中（isComposing）の Enter は、確定の Enter とみなすこと（Chrome など）', () => {
    expect(isImeComposing(keydown({ key: 'Enter', isComposing: true }))).toBe(true);
    expect(isPlainEnter(keydown({ key: 'Enter', isComposing: true }))).toBe(false);
  });

  it('keyCode が 229 の Enter も、確定の Enter とみなすこと（Safari）', () => {
    expect(isPlainEnter(keydown({ key: 'Enter', keyCode: 229 }))).toBe(false);
  });

  it('確定（compositionend）のすぐあとの Enter も、確定の Enter とみなすこと', () => {
    window.dispatchEvent(new CompositionEvent('compositionend'));
    expect(isPlainEnter(keydown({ key: 'Enter' }))).toBe(false);
  });

  it('React のイベント（nativeEvent を持つ）もそのまま判定できること', () => {
    expect(isPlainEnter({ key: 'Enter', nativeEvent: { isComposing: true, keyCode: 13, timeStamp: 0 } })).toBe(false);
    expect(isPlainEnter({ key: 'a', nativeEvent: { isComposing: false, keyCode: 65, timeStamp: 1e9 } })).toBe(false);
  });

  it('ふつうの Enter は、そのまま使えること', async () => {
    // 前のテストの確定から十分たってから押す
    await new Promise((resolve) => setTimeout(resolve, 150));
    expect(isPlainEnter(keydown({ key: 'Enter', keyCode: 13 }))).toBe(true);
  });
});
