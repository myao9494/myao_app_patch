/**
 * 後から読み込む部品が見つからなかったときのテスト
 */
import { afterEach, describe, expect, it, vi } from "vitest";

/** 確認への答えを決めた偽の window を用意し、部品を読み込めなかった知らせを送れるようにする */
async function install(answer: boolean) {
  const reload = vi.fn();
  const fakeWindow = Object.assign(new EventTarget(), { confirm: vi.fn(() => answer), location: { reload } });
  vi.stubGlobal("window", fakeWindow);
  vi.resetModules();
  const { installStaleTabReload } = await import("./staleTab");
  installStaleTabReload();
  return { reload, confirm: fakeWindow.confirm, failToLoad: () => fakeWindow.dispatchEvent(new Event("vite:preloadError")) };
}

describe("installStaleTabReload", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it("理由を示して確かめ、了解されたら画面を読み込み直す", async () => {
    const { reload, confirm, failToLoad } = await install(true);

    failToLoad();

    expect(confirm).toHaveBeenCalledWith(expect.stringContaining("保存していない内容は消えます"));
    expect(reload).toHaveBeenCalledTimes(1);
  });

  it("断られたら読み込み直さず、同じ画面では二度と聞かない", async () => {
    const { reload, confirm, failToLoad } = await install(false);

    failToLoad();
    failToLoad();

    expect(confirm).toHaveBeenCalledTimes(1);
    expect(reload).not.toHaveBeenCalled();
  });
});
