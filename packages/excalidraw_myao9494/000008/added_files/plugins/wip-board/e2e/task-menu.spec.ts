/**
 * 右クリックメニューの「タスクに切り替え」の E2E（実際の Chrome・Excalidraw・FastAPI・偽の Redmine）
 *
 * ふつうの付箋（N のメモ）を右クリックすると、Excalidraw 標準のメニューのいちばん上に「タスクに切り替え」が出る。
 * 押すと文字を残したまま未登録のタスクになり、ToDo 以降にあれば次の同期で Redmine に新しいチケットとして登録される。
 */
import { expect, test, type Page } from '@playwright/test';

import { PORT_A, makeSharedDrawing } from '../../../e2e/helpers';
import { FakeRedmine } from './wipFakeRedmine';
import { COLOR, deselect, drawBoard, makeEmptyDrawing, openWipUser, pointInCell, sync, taskCenter, tasksOf, toViewport, undoUntil, writeWipConfig } from './wipHelpers';

const fakes: FakeRedmine[] = [];
test.afterEach(async () => {
  await Promise.all(fakes.splice(0).map((fake) => fake.close()));
});

const YAMADA = 5;
const MENU_ITEM = '[data-testid="wip-convert-to-task"]';

const setup = async (browser: Parameters<typeof openWipUser>[0]) => {
  const fake = await new FakeRedmine([]).start();
  fakes.push(fake);
  const { folder } = makeSharedDrawing();
  const filePath = makeEmptyDrawing(folder);
  writeWipConfig(filePath, fake.url);
  const page = await openWipUser(browser, PORT_A, filePath);
  await drawBoard(page);
  return { fake, page };
};

/** メモの付箋（タスクではない、文字の入った四角） */
const memosOf = (page: Page) =>
  page.evaluate(() => {
    const elements = (window as any).__EXCALIDRAW_API__.getSceneElements() as any[];
    return elements
      .filter((el) => el.type === 'rectangle' && !el.customData?.wip && el.boundElements?.some((b: any) => b.type === 'text'))
      .map((el) => ({ id: el.id, x: el.x, y: el.y, width: el.width, height: el.height, text: elements.find((t) => t.containerId === el.id)?.originalText }));
  });

/** マウスの位置に N でふつうの付箋を作り、文字を書く。作った四角の ID を返す */
const memoAt = async (page: Page, member: string, column: string, text: string, fy = 0.3) => {
  await deselect(page);
  const before = new Set((await memosOf(page)).map((m) => m.id));
  const point = await pointInCell(page, member, column, 0.5, fy);
  await page.mouse.move(point.x, point.y);
  await page.keyboard.press('n');
  await expect.poll(async () => (await memosOf(page)).filter((m) => !before.has(m.id)).length).toBe(1);
  const memo = (await memosOf(page)).find((m) => !before.has(m.id))!;
  await deselect(page);
  const center = await memoCenter(page, memo.id);
  await page.mouse.dblclick(center.x, center.y);
  const editor = page.locator('textarea.excalidraw-wysiwyg');
  await expect(editor).toBeVisible();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type(text);
  await page.keyboard.press('Escape');
  await expect(editor).toBeHidden();
  await deselect(page);
  return memo.id;
};
const memoCenter = async (page: Page, id: string) => {
  const memo = (await memosOf(page)).find((m) => m.id === id)!;
  return toViewport(page, memo.x + memo.width / 2, memo.y + memo.height / 2);
};

test('1. ふつうの付箋を右クリック →「タスクに切り替え」で未登録のタスクになり、次の同期で Redmine に登録される', async ({ browser }) => {
  const { fake, page } = await setup(browser);
  const memoId = await memoAt(page, 'yamada', 'todo', '見積もりを出す');

  const center = await memoCenter(page, memoId);
  await page.mouse.click(center.x, center.y, { button: 'right' });
  const item = page.locator(MENU_ITEM);
  await expect(item).toHaveText(/タスクに切り替え/);
  // 標準のメニューのいちばん上に出て、標準の項目も残っている
  await expect(page.locator('.context-menu > li').first()).toHaveAttribute('data-testid', 'wip-convert-to-task');
  await expect(page.locator('.context-menu [data-testid="cut"]')).toBeVisible();
  await item.click();
  await expect(page.locator('.context-menu')).toHaveCount(0); // メニューは閉じる

  await expect.poll(async () => (await tasksOf(page)).length).toBe(1);
  const [task] = await tasksOf(page);
  expect(task).toMatchObject({
    id: memoId,
    redmineId: null,
    member: 'yamada',
    column: 'todo',
    backgroundColor: COLOR.yamada,
    strokeStyle: 'dashed',
    originalText: '未登録\n見積もりを出す',
  });
  expect(await memosOf(page)).toHaveLength(0);

  const summary = await sync(page);
  expect(summary).toMatch(/Redmine に登録する\s*1 件/);
  expect(fake.created).toHaveLength(1);
  expect(fake.created[0]).toMatchObject({ project_id: 'team', subject: '見積もりを出す', assigned_to_id: YAMADA });
  await expect.poll(async () => (await tasksOf(page)).map((t) => t.originalText)).toEqual(['#1001 ・ チーム\n見積もりを出す']);
});

test('2. タスク・何もない所を右クリックしたときは出さない', async ({ browser }) => {
  const { page } = await setup(browser);
  const point = await pointInCell(page, 'sato', 'todo');
  await deselect(page);
  await page.mouse.move(point.x, point.y);
  await page.keyboard.press('Shift+N');
  await expect.poll(async () => (await tasksOf(page)).length).toBe(1);
  const [task] = await tasksOf(page);
  await deselect(page);

  const center = await taskCenter(page, task.id);
  await page.mouse.click(center.x, center.y, { button: 'right' });
  await expect(page.locator('.context-menu')).toBeVisible();
  await expect(page.locator(MENU_ITEM)).toHaveCount(0);
  await page.keyboard.press('Escape');
  await expect(page.locator('.context-menu')).toHaveCount(0);

  const empty = await pointInCell(page, 'sato', 'done', 0.5, 0.8);
  await page.mouse.click(empty.x, empty.y, { button: 'right' });
  await expect(page.locator('.context-menu')).toBeVisible();
  await expect(page.locator(MENU_ITEM)).toHaveCount(0);
});

test('3. 何枚か選んでいれば、まとめて切り替える。元に戻すで 1 回分戻る', async ({ browser }) => {
  const { page } = await setup(browser);
  const a = await memoAt(page, 'yamada', 'todo', '資料 A', 0.25);
  const b = await memoAt(page, 'yamada', 'wip', '資料 B', 0.25);

  const centerA = await memoCenter(page, a);
  const centerB = await memoCenter(page, b);
  await page.mouse.click(centerA.x, centerA.y);
  await page.keyboard.down('Shift');
  await page.mouse.click(centerB.x, centerB.y);
  await page.keyboard.up('Shift');
  await page.mouse.click(centerB.x, centerB.y, { button: 'right' });
  await expect(page.locator(MENU_ITEM)).toHaveText(/タスクに切り替え（2 枚）/);
  await page.locator(MENU_ITEM).click();
  await expect.poll(async () => (await tasksOf(page)).map((t) => t.originalText).sort()).toEqual(['未登録\n資料 A', '未登録\n資料 B']);

  // 選択を外した操作も元に戻すの 1 回分になるので、その分を足して 2 回までに戻ること（切り替えは 1 回分）
  await deselect(page);
  const presses = await undoUntil(page, async () => (await tasksOf(page)).length === 0, 2);
  expect(presses).toBeLessThanOrEqual(2);
  expect((await memosOf(page)).map((m) => m.text).sort()).toEqual(['資料 A', '資料 B']);
});
