/**
 * ヘッダーボタン（左上）の置き場所の E2E テスト
 *
 * 幅の狭い画面（スマホ・タブレット・PC の画面の半分）でも、ヘッダーのボタンが Excalidraw のツール・設定パネル・
 * 操作のヒントと重ならず、画面の中に収まることを、実際に描かれた位置で確かめる。
 * メニューやダイアログが同じ場所に開くときは、ヘッダーのボタンを隠して、メニューの項目を押せるようにする。
 */
import { expect, test, type Page } from '@playwright/test';

import { PORT_A, makeSharedDrawing, openUser, seedDrawing, seedRect } from './helpers';

const SIZES = [
  { name: 'スマホ（小さめ）', width: 360, height: 740 },
  { name: 'スマホ', width: 390, height: 844 },
  { name: 'スマホ（横向き）', width: 844, height: 390 },
  { name: 'タブレット（縦）', width: 768, height: 1024 },
  { name: 'PC の画面の半分', width: 960, height: 800 },
  { name: 'タブレット（横）', width: 1024, height: 768 },
  { name: 'ツールバーの横に収まらなくなる幅', width: 1239, height: 800 },
  { name: 'PC', width: 1280, height: 800 },
];

/** ヘッダーのボタンと重なっている、Excalidraw の部品（ボタン・ツール・枠・ヒント・開いたメニューやダイアログ）の名前 */
const overlappedParts = (page: Page) =>
  page.evaluate(() => {
    const headerElement = document.querySelector('.custom-header .header-actions')!;
    if (getComputedStyle(headerElement).visibility === 'hidden') return [];
    const header = headerElement.getBoundingClientRect();
    const parts =
      '.excalidraw button, .excalidraw label, .excalidraw .Island, .excalidraw .HintViewer span, ' +
      '.context-menu, .dropdown-menu, .App-mobile-menu, .sidebar, .Modal__content';
    return Array.from(document.querySelectorAll<HTMLElement>(parts))
      .filter((element) => {
        const box = element.getBoundingClientRect();
        const isVisible = box.width > 0 && box.height > 0;
        return isVisible && box.left < header.right && header.left < box.right && box.top < header.bottom && header.top < box.bottom;
      })
      .map((element) => element.getAttribute('aria-label') || element.title || element.textContent || element.className);
  });

for (const { name, width, height } of SIZES) {
  test(`${name}（${width}×${height}）で、ヘッダーのボタンがほかの部品と重ならない`, async ({ browser }) => {
    const { filePath } = makeSharedDrawing();
    // 図形は画面の下の方に置く（右クリックのメニューが、画面の下端まで伸びるように）
    await seedDrawing(filePath, [seedRect('r1', width / 2 - 80, height * 0.55, 'a0')]);
    const page = await openUser(browser, PORT_A, filePath, ['r1']);
    await page.setViewportSize({ width, height });
    await expect.poll(() => overlappedParts(page), { message: '開いた直後' }).toEqual([]);

    for (const button of await page.locator('.custom-header button').all()) {
      await expect(button).toBeInViewport({ ratio: 1 });
    }

    await page.keyboard.press('a');
    await expect(page.locator('.excalidraw .HintViewer')).toBeVisible();
    expect(await overlappedParts(page), '矢印ツールのヒントが出ているとき').toEqual([]);

    await page.keyboard.press('v');
    await page.keyboard.press('ControlOrMeta+a');
    await expect.poll(() => page.evaluate(() => Object.keys((window as any).__EXCALIDRAW_API__.getAppState().selectedElementIds).length)).toBe(1);
    await expect.poll(() => overlappedParts(page), { message: '図形を選んで設定パネルが出ているとき' }).toEqual([]);

    const isMobileLayout = await page.evaluate(() => Boolean(document.querySelector('.excalidraw--mobile')));
    if (isMobileLayout) {
      const settingsButton = page.locator('.App-toolbar-content button').nth(1);
      await settingsButton.click();
      await expect(page.locator('.App-mobile-menu')).toBeVisible();
      expect(await overlappedParts(page), 'スマホの設定パネルを開いたとき').toEqual([]);
      await settingsButton.click();
      await expect(page.locator('.App-mobile-menu')).toBeHidden();
    }

    await page.mouse.click(width / 2, height * 0.55 + 50, { button: 'right' });
    await expect(page.locator('.context-menu')).toBeVisible();
    expect(await overlappedParts(page), '右クリックのメニューを開いたとき').toEqual([]);
    await page.keyboard.press('Escape');
    await expect(page.locator('.context-menu')).toBeHidden();

    await page.keyboard.press('ControlOrMeta+Shift+e');
    const dialog = page.locator('.Modal__content');
    await expect(dialog).toBeVisible();
    expect(await overlappedParts(page), '画像の書き出しのダイアログを開いたとき').toEqual([]);
    await dialog.locator('button:visible, input:visible').first().focus(); // 中にフォーカスがあるときだけ Esc で閉じる
    await page.keyboard.press('Escape');
    await expect(dialog).toBeHidden();
    await expect(page.locator('.custom-header .header-actions'), '閉じたら元に戻す').toBeVisible();

    await page.keyboard.press('Escape');
    await page.mouse.move(width / 2, height / 2);
    await page.mouse.wheel(0, 20_000);
    await expect(page.locator('.scroll-back-to-content')).toBeVisible();
    expect(await overlappedParts(page), '「コンテンツに戻る」が出ているとき').toEqual([]);
  });
}
