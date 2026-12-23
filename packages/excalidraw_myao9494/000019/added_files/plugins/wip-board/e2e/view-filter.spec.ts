/**
 * WIP ボードの表示のフィルター・印の E2E（自分の画面だけ。図面のデータは変えない）
 *
 * 担当者・開始日・Done・下書きで隠す（薄くする）、期日と止まっているタスクの印、「朝会」「自分の作業」「すべて表示」を、
 * 実際の Chrome・Excalidraw・FastAPI・偽の Redmine で確かめる。ほかの人の画面とファイルに影響しないことも確かめる。
 */
import { expect, test, type Page } from '@playwright/test';

import { PORT_A, PORT_B, loadFromDisk, makeSharedDrawing } from '../../../e2e/helpers';
import { FakeRedmine, type FakeIssue } from './wipFakeRedmine';
import { drawBoard, makeEmptyDrawing, openWipUser, sync, taskCenter, writeWipConfig } from './wipHelpers';

const fakes: FakeRedmine[] = [];
test.afterEach(async () => {
  await Promise.all(fakes.splice(0).map((fake) => fake.close()));
});

const day = (offset: number) => {
  const now = new Date();
  const d = new Date(now.getFullYear(), now.getMonth(), now.getDate() + offset);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};
const YAMADA = 5;
const SATO = 6;
const ISSUES: FakeIssue[] = [
  { id: 1, subject: '今日からの仕事', assigneeId: YAMADA, statusId: 1, startDate: day(0), dueDate: day(-1) }, // 期日を過ぎた
  { id: 2, subject: '来週からの仕事', assigneeId: YAMADA, statusId: 1, startDate: day(8), dueDate: day(2) }, // 期日が近い
  { id: 3, subject: '止まっている仕事', assigneeId: YAMADA, statusId: 2, updatedOn: new Date(Date.now() - 9 * 86_400_000).toISOString() },
  { id: 4, subject: '佐藤の仕事', assigneeId: SATO, statusId: 1 },
  { id: 5, subject: '佐藤の進行中', assigneeId: SATO, statusId: 2 },
];

const setup = async (browser: Parameters<typeof openWipUser>[0]) => {
  const fake = await new FakeRedmine(ISSUES.map((issue) => ({ ...issue }))).start();
  fakes.push(fake);
  const { folder } = makeSharedDrawing();
  const filePath = makeEmptyDrawing(folder);
  writeWipConfig(filePath, fake.url);
  const page = await openWipUser(browser, PORT_A, filePath);
  await drawBoard(page);
  await sync(page);
  await page.keyboard.press('ControlOrMeta+s');
  return { fake, filePath, page };
};

const wipPanel = (page: Page) => page.getByLabel('WIP ボード');
const openDetails = async (page: Page) => {
  const button = wipPanel(page).getByRole('button', { name: '絞り込み' });
  if (await button.count()) await button.click();
};
const laneMask = (page: Page, member: string) => page.getByTestId(`wip-lane-mask-${member}`);
const taskMask = (page: Page, id: number) => page.getByTestId(`wip-task-mask-wip-redmine-${id}`);
const selectedIds = (page: Page) =>
  page.evaluate(() => Object.keys((window as any).__EXCALIDRAW_API__.getAppState().selectedElementIds));
const diskVersions = async (filePath: string) =>
  JSON.stringify((await loadFromDisk(filePath)).elements.map((e) => [e.id, e.version]).sort());

test('スマホの幅でも、パネルがヘッダーのボタンと重ならない', async ({ browser }) => {
  const { page } = await setup(browser);
  await page.setViewportSize({ width: 390, height: 844 });

  const header = (await page.locator('.custom-header .header-actions').boundingBox())!;
  const panel = (await page.getByLabel('WIP ボード').boundingBox())!;
  expect(panel.y).toBeGreaterThanOrEqual(header.y + header.height);
});

test('1. 担当者を非表示にすると段が覆われてクリックできない。ほかの人の画面とファイルは変わらない', async ({ browser }) => {
  const { filePath, page } = await setup(browser);
  await expect.poll(() => diskVersions(filePath)).not.toBe('[]');
  const before = await diskVersions(filePath);

  await openDetails(page);
  await wipPanel(page).getByLabel('佐藤を表示').uncheck();
  await expect(laneMask(page, 'sato')).toBeVisible();
  await expect(wipPanel(page)).toContainText('2 件を隠しています（自分の画面だけ）');

  // 覆いは付箋の真上にあり、覆われた付箋はクリックで選べない
  const center = await taskCenter(page, 'wip-redmine-4');
  const box = (await laneMask(page, 'sato').boundingBox())!;
  expect(center.x).toBeGreaterThan(box.x);
  expect(center.x).toBeLessThan(box.x + box.width);
  expect(center.y).toBeGreaterThan(box.y);
  expect(center.y).toBeLessThan(box.y + box.height);
  await page.mouse.click(center.x, center.y);
  expect(await selectedIds(page)).not.toContain('wip-redmine-4');

  // スクロールしても覆いがついてくる
  await page.mouse.move(640, 400);
  await page.mouse.wheel(0, 150);
  await page.waitForTimeout(300);
  const moved = await taskCenter(page, 'wip-redmine-4');
  const movedBox = (await laneMask(page, 'sato').boundingBox())!;
  expect(moved.y).toBeGreaterThan(movedBox.y);
  expect(moved.y).toBeLessThan(movedBox.y + movedBox.height);

  // もう 1 人の画面には何も隠れていない。ファイルの中身も変わっていない
  const other = await openWipUser(browser, PORT_B, filePath);
  await expect.poll(async () => other.getByTestId('wip-lane-mask-sato').count()).toBe(0);
  await expect(other.getByLabel('WIP ボード')).toContainText('表示: すべて');
  await page.waitForTimeout(1500);
  expect(await diskVersions(filePath)).toBe(before);
});

test('2. 今日から N 日より先に始まるタスクを隠し、Done・下書きも隠せる。薄くするとクリックが通る', async ({ browser }) => {
  const { page } = await setup(browser);
  await openDetails(page);
  // 日付を選ぶ欄はなくした（日がたっても境目がずれないよう、今日からの日数で決める）
  await expect(wipPanel(page).locator('input[type=date]')).toHaveCount(0);
  await wipPanel(page).getByLabel('先に始まるタスクを隠す').check();
  await expect(taskMask(page, 2)).toBeVisible(); // 8 日後から
  await expect(taskMask(page, 1)).toHaveCount(0); // 今日から
  await wipPanel(page).getByLabel('先に始まるタスクを隠す').uncheck();
  await expect(taskMask(page, 2)).toHaveCount(0);

  await wipPanel(page).getByText('Done を隠す').click();
  await expect(wipPanel(page)).toContainText('表示: すべて'); // Done の付箋はまだない

  // 薄くする: 覆いの下の付箋をクリックで選べる
  await wipPanel(page).getByLabel('先に始まるタスクを隠す').check();
  await wipPanel(page).getByText('薄くする').click();
  await expect(taskMask(page, 2)).toHaveClass(/wip-view__mask--dim/);
  const center = await taskCenter(page, 'wip-redmine-2');
  await page.mouse.click(center.x, center.y);
  await expect.poll(() => selectedIds(page)).toContain('wip-redmine-2');
});

test('3. 期日を過ぎた・近いタスクと、WIP・ペンディングで止まっているタスクに印が出る', async ({ browser }) => {
  const { page } = await setup(browser);
  await openDetails(page);
  await wipPanel(page).getByText('期日を過ぎた・近いタスク').click();
  // 文字の真ん中には日数の入力欄があるので、チェックボックスそのものを押す
  await wipPanel(page).getByText('日以上いるタスク').locator('input[type=checkbox]').check();
  await expect(page.getByTestId('wip-mark-overdue-wip-redmine-1')).toContainText('を過ぎています');
  await expect(page.getByTestId('wip-mark-dueSoon-wip-redmine-2')).toContainText('期日');
  // 列に入った日を覚える前から WIP にあるので、Redmine の更新日時（9 日前）から数える
  await expect(page.getByTestId('wip-mark-stale-wip-redmine-3')).toContainText('WIP 9 日');
  await expect(page.getByTestId('wip-mark-stale-wip-redmine-5')).toHaveCount(0);
  // 印の種類ごとに札の色が違う（どの印か見分けられる）
  const labelColor = (testId: string) =>
    page.getByTestId(testId).locator('.wip-view__mark-label').evaluate((el) => getComputedStyle(el).backgroundColor);
  expect(await labelColor('wip-mark-overdue-wip-redmine-1')).toBe('rgb(224, 49, 49)');
  expect(await labelColor('wip-mark-dueSoon-wip-redmine-2')).toBe('rgb(245, 159, 0)');
  expect(await labelColor('wip-mark-stale-wip-redmine-3')).toBe('rgb(232, 89, 12)');

  // 「印と札をすべて表示」を外すと、印も札（WIP の日数など）も消え、戻すと元どおり
  await wipPanel(page).getByText('日以上いるタスク').locator('input[type=checkbox]').uncheck();
  await expect(page.getByTestId('wip-chips-wip-redmine-3')).toContainText('WIP 9 日');
  await wipPanel(page).getByLabel('印と札をすべて表示').uncheck();
  await expect(page.locator('.wip-view__mark')).toHaveCount(0);
  await expect(page.getByTestId('wip-chips-wip-redmine-3')).toHaveCount(0);
  await expect(wipPanel(page).getByText('期日を過ぎた・近いタスク').locator('input[type=checkbox]')).toBeDisabled();
  await wipPanel(page).getByLabel('印と札をすべて表示').check();
  await expect(page.getByTestId('wip-mark-overdue-wip-redmine-1')).toContainText('を過ぎています');
  await expect(page.getByTestId('wip-chips-wip-redmine-3')).toContainText('WIP 9 日');
  // 札だけを消すこともできる
  await wipPanel(page).getByText('札: WIP・ペンディングにいる日数').locator('input[type=checkbox]').uncheck();
  await expect(page.getByTestId('wip-chips-wip-redmine-3')).toHaveCount(0);
});

test('4. 朝会・自分の作業・すべて表示。自分の作業は API キーの持ち主の段だけになり、開き直しても覚えている', async ({ browser }) => {
  const { page } = await setup(browser);

  await wipPanel(page).getByRole('button', { name: '自分の作業' }).click();
  await expect(wipPanel(page)).toContainText('山田さんの作業の表示にしました');
  await expect(laneMask(page, 'sato')).toBeVisible(); // API キーの持ち主（山田）以外の段
  await expect(laneMask(page, 'yamada')).toHaveCount(0);
  await expect(taskMask(page, 2)).toBeVisible(); // 8 日後から（既定は 7 日先までに始まるものを出す）
  await expect(taskMask(page, 1)).toHaveCount(0); // 今日から
  // 何日先までに始まるものを出すかは変えられる（変えるとすぐ反映）
  await wipPanel(page).getByRole('button', { name: '絞り込み' }).click();
  await wipPanel(page).getByLabel('自分の作業で出す開始日の日数').fill('10');
  await expect(taskMask(page, 2)).toHaveCount(0);
  await wipPanel(page).getByLabel('自分の作業で出す開始日の日数').fill('7');
  await expect(taskMask(page, 2)).toBeVisible();
  await wipPanel(page).getByRole('button', { name: '閉じる' }).click();
  await expect(page.getByTestId('wip-mark-overdue-wip-redmine-1').locator('.wip-view__mark-frame')).toBeVisible();

  // 開き直しても、このブラウザでは覚えている
  await page.reload();
  await page.waitForFunction(() => Boolean((window as any).__EXCALIDRAW_API__));
  await expect(laneMask(page, 'sato')).toBeVisible();

  await wipPanel(page).getByRole('button', { name: '朝会' }).click();
  await expect(laneMask(page, 'sato')).toHaveCount(0);
  await expect(taskMask(page, 2)).toHaveCount(0);
  await expect(page.getByTestId('wip-mark-stale-wip-redmine-3').locator('.wip-view__mark-frame')).toBeVisible();

  await wipPanel(page).getByRole('button', { name: 'すべて表示' }).click();
  await expect(wipPanel(page)).toContainText('表示: すべて');
});

test('枠の中に列の名前が薄く出て、拡大・スクロールしても見えている。クリックは付箋に届き、ファイルは変わらない', async ({ browser }) => {
  const { filePath, page } = await setup(browser);
  await expect.poll(() => diskVersions(filePath)).not.toBe('[]');
  const before = await diskVersions(filePath);
  const columnName = (member: string, column: string) => page.getByTestId(`wip-column-name-${member}-${column}`);
  await expect(columnName('yamada', 'wip')).toHaveText('WIP');
  await expect(columnName('sato', 'todo')).toHaveText('ToDo');
  if (process.env.WIP_SHOTS) await page.screenshot({ path: `${process.env.WIP_SHOTS}/all.png` });

  // 佐藤の WIP の枠の途中まで拡大する（列の見出しは画面の外）
  await page.evaluate(() => {
    const api = (window as any).__EXCALIDRAW_API__;
    const cell = api.getSceneElements().find((el: any) => el.id === 'wip-cell-sato-wip');
    api.updateScene({ appState: { zoom: { value: 2 }, scrollX: -(cell.x - 150), scrollY: -(cell.y + 20) } });
  });
  await expect(columnName('yamada', 'wip')).toHaveCount(0);
  await expect(columnName('sato', 'wip')).toBeInViewport({ ratio: 1 });
  if (process.env.WIP_SHOTS) await page.screenshot({ path: `${process.env.WIP_SHOTS}/zoom.png` });

  // さらにスクロールしても、枠が見えているあいだは画面の中に残る
  await page.mouse.move(400, 500);
  await page.mouse.wheel(0, 400);
  await page.waitForTimeout(300);
  await expect(columnName('sato', 'wip')).toBeInViewport({ ratio: 1 });
  await page.mouse.wheel(0, -400);
  await page.waitForTimeout(300);

  // 字の上をクリックしても、下の付箋を選べる
  const center = await taskCenter(page, 'wip-redmine-5');
  await page.mouse.click(center.x, center.y);
  expect(await selectedIds(page)).toContain('wip-redmine-5');

  // 非表示にした人の段には出さない
  await openDetails(page);
  await wipPanel(page).getByLabel('佐藤を表示').uncheck();
  await expect(columnName('sato', 'wip')).toHaveCount(0);
  await page.keyboard.press('ControlOrMeta+s');
  await page.waitForTimeout(500);
  expect(await diskVersions(filePath)).toBe(before);
});
