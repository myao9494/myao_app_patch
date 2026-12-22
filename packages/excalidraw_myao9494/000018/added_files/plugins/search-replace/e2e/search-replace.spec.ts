/**
 * 検索・置換プラグインの E2E テスト（実際の Chrome・Excalidraw・FastAPI）
 *
 * 図面に付箋（タスクの目印付き・なし）と文字を置いて開き、Cmd/Ctrl + Shift + F・検索・正規表現・フィルター・
 * クリックでの移動・ダブルクリックでのリンク・置換・元に戻すを、実際のキーボードとマウスで確かめる。
 */
import { expect, test, type Page } from '@playwright/test';

import { PORT_A, makeSharedDrawing, openUser, seedDrawing } from '../../../e2e/helpers';

let index = 0;
const common = (fields: Record<string, unknown>): Record<string, unknown> => ({
  angle: 0, strokeColor: '#1e1e1e', backgroundColor: 'transparent', fillStyle: 'solid', strokeWidth: 1, strokeStyle: 'solid',
  roughness: 0, opacity: 100, groupIds: [], frameId: null, roundness: null, seed: 1, version: 1, versionNonce: 1,
  isDeleted: false, boundElements: null, updated: 1, link: null, locked: false, customData: null,
  index: `a${(index++).toString(36).padStart(3, '0')}`, ...fields,
});
const textElement = (id: string, text: string, x: number, y: number, containerId: string | null = null, width = 280) =>
  common({
    id, type: 'text', x, y, width, height: 25 * text.split('\n').length, text, originalText: text, fontSize: 20, fontFamily: 1,
    textAlign: 'left', verticalAlign: 'top', containerId, autoResize: true, lineHeight: 1.25,
  });
/** 付箋（四角 + 文字）。task なら WIP ボードのタスクの目印を付ける */
const sticky = (id: string, text: string, x: number, y: number, opts: { task?: boolean; link?: string } = {}) => [
  common({
    id, type: 'rectangle', x, y, width: 300, height: 90, backgroundColor: '#fef3bd', link: opts.link ?? null,
    boundElements: [{ type: 'text', id: `${id}-text` }],
    customData: opts.task ? { wip: { kind: 'task', redmineId: 1 } } : null,
  }),
  textElement(`${id}-text`, text, x + 5, y + 5, id),
];

const LINK = `http://localhost:${PORT_A}/?from=search-replace-test`;
const ELEMENTS = [
  ...sticky('t1', '#1301\n2026年の試験データの調査', 100, 100, { task: true, link: LINK }),
  ...sticky('t2', '未登録\n価格の調査', 100, 300, { task: true }),
  ...sticky('m1', '朝会メモ: 調査は 2027年 まで', 600, 100),
  textElement('free', 'Survey の結果を共有', 600, 400),
];
const IDS = ELEMENTS.map((el) => el.id as string).sort();

const open = async (browser: Parameters<typeof openUser>[0]) => {
  const { filePath } = makeSharedDrawing();
  index = 0;
  await seedDrawing(filePath, ELEMENTS);
  const page = await openUser(browser, PORT_A, filePath, IDS);
  await page.keyboard.press('ControlOrMeta+Shift+F');
  await expect(page.getByRole('search', { name: '検索と置換' })).toBeVisible();
  await expect(page.getByLabel('検索', { exact: true })).toBeFocused();
  return page;
};
const panel = (page: Page) => page.getByRole('search', { name: '検索と置換' });
const results = (page: Page) => panel(page).getByRole('list', { name: '検索結果' }).getByRole('listitem');
const textOf = (page: Page, id: string) =>
  page.evaluate((target) => (window as any).__EXCALIDRAW_API__.getSceneElements().find((el: any) => el.id === target)?.originalText, id);

test('スマホの幅でも、パネルがヘッダーのボタンと重ならず、画面の中に収まる', async ({ browser }) => {
  const page = await open(browser);
  await page.setViewportSize({ width: 390, height: 844 });

  const header = (await page.locator('.custom-header .header-actions').boundingBox())!;
  const box = (await panel(page).boundingBox())!;
  expect(box.y).toBeGreaterThanOrEqual(header.y + header.height);
  expect(box.x).toBeGreaterThanOrEqual(0);
  expect(box.x + box.width).toBeLessThanOrEqual(390);
});

test('1. Cmd/Ctrl + Shift + F で開き、検索・正規表現・フィルターで絞れる。正規表現が正しくなければ知らせる', async ({ browser }) => {
  const page = await open(browser);
  await page.keyboard.type('調査');
  await expect(panel(page)).toContainText('1 / 3 件（3 か所）');
  await expect(results(page)).toHaveCount(3);
  await expect(results(page).first()).toContainText('タスク #1301');

  await panel(page).getByRole('button', { name: 'タスク', exact: true }).click();
  await expect(results(page)).toHaveCount(2);
  await panel(page).getByRole('button', { name: 'その他の文字' }).click();
  await expect(results(page)).toHaveCount(1);
  await panel(page).getByRole('button', { name: 'すべて' }).click();

  const search = page.getByLabel('検索', { exact: true });
  await search.fill('\\d{4}年');
  await expect(panel(page)).toContainText('結果なし'); // 正規表現がオフなら記号のまま探す
  await panel(page).getByRole('button', { name: '正規表現' }).click();
  await expect(results(page)).toHaveCount(2);
  await search.fill('(調査');
  await expect(panel(page).getByRole('alert')).toContainText('正規表現が正しくありません');

  await panel(page).getByRole('button', { name: '正規表現' }).click();
  await search.fill('survey');
  await expect(results(page)).toHaveCount(1);
  await panel(page).getByRole('button', { name: '大文字と小文字を区別' }).click();
  await expect(panel(page)).toContainText('結果なし');
});

test('2. クリックでその付箋を選んで画面に出し、ダブルクリックで付箋のリンクを開く（リンクがなければ移動だけ）', async ({ browser }) => {
  const page = await open(browser);
  await page.keyboard.type('調査');
  await expect(results(page)).toHaveCount(3);

  // 結果は上から下、左から右の順（t1 → m1 → t2）
  await results(page).nth(1).click();
  await expect
    .poll(() => page.evaluate(() => Object.keys((window as any).__EXCALIDRAW_API__.getAppState().selectedElementIds)))
    .toEqual(['m1']);
  // Enter で次へ（3 件目）
  await page.getByLabel('検索', { exact: true }).press('Enter');
  await expect
    .poll(() => page.evaluate(() => Object.keys((window as any).__EXCALIDRAW_API__.getAppState().selectedElementIds)))
    .toEqual(['t2']);

  const popup = page.context().waitForEvent('page', { timeout: 10_000 });
  await results(page).first().dblclick();
  expect((await popup).url()).toContain('from=search-replace-test');

  // リンクのない結果のダブルクリックは、新しいタブを開かない
  let opened = false;
  page.context().on('page', () => (opened = true));
  await results(page).nth(1).dblclick();
  await page.waitForTimeout(1000);
  expect(opened).toBe(false);
});

test('3. すべて置換（$1 の後方参照）。タスクの見出しは書き換えず、元に戻すで戻せる', async ({ browser }) => {
  const page = await open(browser);
  await panel(page).getByRole('button', { name: '正規表現' }).click();
  await page.getByLabel('検索', { exact: true }).fill('(\\d{4})年');
  await panel(page).getByRole('button', { name: '置換を開く' }).click();
  await page.getByLabel('置換', { exact: true }).fill('$1 年度');
  await panel(page).getByRole('button', { name: 'すべて置換' }).click();

  await expect.poll(() => textOf(page, 't1-text')).toBe('#1301\n2026 年度の試験データの調査');
  expect(await textOf(page, 'm1-text')).toBe('朝会メモ: 調査は 2027 年度 まで');
  await expect(panel(page)).toContainText('2 件を置き換えました');
  await expect(panel(page)).toContainText('登録済みのタスク 1 件は、次の同期で Redmine の題名も変わります');

  // 見出しの番号では置換しない
  await page.getByLabel('検索', { exact: true }).fill('1301');
  await page.getByLabel('置換', { exact: true }).fill('9999');
  await panel(page).getByRole('button', { name: 'すべて置換' }).click();
  expect(await textOf(page, 't1-text')).toBe('#1301\n2026 年度の試験データの調査');

  // 図面をクリックしてから元に戻す
  await page.keyboard.press('Escape');
  await page.mouse.click(1100, 700);
  await page.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => textOf(page, 't1-text')).toBe('#1301\n2026年の試験データの調査');
  expect(await textOf(page, 'm1-text')).toBe('朝会メモ: 調査は 2027年 まで');
});

test('4. 「置換」は選んでいる結果だけ。長くなった付箋は高さが伸びる', async ({ browser }) => {
  const page = await open(browser);
  await page.getByLabel('検索', { exact: true }).fill('調査');
  await panel(page).getByRole('button', { name: '置換を開く' }).click();
  await page.getByLabel('置換', { exact: true }).fill('とても長い説明を書いた調査の結果のまとめと関係者への共有と次の打合せの準備');
  await results(page).nth(2).click(); // t2（上から下、左から右の順で 3 件目）
  await panel(page).getByRole('button', { name: '置換', exact: true }).click();

  await expect.poll(() => textOf(page, 't2-text')).toContain('とても長い説明');
  expect(await textOf(page, 't1-text')).toBe('#1301\n2026年の試験データの調査');
  expect(await textOf(page, 'm1-text')).toBe('朝会メモ: 調査は 2027年 まで');
  const sizes = await page.evaluate(() => {
    const els = (window as any).__EXCALIDRAW_API__.getSceneElements();
    const rect = els.find((el: any) => el.id === 't2');
    const text = els.find((el: any) => el.id === 't2-text');
    return { rect: rect.height, textBottom: text.y + text.height - rect.y };
  });
  expect(sizes.rect).toBeGreaterThan(90);
  expect(sizes.textBottom).toBeLessThanOrEqual(sizes.rect);
});

test('5. Esc で閉じ、図面にキーボードの入力先が戻る', async ({ browser }) => {
  const page = await open(browser);
  await page.keyboard.type('調査');
  await page.keyboard.press('Escape');
  await expect(panel(page)).toHaveCount(0);
  // 入力先が図面に戻っているので、R で四角のツールに切り替わる
  await page.keyboard.press('r');
  await expect.poll(() => page.evaluate(() => (window as any).__EXCALIDRAW_API__.getAppState().activeTool.type)).toBe('rectangle');
});
