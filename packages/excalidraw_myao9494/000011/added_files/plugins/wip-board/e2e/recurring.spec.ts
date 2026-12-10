/**
 * 定期タスクの枠（1月〜12月）の E2E
 *
 * - 「ボードを描く」で Done の右に 12 か月の箱ができる。前に描いたボードには「定期タスクの枠を足す」で足せる
 * - Done のタスクを 3月の箱へドラッグして同期すると、Done にはせず、担当を外し、開始日を来年の 3/1 に、期日を同じだけずらし、
 *   ステータスを ToDo（新規）に戻す。付箋は箱に置いたまま。開始日が来た箱のタスクには「今月の定期タスク」の印
 * - 箱は鍵をかけない（人が大きさを変えられる）。付箋がはみ出したら箱を大きくし、下の箱を下げる
 * 実際の Chrome・Excalidraw・FastAPI と偽の Redmine で、付箋は実際のマウスでドラッグする。
 */
import { expect, test, type Page } from '@playwright/test';

import { PORT_A, makeSharedDrawing } from '../../../e2e/helpers';
import { formatDue, localDateString } from '../dueDate';
import { nextRecurringStart, shiftDue } from '../recurring';
import { FakeRedmine } from './wipFakeRedmine';
import { deselect, dragTaskTo, drawBoard, makeEmptyDrawing, openWipUser, overlayOverflows, sync, taskCenter, taskOf, toViewport, writeWipConfig } from './wipHelpers';

const SATO = 6;
const NEW = 1;
const DONE = 5;

const fakes: FakeRedmine[] = [];
test.afterEach(async () => {
  await Promise.all(fakes.splice(0).map((fake) => fake.close()));
});

const monthBoxes = (page: Page) =>
  page.evaluate(() =>
    (window as any).__EXCALIDRAW_API__.getSceneElements().filter((el: any) => el.customData?.wip?.kind === 'month').length,
  );

/** 月の箱の位置と大きさ */
const monthBox = (page: Page, month: number): Promise<{ x: number; y: number; width: number; height: number; locked: boolean }> =>
  page.evaluate((m) => (window as any).__EXCALIDRAW_API__.getSceneElements().find((el: any) => el.id === `wip-month-${m}`), month);

/** 実際のマウスで付箋を月の箱へドラッグする（fy: 箱の上から何割の所に落とすか） */
const dragToMonth = async (page: Page, rectId: string, month: number, fy = 0.6) => {
  await deselect(page);
  const from = await taskCenter(page, rectId);
  const box = await page.evaluate(
    (m) => (window as any).__EXCALIDRAW_API__.getSceneElements().find((el: any) => el.id === `wip-month-${m}`),
    month,
  );
  const to = await toViewport(page, box.x + box.width / 2, box.y + box.height * fy);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 6 });
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
  await deselect(page);
};

test('Done のタスクを 3月の箱へ入れて同期すると、来年の 3/1 に始まる ToDo になる（Done にはしない）', async ({ browser }) => {
  const year = new Date().getFullYear();
  const start = `${year}-03-02`;
  const due = `${year}-03-20`;
  const fake = await new FakeRedmine([
    { id: 1, subject: '予算申請の見積取得', assigneeId: SATO, statusId: DONE, startDate: start, dueDate: due },
  ]).start();
  fakes.push(fake);
  const { folder } = makeSharedDrawing();
  const filePath = makeEmptyDrawing(folder);
  writeWipConfig(filePath, fake.url);
  const page = await openWipUser(browser, PORT_A, filePath);
  await drawBoard(page);
  expect(await monthBoxes(page)).toBe(12);
  // ボードにあるチケットとして取り込む（Done のチケットは取り込まないので、先に ToDo で取り込んでから Done にする）
  fake.change(1, { statusId: NEW });
  await sync(page);
  fake.change(1, { statusId: DONE });
  await sync(page);
  expect((await taskOf(page, 1)).column).toBe('done');

  await dragToMonth(page, 'wip-redmine-1', 3);
  const today = localDateString();
  const nextStart = nextRecurringStart({ month: 3, start, fromMonthBox: false, today });
  const nextDue = shiftDue({ due, start, nextStart })!;
  const summary = await sync(page);
  // 箱に入れたら担当を外す（担当者なし）
  expect(summary).toContain(
    `#1 予算申請の見積取得：状態 Done → 定期 3月（新規）、担当 佐藤 → 担当者なし、開始日 → ${formatDue(nextStart, today)}、期日 → ${formatDue(nextDue, today)}`,
  );
  expect(fake.writes.at(-1)).toEqual({ id: 1, issue: { status_id: NEW, assigned_to_id: '', start_date: nextStart, due_date: nextDue } });
  expect(fake.issues.get(1)).toMatchObject({ statusId: NEW, assigneeId: null, startDate: nextStart, dueDate: nextDue });

  // 付箋は箱に置いたまま（Done の片付けにも、ToDo への取り込みにもならない）。期日の行は新しい期日
  const task = await taskOf(page, 1);
  expect(task.column).toBeUndefined();
  expect(task.originalText).toContain(`期日: ${formatDue(nextDue, today)}`);
  // もう一度同期しても何もしない
  const writes = fake.writes.length;
  await sync(page);
  expect(fake.writes).toHaveLength(writes);
  await expect(page.getByLabel('同期の状態')).toContainText('Redmine に未反映なし');
});

test('その月が来た箱のタスクに「今月の定期タスク」の印（入れたばかりには付けない）。箱から出すと消える。前に描いたボードには「定期タスクの枠を足す」で足せる', async ({ browser }) => {
  const thisMonth = localDateString().slice(0, 8) + '01';
  const fake = await new FakeRedmine([{ id: 1, subject: '固定資産税の支払い', assigneeId: SATO, statusId: NEW, startDate: thisMonth }]).start();
  fakes.push(fake);
  const { folder } = makeSharedDrawing();
  const filePath = makeEmptyDrawing(folder);
  writeWipConfig(filePath, fake.url);
  const page = await openWipUser(browser, PORT_A, filePath);
  await drawBoard(page);

  // 定期タスクの枠のない、前に描いたボード
  await page.evaluate(() => {
    const api = (window as any).__EXCALIDRAW_API__;
    api.updateScene({
      elements: api.getSceneElements().map((el: any) =>
        ['month', 'monthLabel'].includes(el.customData?.wip?.kind) ? { ...el, isDeleted: true } : el,
      ),
    });
  });
  const add = page.getByRole('button', { name: '定期タスクの枠を足す' });
  await expect(add).toBeVisible();
  await add.click();
  await expect.poll(() => monthBoxes(page)).toBe(12);
  await expect(add).toBeHidden();

  await sync(page);
  const mark = page.getByTestId('wip-mark-thisMonth-wip-redmine-1');
  await dragToMonth(page, 'wip-redmine-1', new Date().getMonth() + 1);
  // 入れたばかり（まだ同期していない。開始日は今月のまま）では印を付けない
  await page.waitForTimeout(500);
  await expect(mark).toHaveCount(0);
  await sync(page); // 開始日は来年のその月の 1 日になる
  await expect(mark).toHaveCount(0);

  // 1 年たって、その月が来た（Redmine の開始日が今月の 1 日）
  fake.change(1, { startDate: thisMonth });
  await sync(page);
  await expect(mark).toContainText('今月の定期タスク');
  // 印が消えたときに Chrome が描き直さない作り（箱を作らないまとめ役など）になっていない
  expect(await overlayOverflows(page)).toEqual([]);

  // 自分の段へ動かして始めると、印は消える
  await dragTaskTo(page, 'wip-redmine-1', 'sato', 'todo');
  await expect(mark).toHaveCount(0);
});

test('月の箱は鍵をかけない（人が大きさを変えられる）。付箋が下へはみ出したら、その箱を大きくして下の段の箱を下げる', async ({ browser }) => {
  const fake = await new FakeRedmine([{ id: 1, subject: '確定申告', assigneeId: SATO, statusId: NEW }]).start();
  fakes.push(fake);
  const { folder } = makeSharedDrawing();
  const filePath = makeEmptyDrawing(folder);
  writeWipConfig(filePath, fake.url);
  const page = await openWipUser(browser, PORT_A, filePath);
  await drawBoard(page);
  await sync(page);
  const feb = await monthBox(page, 2);
  const may = await monthBox(page, 5);
  expect(feb.locked).toBe(false);

  // 2 月の箱の下の端に落とす（付箋の下半分が箱からはみ出す）
  await dragToMonth(page, 'wip-redmine-1', 2, 0.97);
  await expect.poll(async () => (await monthBox(page, 2)).height).toBeGreaterThan(feb.height);
  const grown = await monthBox(page, 2);
  const task = await taskOf(page, 1);
  expect(task.y + task.height).toBeLessThanOrEqual(grown.y + grown.height);
  expect((await monthBox(page, 5)).y).toBe(may.y + (grown.height - feb.height));
  expect((await monthBox(page, 1)).height).toBe(feb.height);
});
