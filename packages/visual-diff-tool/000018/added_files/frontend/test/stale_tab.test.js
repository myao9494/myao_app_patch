/**
 * 後から読み込む部品が見つからなかったときの処理（lib/staleTab.js）の単体テスト。
 */

import test from "node:test";
import assert from "node:assert/strict";

/** 確認への答えを決めた偽の window を用意し、部品を読み込めなかった知らせを送れるようにする */
async function install(answer) {
  const calls = { messages: [], reloads: 0 };
  globalThis.window = Object.assign(new EventTarget(), {
    confirm: (message) => {
      calls.messages.push(message);
      return answer;
    },
    location: { reload: () => { calls.reloads += 1; } },
  });
  const { installStaleTabReload } = await import(`../src/lib/staleTab.js?answer=${answer}`);
  installStaleTabReload();
  return { calls, failToLoad: () => window.dispatchEvent(new Event("vite:preloadError")) };
}

test("理由を示して確かめ、了解されたら画面を読み込み直す", async () => {
  const { calls, failToLoad } = await install(true);

  failToLoad();

  assert.match(calls.messages[0], /保存していない内容は消えます/);
  assert.equal(calls.reloads, 1);
});

test("断られたら読み込み直さず、同じ画面では二度と聞かない", async () => {
  const { calls, failToLoad } = await install(false);

  failToLoad();
  failToLoad();

  assert.equal(calls.messages.length, 1);
  assert.equal(calls.reloads, 0);
});
