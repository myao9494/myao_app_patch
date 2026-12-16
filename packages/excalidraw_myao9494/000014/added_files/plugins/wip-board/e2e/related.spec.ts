/**
 * 切り取り → 貼り付けで Redmine とのつながりを保つことと、関連タスクの強調の E2E
 * （実際の Chrome・Excalidraw・FastAPI・偽の Redmine）
 *
 * - Redmine とつながったタスクを Ctrl+X → Ctrl+V しても、チケット番号・要素 ID（wip-redmine-<ID>）・リンクが残り、
 *   次の同期で新しいチケットとして登録しない。Ctrl+C → Ctrl+V のコピーは今までどおり未登録になる
 * - 右クリック「関連タスクを強調」で、このタスク・兄弟・子を色の枠で囲み、ほかのタスクを薄くし、
 *   ボードに無い親を画面上部の帯に出す。フィルターの「関連タスク #」でも同じ。× で解除
 */
import { expect, test, type Page } from '@playwright/test';

import { PORT_A, makeSharedDrawing } from '../../../e2e/helpers';
import { FakeRedmine } from './wipFakeRedmine';
import { deselect, drawBoard, makeEmptyDrawing, openWipUser, pointInCell, sync, taskCenter, taskOf, tasksOf, writeWipConfig } from './wipHelpers';

const fakes: FakeRedmine[] = [];
test.afterEach(async () => {
  await Promise.all(fakes.splice(0).map((fake) => fake.close()));
});

const YAMADA = 5;
const SATO = 6;
const RELATED_ITEM = '[data-testid="wip-related-task"]';

const setup = async (browser: Parameters<typeof openWipUser>[0]) => {
  const fake = await new FakeRedmine([
    // 親（未完了の子があるのでボードには載らない）
    { id: 10, subject: '新しい画面', assigneeId: null, statusId: 1 },
    { id: 11, subject: '設計', assigneeId: SATO, statusId: 1, parentId: 10 },
    { id: 12, subject: '画面を作る', assigneeId: YAMADA, statusId: 1, parentId: 10 },
    { id: 13, subject: '試験', assigneeId: SATO, statusId: 1, parentId: 10 },
    // 12 の子（完了しているのでボードには無い。12 は載る）
    { id: 21, subject: 'ボタンの部品', assigneeId: YAMADA, statusId: 5, parentId: 12 },
    // 関係のないタスク
    { id: 30, subject: '別の仕事', assigneeId: SATO, statusId: 1 },
  ]).start();
  fakes.push(fake);
  const { folder } = makeSharedDrawing();
  const filePath = makeEmptyDrawing(folder);
  writeWipConfig(filePath, fake.url);
  const page = await openWipUser(browser, PORT_A, filePath);
  await page.context().grantPermissions(['clipboard-read', 'clipboard-write']);
  await drawBoard(page);
  await sync(page);
  await expect.poll(async () => (await tasksOf(page)).map((t) => t.redmineId).sort()).toEqual([11, 12, 13, 30]);
  return { fake, page };
};

const selectTask = async (page: Page, rectId: string) => {
  await deselect(page);
  const center = await taskCenter(page, rectId);
  await page.mouse.click(center.x, center.y);
};

test('1. Ctrl+X → Ctrl+V で動かしたタスクは、Redmine とつながったまま（次の同期で新しく登録しない）', async ({ browser }) => {
  const { fake, page } = await setup(browser);
  const before = await taskOf(page, 30);
  expect(before.id).toBe('wip-redmine-30');

  await selectTask(page, before.id);
  await page.keyboard.press('ControlOrMeta+x');
  await expect.poll(async () => (await tasksOf(page)).some((t) => t.redmineId === 30)).toBe(false);
  const target = await pointInCell(page, 'sato', 'wip', 0.5, 0.3);
  await page.mouse.move(target.x, target.y);
  await page.keyboard.press('ControlOrMeta+v');

  // 貼った付箋は元の要素 ID に付け直り、番号・リンク・実線の枠が残る
  await expect.poll(async () => (await taskOf(page, 30))?.id).toBe('wip-redmine-30');
  const moved = await taskOf(page, 30);
  expect(moved).toMatchObject({ member: 'sato', column: 'wip', strokeStyle: 'solid', link: before.link });
  expect(moved.originalText).toBe(before.originalText);
  // 付け直した付箋は選んだまま
  expect(await page.evaluate(() => (window as any).__EXCALIDRAW_API__.getAppState().selectedElementIds)).toHaveProperty('wip-redmine-30', true);
  // 少し待っても、整えが番号を外さない
  await page.waitForTimeout(800);
  expect((await taskOf(page, 30))?.id).toBe('wip-redmine-30');

  // 同期すると、新しいチケットは作らず、列の移動（進行中）だけを書き戻す
  const summary = await sync(page);
  expect(summary).toMatch(/Redmine に登録する\s*0 件/);
  expect(fake.created).toHaveLength(0);
  expect(fake.issues.get(30)!.statusId).toBe(2);
  expect((await tasksOf(page)).filter((t) => t.redmineId === null)).toHaveLength(0);
});

test('2. Ctrl+C → Ctrl+V のコピーは今までどおり未登録になり、元のタスクはそのまま', async ({ browser }) => {
  const { page } = await setup(browser);
  const original = await taskOf(page, 30);
  await selectTask(page, original.id);
  await page.keyboard.press('ControlOrMeta+c');
  const target = await pointInCell(page, 'sato', 'wip', 0.5, 0.3);
  await page.mouse.move(target.x, target.y);
  await page.keyboard.press('ControlOrMeta+v');

  await expect.poll(async () => (await tasksOf(page)).filter((t) => t.redmineId === null).length).toBe(1);
  expect((await taskOf(page, 30)).id).toBe('wip-redmine-30');
  expect((await taskOf(page, 30)).column).toBe('todo');
});

test('3. 右クリック「関連タスクを強調」: このタスク・兄弟を色の枠で囲み、ほかを薄くし、ボードに無い親を帯に出す', async ({ browser }) => {
  const { page } = await setup(browser);
  const task11 = await taskOf(page, 11);
  await deselect(page);
  const center = await taskCenter(page, task11.id);
  await page.mouse.click(center.x, center.y, { button: 'right' });
  const item = page.locator(RELATED_ITEM);
  await expect(item).toHaveText('関連タスクを強調');
  await item.click();
  await expect(page.locator('.context-menu')).toHaveCount(0);

  await expect(page.getByTestId('wip-related-self-wip-redmine-11').locator('.wip-view__related-frame')).toBeVisible();
  await expect(page.getByTestId('wip-related-sibling-wip-redmine-12').locator('.wip-view__related-frame')).toBeVisible();
  await expect(page.getByTestId('wip-related-sibling-wip-redmine-13').locator('.wip-view__related-frame')).toBeVisible();
  await expect(page.getByTestId('wip-related-dim-wip-redmine-30')).toBeAttached();
  await expect(page.locator('[data-testid^="wip-related-dim-wip-redmine-1"]')).toHaveCount(0);
  // このタスクと兄弟は枠の色が違う
  const colorOf = (testId: string) =>
    page.getByTestId(testId).locator('.wip-view__related-frame').evaluate((el) => getComputedStyle(el).borderTopColor);
  expect(await colorOf('wip-related-self-wip-redmine-11')).not.toBe(await colorOf('wip-related-sibling-wip-redmine-12'));

  const banner = page.getByTestId('wip-related-banner');
  await expect(banner).toContainText('親 #10 新しい画面');
  await expect(banner).toContainText('親はボードにありません');
  await expect(banner).toContainText('同じ親 3 件（ボード上 3 件）');
  await expect(banner.getByRole('link')).toHaveAttribute('href', /\/issues\/10$/);
  // フィルターの欄にも番号が入る
  await expect(page.locator('#wip-related-input')).toHaveValue('11');

  // 薄くしても、下の付箋はクリックできる（ドラッグで動かせる）
  await selectTask(page, 'wip-redmine-30');
  expect(await page.evaluate(() => (window as any).__EXCALIDRAW_API__.getAppState().selectedElementIds)).toHaveProperty('wip-redmine-30', true);

  // × で解除
  await banner.getByRole('button', { name: '関連タスクの強調を解除' }).click();
  await expect(banner).toHaveCount(0);
  await expect(page.locator('[data-testid^="wip-related-"]')).toHaveCount(0);
  await expect(page.locator('#wip-related-input')).toHaveValue('');
});

test('4. フィルターの「関連タスク #」に番号を入れても強調できる。自分の子は別の色', async ({ browser }) => {
  const { page } = await setup(browser);
  await page.locator('#wip-related-input').fill('12');
  await page.locator('#wip-related-input').press('Enter');

  await expect(page.getByTestId('wip-related-self-wip-redmine-12').locator('.wip-view__related-frame')).toBeVisible();
  await expect(page.getByTestId('wip-related-sibling-wip-redmine-11').locator('.wip-view__related-frame')).toBeVisible();
  const banner = page.getByTestId('wip-related-banner');
  await expect(banner).toContainText('子 1 件（ボード上 0 件）');

  // 解除ボタン
  await page.locator('.wip-panel__related').getByRole('button', { name: '解除' }).click();
  await expect(banner).toHaveCount(0);
});
