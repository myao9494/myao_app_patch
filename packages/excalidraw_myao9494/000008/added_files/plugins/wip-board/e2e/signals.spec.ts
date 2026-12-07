/**
 * 仕事の流れの印の E2E: 列に入ってからの日数・優先度の札、始める時期の塗り（開始日が先なら斜線）、パネルの「今週 Done」
 *
 * 列に入った日時・Done の日時・塗りは付箋（図面）に入るので、もう 1 人の画面でも同じになることも確かめる。
 * 実際の Chrome・Excalidraw・FastAPI と偽の Redmine で、付箋は実際のマウスでドラッグする。
 */
import { expect, test, type Page } from '@playwright/test';

import { PORT_A, PORT_B, SAVE_DELAY_MS, makeSharedDrawing } from '../../../e2e/helpers';
import { FakeRedmine, type FakeIssue } from './wipFakeRedmine';
import { dragTaskTo, drawBoard, makeEmptyDrawing, openWipUser, overlayOverflows, sync, taskOf, writeWipConfig } from './wipHelpers';

const SATO = 6;
const NEW = 1;
const IN_PROGRESS = 2;
const URGENT = 4;
const DAY_MS = 86_400_000;
/** このブラウザ（= この PC）の今日から days 日後（YYYY-MM-DD） */
const day = (days: number) => {
  const d = new Date(Date.now() + days * DAY_MS);
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
};

const fakes: FakeRedmine[] = [];
test.afterEach(async () => {
  await Promise.all(fakes.splice(0).map((fake) => fake.close()));
});

const ISSUES: FakeIssue[] = [
  // 4 日前から進行中（列に入った日を覚える前からあるので、Redmine の更新日時から数える）。優先度は「急いで」
  { id: 1, subject: '止まりかけの仕事', assigneeId: SATO, statusId: IN_PROGRESS, priorityId: URGENT, updatedOn: new Date(Date.now() - 4 * DAY_MS).toISOString() },
  // 開始日が 7 日より先 → 斜線。7 日以内・開始日なし → ベタ塗り
  { id: 2, subject: 'まだ先の仕事', assigneeId: SATO, statusId: NEW, startDate: day(30) },
  { id: 3, subject: 'もうすぐの仕事', assigneeId: SATO, statusId: NEW, startDate: day(7) },
  { id: 4, subject: '開始日のない仕事', assigneeId: SATO, statusId: NEW },
];

const doneOf = (page: Page, name: string) =>
  page.getByLabel('WIP ボード').locator('li', { hasText: name }).locator('.wip-panel__done').innerText();

test('日数と優先度の札、開始日が先のタスクの斜線、今週 Done の数。もう 1 人の画面でも同じ', async ({ browser }) => {
  const fake = await new FakeRedmine(ISSUES.map((issue) => ({ ...issue }))).start();
  fakes.push(fake);
  const { folder } = makeSharedDrawing();
  const filePath = makeEmptyDrawing(folder);
  writeWipConfig(filePath, fake.url);
  const a = await openWipUser(browser, PORT_A, filePath);
  await drawBoard(a);
  await sync(a);

  // 札: WIP に 4 日・優先度「急いで」
  const chips = a.getByTestId('wip-chips-wip-redmine-1');
  await expect(chips).toContainText('WIP 4 日');
  await expect(chips).toContainText('急いで');
  // 始める時期の塗り: 開始日が 7 日より先なら斜線（いつも。絞り込みではない）
  await expect.poll(async () => (await taskOf(a, 2)).fillStyle).toBe('hachure');
  expect((await taskOf(a, 3)).fillStyle).toBe('solid');
  expect((await taskOf(a, 4)).fillStyle).toBe('solid');
  // 「次にやる」の印はもう出さない
  await expect(a.locator('[data-testid^="wip-mark-next-"]')).toHaveCount(0);
  // 印の札・付箋の札は、自分の箱の外に描かない（外に描いた部分は付箋を動かしたときに残骸として残ることがあった）
  expect(await overlayOverflows(a)).toEqual([]);

  // 開始日が先でも WIP に動かせば始めた仕事なのでベタ塗り。動かした付箋は入った日なので日数の札は出ない
  await dragTaskTo(a, 'wip-redmine-2', 'sato', 'wip');
  await expect.poll(async () => (await taskOf(a, 2)).fillStyle).toBe('solid');
  await expect(a.getByTestId('wip-chips-wip-redmine-2')).toHaveCount(0);
  // ToDo に戻すとまた斜線
  await dragTaskTo(a, 'wip-redmine-2', 'sato', 'todo');
  await expect.poll(async () => (await taskOf(a, 2)).fillStyle).toBe('hachure');

  // Done に動かすと「今週 Done 1」
  expect(await doneOf(a, '佐藤')).toBe('今週 Done 0');
  await dragTaskTo(a, 'wip-redmine-1', 'sato', 'done');
  await expect.poll(() => doneOf(a, '佐藤')).toBe('今週 Done 1');
  await expect(a.getByTestId('wip-chips-wip-redmine-1')).toHaveText('急いで'); // Done では日数を出さない
  await a.keyboard.press('ControlOrMeta+s');

  // もう 1 人の画面でも同じ（Done の日時・列に入った日時・塗りは図面に入って伝わる）
  const b = await openWipUser(browser, PORT_B, filePath);
  await expect.poll(() => doneOf(b, '佐藤'), { timeout: SAVE_DELAY_MS * 3 }).toBe('今週 Done 1');
  expect((await taskOf(b, 2)).fillStyle).toBe('hachure');
  expect((await taskOf(b, 3)).fillStyle).toBe('solid');
});

test('何日前から始める仕事にするか（ベタ塗りにするか）は設定で変えられ、3 人共通', async ({ browser }) => {
  const fake = await new FakeRedmine(ISSUES.map((issue) => ({ ...issue }))).start();
  fakes.push(fake);
  const { folder } = makeSharedDrawing();
  const filePath = makeEmptyDrawing(folder);
  writeWipConfig(filePath, fake.url);
  const page = await openWipUser(browser, PORT_A, filePath);
  await drawBoard(page);
  await sync(page);
  await expect.poll(async () => (await taskOf(page, 3)).fillStyle).toBe('solid');

  await page.getByLabel('WIP ボード').getByRole('button', { name: '設定', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'WIP ボードの設定' });
  await dialog.getByLabel('始める仕事にする開始日の日数').fill('3');
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect(dialog).toBeHidden();
  // 7 日先に始まるタスクも、3 日前までは斜線
  await expect.poll(async () => (await taskOf(page, 3)).fillStyle).toBe('hachure');
  expect((await taskOf(page, 2)).fillStyle).toBe('hachure');
});

test('印は右クリックメニューの下に描く（メニューの上に札や枠が重ならない）', async ({ browser }) => {
  const fake = await new FakeRedmine([{ id: 2, subject: '期日を過ぎた仕事', assigneeId: SATO, statusId: NEW, dueDate: day(-3) }]).start();
  fakes.push(fake);
  const { folder } = makeSharedDrawing();
  const filePath = makeEmptyDrawing(folder);
  writeWipConfig(filePath, fake.url);
  const page = await openWipUser(browser, PORT_A, filePath);
  await drawBoard(page);
  await sync(page);
  await page.getByLabel('WIP ボード').getByRole('button', { name: '朝会' }).click();
  const label = page.getByTestId('wip-mark-overdue-wip-redmine-2').locator('.wip-view__mark-label');
  const box = (await label.boundingBox())!;
  // 札の左上から右クリック → メニューが札の上に開く
  await page.mouse.click(box.x - 10, box.y - 10, { button: 'right' });
  await expect(page.locator('.context-menu')).toBeVisible();
  // 印はふだんクリックを通すので、確かめる間だけ当たるようにして、札の真ん中でいちばん上にあるものを調べる
  const topmost = await page.evaluate(({ x, y }) => {
    document.querySelector<HTMLElement>('.wip-view')!.style.pointerEvents = 'auto';
    document.querySelectorAll<HTMLElement>('.wip-view *').forEach((el) => (el.style.pointerEvents = 'auto'));
    const hit = document.elementFromPoint(x, y);
    return hit?.closest('.context-menu') ? 'menu' : hit?.className;
  }, { x: box.x + box.width / 2, y: box.y + box.height / 2 });
  expect(topmost).toBe('menu');
});
