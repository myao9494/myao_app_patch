/**
 * 「API キーを設定」の E2E（設定画面 → API キーを変更 → Redmine で確かめて保存）
 *
 * - 偽の Redmine が受け付けないキーは保存しない（理由を出し、ファイルも書かない）
 * - 受け付けたキーは、Mac ならシェルの設定ファイルに `export REDMINE_API_KEY="..."` を書き、だれのキーかを出す
 * E2E の FastAPI は WIP_APIKEY_RC_FILE（server-env.json）で書き込み先を test-results/ に替えてあり、本物の ~/.zshrc には触らない。
 * 保存するのは E2E の FastAPI がもともと持っているのと同じキーなので、並んで走るほかのテストに響かない。
 * Windows では本物のユーザー環境変数に書いてしまうので走らせない（Windows の書き方は pytest で確かめる）。
 */
import fs from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

import { PORT_A, makeSharedDrawing } from '../../../e2e/helpers';
import { E2E_REDMINE_KEY, FakeRedmine } from './wipFakeRedmine';
import { makeEmptyDrawing, openWipUser, writeWipConfig } from './wipHelpers';

test.skip(process.platform === 'win32', 'Windows では本物のユーザー環境変数に書いてしまう');

let fake: FakeRedmine | null = null;
test.afterEach(async () => {
  await fake?.close();
  fake = null;
});

test('設定画面の「API キーを変更」: 受け付けてもらえないキーは保存せず、受け付けたキーをこの PC に保存する', async ({ browser }) => {
  fake = await new FakeRedmine([]).start();
  const { folder } = makeSharedDrawing();
  const filePath = makeEmptyDrawing(folder);
  writeWipConfig(filePath, fake.url);
  const page = await openWipUser(browser, PORT_A, filePath);

  const info = await (await page.request.get(`http://localhost:${PORT_A}/api/wip/apikey`)).json();
  expect(info).toMatchObject({ platform: 'mac', configured: true });
  const rcFile = path.resolve(info.target);
  fs.rmSync(rcFile, { force: true });

  await page.getByRole('button', { name: '設定', exact: true }).click();
  const settings = page.getByRole('dialog', { name: 'WIP ボードの設定' });
  await expect(settings.getByText('この PC の API キー: 設定済み')).toBeVisible();
  await settings.getByRole('button', { name: 'API キーを変更' }).click();

  const dialog = page.getByRole('dialog', { name: 'API キーを設定' });
  await expect(dialog.getByLabel('保存先')).toContainText(info.target);
  await expect(dialog.getByRole('link', { name: '個人設定を開く' })).toHaveAttribute('href', `${fake.url}/my/account`);

  // 記号の入ったキーは問い合わせる前に断る
  await dialog.getByLabel('API キー').fill('abc def');
  await dialog.getByRole('button', { name: 'Redmine で確かめて保存' }).click();
  await expect(dialog.getByRole('alert')).toContainText('英数字');

  // Redmine が受け付けないキー → 保存しない
  await dialog.getByLabel('API キー').fill('wrongKey12345678');
  await dialog.getByRole('button', { name: 'Redmine で確かめて保存' }).click();
  await expect(dialog.getByRole('alert')).toContainText('受け付けてもらえません');
  expect(fs.existsSync(rcFile)).toBe(false);

  // 正しいキー（入力欄は伏せ字）→ 保存して、だれのキーかを出す
  await expect(dialog.getByLabel('API キー')).toHaveAttribute('type', 'password');
  await dialog.getByLabel('API キー').fill(E2E_REDMINE_KEY);
  await dialog.getByLabel('API キー').press('Enter');
  await expect(dialog).toHaveCount(0);
  await expect(settings.getByText('この PC の API キー: 保存しました（山田 太郎 さんのキー）')).toBeVisible();
  expect(fs.readFileSync(rcFile, 'utf-8')).toContain(`export REDMINE_API_KEY="${E2E_REDMINE_KEY}"`);
  // キーは図面にも設定ファイルにも入らない
  expect(fs.readFileSync(filePath, 'utf-8')).not.toContain(E2E_REDMINE_KEY);
});
