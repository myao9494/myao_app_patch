/**
 * 枠の自動拡大の E2E（実際の Chrome・Excalidraw・FastAPI・偽の Redmine）
 *
 * 付箋が枠からはみ出したら、操作が終わってから枠を大きくする。下は段を伸ばし（付箋 12 枚分まで）、
 * それを超えるタスクは列を広げて右の新しい列へ移す。右にはみ出したら列を全員分広げる。大きくした枠は保存される。
 */
import { expect, test, type Page } from '@playwright/test';

import { PORT_A, loadFromDisk, makeSharedDrawing } from '../../../e2e/helpers';
import { FakeRedmine, type FakeIssue } from './wipFakeRedmine';
import { deselect, drawBoard, makeEmptyDrawing, openWipUser, pointInCell, sync, taskCenter, tasksOf, writeWipConfig } from './wipHelpers';

const fakes: FakeRedmine[] = [];
test.afterEach(async () => {
  await Promise.all(fakes.splice(0).map((fake) => fake.close()));
});

/** 付箋 12 枚分の段の高さ（importPlan.ts の AUTO_LANE_HEIGHT） */
const AUTO_LANE_HEIGHT = 2 * 20 - 16 + 12 * (90 + 16);

const setup = async (browser: Parameters<typeof openWipUser>[0], issues: FakeIssue[] = []) => {
  const fake = await new FakeRedmine(issues).start();
  fakes.push(fake);
  const { folder } = makeSharedDrawing();
  const filePath = makeEmptyDrawing(folder);
  writeWipConfig(filePath, fake.url);
  const page = await openWipUser(browser, PORT_A, filePath);
  await drawBoard(page);
  if (issues.length) await sync(page);
  return { filePath, page };
};

const cellOf = (page: Page, member: string, column: string) =>
  page.evaluate(
    ([m, c]) => {
      const el = (window as any).__EXCALIDRAW_API__
        .getSceneElements()
        .find((e: any) => e.customData?.wip?.kind === 'cell' && e.customData.wip.member === m && e.customData.wip.column === c);
      return { x: el.x, y: el.y, width: el.width, height: el.height };
    },
    [member, column] as const,
  );

/** マウスの位置に Shift + N でタスクを作り、作った付箋を返す */
const shiftNAt = async (page: Page, point: { x: number; y: number }) => {
  await deselect(page);
  const before = new Set((await tasksOf(page)).map((t) => t.id));
  await page.mouse.move(point.x, point.y);
  await page.keyboard.press('Shift+N');
  await expect.poll(async () => (await tasksOf(page)).filter((t) => !before.has(t.id)).length).toBe(1);
  return (await tasksOf(page)).find((t) => !before.has(t.id))!;
};
const taskById = async (page: Page, id: string) => (await tasksOf(page)).find((t) => t.id === id)!;

test('1. 枠の下にはみ出す所に Shift + N で作ると、その人の段が伸びて下の人の段が下がる。保存される', async ({ browser }) => {
  const { filePath, page } = await setup(browser);
  const todo = await cellOf(page, 'yamada', 'todo');
  const satoBefore = await cellOf(page, 'sato', 'todo');

  const task = await shiftNAt(page, await pointInCell(page, 'yamada', 'todo', 0.5, 0.97));
  expect(task.y + task.height).toBeGreaterThan(todo.y + todo.height); // 作った時点でははみ出している

  await expect.poll(async () => (await cellOf(page, 'yamada', 'todo')).height).toBe(task.y + task.height + 20 - todo.y);
  const grown = await cellOf(page, 'yamada', 'todo');
  expect((await cellOf(page, 'yamada', 'done')).height).toBe(grown.height);
  expect((await cellOf(page, 'sato', 'todo')).y).toBe(satoBefore.y + grown.height - todo.height);
  const after = await taskById(page, task.id);
  expect(`${after.member}:${after.column}`).toBe('yamada:todo');
  expect([after.x, after.y]).toEqual([task.x, task.y]); // 付箋は動かさない

  await page.keyboard.press('ControlOrMeta+s');
  await expect
    .poll(async () => ((await loadFromDisk(filePath)).elements.find((e) => e.id === 'wip-cell-yamada-todo') as { height?: number } | undefined)?.height)
    .toBe(grown.height);
});

test('2. 付箋を枠の右端へドラッグすると、その列が全員分広がる', async ({ browser }) => {
  const { page } = await setup(browser);
  const task = await shiftNAt(page, await pointInCell(page, 'sato', 'wip', 0.5, 0.3));
  const wip = await cellOf(page, 'sato', 'wip');
  const pending = await cellOf(page, 'sato', 'pending');

  await deselect(page);
  const from = await taskCenter(page, task.id);
  const to = await pointInCell(page, 'sato', 'wip', 0.95, 0.3);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move(to.x, to.y, { steps: 8 });
  await page.mouse.up();

  await expect.poll(async () => (await cellOf(page, 'sato', 'wip')).width).toBeGreaterThan(wip.width);
  const moved = await taskById(page, task.id);
  const widened = await cellOf(page, 'sato', 'wip');
  expect(widened.width).toBe(moved.x + moved.width + 20 - wip.x);
  expect((await cellOf(page, 'yamada', 'wip')).width).toBe(widened.width);
  expect((await cellOf(page, 'sato', 'pending')).x).toBe(pending.x + widened.width - wip.width);
  expect(`${moved.member}:${moved.column}`).toBe('sato:wip');
});

test('3. 付箋 12 枚分の高さを超える所に作ったタスクは、段を伸ばさず、列を広げて右の新しい列のいちばん上へ移す', async ({ browser }) => {
  const issues = Array.from({ length: 12 }, (_, i) => ({ id: 100 + i, subject: `仕事 ${i + 1}`, assigneeId: 5, statusId: 1 }));
  const { page } = await setup(browser, issues);
  const todo = await cellOf(page, 'yamada', 'todo');
  expect(todo.height).toBe(AUTO_LANE_HEIGHT);

  const task = await shiftNAt(page, await pointInCell(page, 'yamada', 'todo', 0.5, 0.99));
  await expect.poll(async () => (await taskById(page, task.id)).y).toBe(todo.y + 20);
  const moved = await taskById(page, task.id);
  expect(moved.x).toBe(todo.x + 20 + 300 + 20);
  expect(`${moved.member}:${moved.column}`).toBe('yamada:todo');
  const after = await cellOf(page, 'yamada', 'todo');
  expect(after.height).toBe(AUTO_LANE_HEIGHT);
  expect(after.x + after.width).toBeGreaterThanOrEqual(moved.x + moved.width + 20);
});
