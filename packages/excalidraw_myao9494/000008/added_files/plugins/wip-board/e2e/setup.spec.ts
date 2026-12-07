/**
 * 「WIP ボードを始める」の E2E（実際の Chrome・Excalidraw・FastAPI・偽の Redmine）
 *
 * 設定のない図面で、ハンバーガーメニューの「WIP ボードを始める」→ 下書きの入った設定画面 →「作成してボードを描く」で、
 * 図面の隣に .wip.json ができ（API キーは書かない）、ボードが描かれて WIP のパネルが使えるようになる。
 * ハンバーガーメニューの Excalidraw の既定の項目は残ること、設定のある図面では「WIP の設定を開く」になることも確かめる。
 */
import fs from 'node:fs';

import { expect, test, type Browser, type Page } from '@playwright/test';

import { PORT_A, PORT_B, makeSharedDrawing } from '../../../e2e/helpers';
import { FakeRedmine } from './wipFakeRedmine';
import { makeEmptyDrawing, openWipUser, wipConfigPath, writeWipConfig } from './wipHelpers';

const fakes: FakeRedmine[] = [];
test.afterEach(async () => {
  await Promise.all(fakes.splice(0).map((fake) => fake.close()));
});

const startFake = async () => {
  const fake = await new FakeRedmine([]).start();
  fakes.push(fake);
  return fake;
};

/** WIP の設定がない図面を開く（WIP のパネルは出ない） */
const openPlain = async (browser: Browser, port: number, filePath: string, page?: Page) => {
  const target = page ?? (await (await browser.newContext()).newPage());
  await target.goto(`http://localhost:${port}/?e2e=1&filepath=${encodeURIComponent(filePath)}`);
  await target.waitForFunction(() => Boolean((window as any).__EXCALIDRAW_API__));
  await target.waitForTimeout(500);
  return target;
};

const openMenu = async (page: Page) => {
  // ハンバーガーのボタンは 1 つだけ（既定のメニューが残って 2 つ並ぶ不具合があった）
  await expect(page.getByTestId('main-menu-trigger')).toHaveCount(1);
  await page.getByTestId('main-menu-trigger').click();
  await expect(page.getByTestId('load-button')).toBeVisible();
};
const setupDialog = (page: Page) => page.getByRole('dialog', { name: 'WIP ボードを始める' });
const cellCount = (page: Page) =>
  page.evaluate(() => (window as any).__EXCALIDRAW_API__.getSceneElements().filter((el: any) => el.customData?.wip?.kind === 'cell').length);

test('1. メニューの「WIP ボードを始める」→ 下書きを確かめて作成すると、.wip.json ができてボードが描かれる', async ({ browser }) => {
  const fake = await startFake();
  const { folder } = makeSharedDrawing();
  const filePath = makeEmptyDrawing(folder);
  const page = await openPlain(browser, PORT_A, filePath);
  await expect(page.getByLabel('WIP ボード', { exact: true })).toHaveCount(0);

  // ハンバーガーメニュー: Excalidraw の既定の項目は残り、「WIP ボードを始める」が足されている
  await openMenu(page);
  for (const id of ['load-button', 'json-export-button', 'image-export-button', 'search-menu-button', 'help-menu-item', 'clear-canvas-button', 'toggle-dark-mode']) {
    await expect(page.getByTestId(id)).toBeVisible();
  }
  await page.getByTestId('plugin-menu-wip-board-start').click();
  const dialog = setupDialog(page);
  await expect(dialog).toBeVisible();
  await expect(dialog).toContainText('team.wip.json');

  // URL を入れて接続すると、API キーの持ち主・プロジェクト・ステータスが下書きに入る
  await dialog.getByLabel('Redmine の URL').fill(fake.url);
  await dialog.getByRole('button', { name: '接続' }).click();
  await expect(dialog.getByLabel('接続の結果')).toContainText('山田 太郎');
  await expect(dialog.getByLabel('ToDoのステータス')).toHaveValue('新規');
  await expect(dialog.getByLabel('Doneのステータス')).toHaveValue('終了');
  // 登録のトラッカーは、先頭の「バグ」ではなく「タスク」を下書きにする
  await expect(dialog.getByLabel('登録するときのトラッカー')).toHaveValue('1');

  // プロジェクトを選ぶと、そのメンバーが出る（自分は最初から選んである。グループは出ない）
  await dialog.getByLabel('設計チーム（team）').check();
  await dialog.getByLabel('品質（quality）').check();
  await expect(dialog.getByLabel('鈴木を段にする')).toBeVisible();
  await expect(dialog.getByLabel('山田を段にする')).toBeChecked(); // 名前は Redmine のメンバー一覧のまま
  await expect(dialog.getByText('設計グループ')).toHaveCount(0);
  await dialog.getByLabel('佐藤を段にする').check();
  await dialog.getByLabel('佐藤の WIP 上限').fill('3');

  // 表示: プロジェクトのチェックボックスと名前は 1 行に並び、選んだ人には色の見本が出る
  const box = await dialog.getByLabel('設計チーム（team）').boundingBox();
  const row = await dialog.locator('.wip-setup__projects label').first().boundingBox();
  expect(row!.height).toBeLessThan(box!.height * 2.5);
  const swatch = await dialog.locator('.wip-settings__members .wip-panel__swatch').first().boundingBox();
  expect(swatch!.width).toBeGreaterThanOrEqual(12);

  await dialog.getByRole('button', { name: '作成してボードを描く' }).click();
  await expect(dialog).toBeHidden();

  // 図面の隣に設定ファイルができる（API キーは書かない）
  const written = fs.readFileSync(wipConfigPath(filePath), 'utf-8');
  expect(written).not.toContain('e2eRedmineKey2026');
  const config = JSON.parse(written);
  expect(config.redmine).toMatchObject({ url: fake.url, projects: ['team', 'quality'], defaultProject: 'team', trackerId: 1 });
  expect(config.members.map((m: any) => [m.name, m.redmineUserId, m.wipLimit])).toEqual([
    ['山田', 5, 2],
    ['佐藤', 6, 3],
  ]);
  expect(config.columns).toEqual({ todo: '新規', wip: '進行中', pending: 'フィードバック', done: '終了' });

  // ボードが描かれ、WIP のパネルが使える。メニューは「WIP の設定を開く」に変わる
  await expect(page.getByLabel('WIP ボード', { exact: true })).toBeVisible();
  await expect.poll(() => cellCount(page)).toBe(2 * 5 + 1);
  await openMenu(page);
  await expect(page.getByTestId('plugin-menu-wip-board-start')).toHaveCount(0);
  await page.getByTestId('plugin-menu-wip-board-settings').click();
  await expect(page.getByRole('dialog', { name: 'WIP ボードの設定' })).toBeVisible();
  await page.getByRole('dialog', { name: 'WIP ボードの設定' }).getByRole('button', { name: '閉じる' }).click();

  // もう 1 人が開くと、そのまま WIP ボードとして使える
  const other = await openWipUser(browser, PORT_B, filePath);
  await expect.poll(() => cellCount(other)).toBe(2 * 5 + 1);

  // 同じブラウザで別の図面を始めると、前回の URL が下書きに入り、すぐ接続を確かめる
  const second = makeEmptyDrawing(folder, 'second.excalidraw');
  await openPlain(browser, PORT_A, second, page);
  await openMenu(page);
  await page.getByTestId('plugin-menu-wip-board-start').click();
  await expect(setupDialog(page).getByLabel('Redmine の URL')).toHaveValue(fake.url);
  await expect(setupDialog(page).getByLabel('接続の結果')).toContainText('山田 太郎');
  await setupDialog(page).getByRole('button', { name: 'キャンセル' }).click();
  expect(fs.existsSync(wipConfigPath(second))).toBe(false); // キャンセルでは何も作らない
});

test('2. 足りないものは作成の前に知らせる。メンバーを読めない Redmine では名前と ID を手で入れる', async ({ browser }) => {
  const fake = await startFake();
  fake.failMemberships = true;
  const { folder } = makeSharedDrawing();
  const filePath = makeEmptyDrawing(folder);
  const page = await openPlain(browser, PORT_A, filePath);
  await openMenu(page);
  await page.getByTestId('plugin-menu-wip-board-start').click();
  const dialog = setupDialog(page);
  await dialog.getByLabel('Redmine の URL').fill(fake.url);
  await dialog.getByRole('button', { name: '接続' }).click();
  await expect(dialog.getByLabel('接続の結果')).toBeVisible();

  // プロジェクトを選ばずに作成 → 理由を出して作らない
  await dialog.getByRole('button', { name: '作成してボードを描く' }).click();
  await expect(dialog.getByRole('alert')).toContainText('取り込むプロジェクトを 1 つ以上選んでください');
  expect(fs.existsSync(wipConfigPath(filePath))).toBe(false);

  await dialog.getByLabel('設計チーム（team）').check();
  await expect(dialog.getByRole('alert').first()).toContainText('ユーザー ID を手で入れてください');
  await dialog.getByRole('button', { name: '人を手で足す' }).click();
  await dialog.getByLabel('名前', { exact: true }).fill('鈴木');
  await dialog.getByLabel('Redmine のユーザー ID').fill('7');
  await dialog.getByRole('button', { name: '作成してボードを描く' }).click();
  await expect(dialog).toBeHidden();
  const config = JSON.parse(fs.readFileSync(wipConfigPath(filePath), 'utf-8'));
  expect(config.members.map((m: any) => [m.name, m.redmineUserId])).toEqual([
    ['山田 太郎', 5],
    ['鈴木', 7],
  ]);
});

test('3. 設定のある図面では「WIP の設定を開く」だけ。既にある設定は上書きしない', async ({ browser }) => {
  const fake = await startFake();
  const { folder } = makeSharedDrawing();
  const filePath = makeEmptyDrawing(folder);
  writeWipConfig(filePath, fake.url);
  const before = fs.readFileSync(wipConfigPath(filePath), 'utf-8');
  const page = await openWipUser(browser, PORT_A, filePath);
  await openMenu(page);
  await expect(page.getByTestId('plugin-menu-wip-board-start')).toHaveCount(0);
  await page.getByTestId('plugin-menu-wip-board-settings').click();
  await expect(page.getByRole('dialog', { name: 'WIP ボードの設定' })).toBeVisible();
  expect(fs.readFileSync(wipConfigPath(filePath), 'utf-8')).toBe(before);
});
