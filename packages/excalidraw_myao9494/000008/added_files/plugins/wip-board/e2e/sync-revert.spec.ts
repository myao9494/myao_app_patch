/**
 * 同期の確認画面で、ボードの変更を「戻す」E2E
 *
 * 書き戻す変更は git の差分のように「- Redmine の今の値」「+ ボードの値」で見せ、件ごとに「書き戻す / 戻す」を選べる。
 * 「戻す」を選んだ件は Redmine に書き戻さず、付箋を Redmine の今の状態に合わせる。
 * Redmine の変更は「- ボードの今の値」「+ Redmine の値」で見せ、「戻す」を選ぶと付箋は動かさず Redmine の変更を取り消す。
 * 取り込みは件ごとに「取り込まない」を選べる。
 * 実際の Chrome・Excalidraw・FastAPI と偽の Redmine で、付箋は実際のマウスでドラッグする。
 */
import { expect, test } from '@playwright/test';

import { PORT_A, makeSharedDrawing } from '../../../e2e/helpers';
import { FakeRedmine } from './wipFakeRedmine';
import { dragTaskTo, drawBoard, makeEmptyDrawing, openWipUser, sync, taskOf, writeWipConfig } from './wipHelpers';

const YAMADA = 5;
const SATO = 6;
const NEW = 1;
const IN_PROGRESS = 2;

const fakes: FakeRedmine[] = [];
test.afterEach(async () => {
  await Promise.all(fakes.splice(0).map((fake) => fake.close()));
});

test('書き戻す変更を差分で見比べ、選んだ件だけ「戻す」と付箋が Redmine の状態に戻り、ほかは書き戻す', async ({ browser }) => {
  const fake = await new FakeRedmine([
    { id: 1, subject: '設計レビュー', assigneeId: SATO, statusId: NEW },
    { id: 2, subject: '試験データ作成', assigneeId: SATO, statusId: NEW },
  ]).start();
  fakes.push(fake);
  const { folder } = makeSharedDrawing();
  const filePath = makeEmptyDrawing(folder);
  writeWipConfig(filePath, fake.url);
  const page = await openWipUser(browser, PORT_A, filePath);
  await drawBoard(page);
  await sync(page);

  await dragTaskTo(page, 'wip-redmine-1', 'sato', 'wip');
  await dragTaskTo(page, 'wip-redmine-2', 'yamada', 'todo');
  const panel = page.getByLabel('WIP ボード');
  await expect(panel).toContainText('Redmine に未反映 2 件');

  await page.getByRole('button', { name: 'Redmine と同期' }).click();
  const dialog = page.getByRole('dialog', { name: 'Redmine と同期' });
  // 差分: - が Redmine の今の値、+ がボードの値
  const first = dialog.getByLabel('#1 の変更');
  await expect(first.locator('.wip-sync__line--redmine')).toHaveText('- 状態: 新規');
  await expect(first.locator('.wip-sync__line--board')).toHaveText('+ 状態: 進行中（WIP）');
  const second = dialog.getByLabel('#2 の変更');
  await expect(second.locator('.wip-sync__line--redmine')).toHaveText('- 担当: 佐藤');
  await expect(second.locator('.wip-sync__line--board')).toHaveText('+ 担当: 山田');
  await expect(dialog.locator('h3', { hasText: 'Redmine へ書き戻す' })).toContainText('2 件');

  // #1 だけ戻す（選び直せる）
  const choice = dialog.getByRole('group', { name: '#1 の扱い' });
  await choice.getByRole('button', { name: '戻す', exact: true }).click();
  await expect(choice.getByRole('button', { name: '戻す', exact: true })).toHaveAttribute('aria-pressed', 'true');
  await expect(first).toContainText('書き戻さず、付箋を Redmine の今の状態に戻します');
  await expect(dialog.locator('h3', { hasText: 'Redmine へ書き戻す' })).toContainText('1 件（戻す 1 件）');
  await dialog.getByRole('button', { name: '同期する' }).click();
  await expect(dialog).toBeHidden();

  // #1 は書き戻さず ToDo に戻り、#2 は担当を書き戻した
  expect(fake.writes).toEqual([{ id: 2, issue: { assigned_to_id: YAMADA } }]);
  await expect.poll(async () => {
    const task = await taskOf(page, 1);
    return `${task.member}:${task.column}`;
  }).toBe('sato:todo');
  expect((await taskOf(page, 2)).member).toBe('yamada');
  await expect(panel).toContainText('ボードの変更を戻した 1 件');
  await expect(panel).toContainText('Redmine に未反映なし');

  // そろった後は、もう書き戻すものはない
  expect(await sync(page, false)).toMatch(/Redmine へ書き戻す\s*0 件/);
});

test('「すべて戻す」で全件を戻せる', async ({ browser }) => {
  const fake = await new FakeRedmine([
    { id: 1, subject: '設計レビュー', assigneeId: SATO, statusId: NEW },
    { id: 2, subject: '試験データ作成', assigneeId: SATO, statusId: NEW },
  ]).start();
  fakes.push(fake);
  const { folder } = makeSharedDrawing();
  const filePath = makeEmptyDrawing(folder);
  writeWipConfig(filePath, fake.url);
  const page = await openWipUser(browser, PORT_A, filePath);
  await drawBoard(page);
  await sync(page);
  await dragTaskTo(page, 'wip-redmine-1', 'sato', 'wip');
  await dragTaskTo(page, 'wip-redmine-2', 'sato', 'pending');

  await page.getByRole('button', { name: 'Redmine と同期' }).click();
  const dialog = page.getByRole('dialog', { name: 'Redmine と同期' });
  await dialog.getByRole('button', { name: 'すべて戻す' }).click();
  await expect(dialog.locator('h3', { hasText: 'Redmine へ書き戻す' })).toContainText('0 件（戻す 2 件）');
  await dialog.getByRole('button', { name: '同期する' }).click();
  await expect(dialog).toBeHidden();

  expect(fake.writes).toEqual([]);
  await expect.poll(async () => `${(await taskOf(page, 1)).column}:${(await taskOf(page, 2)).column}`).toBe('todo:todo');
});

test('Redmine の変更も差分で見比べ、「戻す」と付箋は動かさず Redmine を元に戻す。取り込みは件ごとに外せる', async ({ browser }) => {
  const fake = await new FakeRedmine([
    { id: 1, subject: '設計レビュー', assigneeId: SATO, statusId: NEW },
    { id: 2, subject: '試験データ作成', assigneeId: SATO, statusId: NEW },
  ]).start();
  fakes.push(fake);
  const { folder } = makeSharedDrawing();
  const filePath = makeEmptyDrawing(folder);
  writeWipConfig(filePath, fake.url);
  const page = await openWipUser(browser, PORT_A, filePath);
  await drawBoard(page);
  await sync(page);

  // Redmine 側で 2 件とも進行中にし、新しいチケットを 2 件足す
  fake.change(1, { statusId: IN_PROGRESS });
  fake.change(2, { statusId: IN_PROGRESS });
  fake.issues.set(3, { id: 3, subject: '部品表の更新', assigneeId: SATO, statusId: NEW });
  fake.issues.set(4, { id: 4, subject: '治具の手配', assigneeId: SATO, statusId: NEW });

  await page.getByRole('button', { name: 'Redmine と同期' }).click();
  const dialog = page.getByRole('dialog', { name: 'Redmine と同期' });
  // Redmine の変更の差分: - がボードの今の値、+ が Redmine の値
  const first = dialog.getByLabel('#1 の Redmine の変更', { exact: true });
  await expect(first.locator('.wip-sync__line--old')).toHaveText('- 状態: 新規（ToDo）');
  await expect(first.locator('.wip-sync__line--new')).toHaveText('+ 状態: 進行中');
  // #1 は Redmine の変更を戻し、#2 は反映する
  await dialog.getByRole('group', { name: '#1 の Redmine の変更の扱い' }).getByRole('button', { name: '戻す', exact: true }).click();
  await expect(first).toContainText('付箋は動かさず、Redmine の変更を取り消します');
  await expect(dialog.locator('h3', { hasText: 'Redmine の変更をボードに反映' })).toContainText('1 件（戻す 1 件）');
  // 取り込み: #4 は取り込まない
  await expect(dialog.getByLabel('#3 の取り込み', { exact: true })).toContainText('+ #3 部品表の更新');
  await dialog.getByRole('group', { name: '#4 の取り込みの扱い' }).getByRole('button', { name: '取り込まない' }).click();
  await expect(dialog.locator('h3', { hasText: 'Redmine から取り込む' })).toContainText('1 件（取り込まない 1 件）');
  await dialog.getByRole('button', { name: '同期する' }).click();
  await expect(dialog).toBeHidden();

  // #1 は ToDo のままで、Redmine を新規に戻した。#2 は WIP へ動いた
  expect(fake.writes).toEqual([{ id: 1, issue: { status_id: NEW } }]);
  expect(fake.issues.get(1)!.statusId).toBe(NEW);
  expect((await taskOf(page, 1)).column).toBe('todo');
  await expect.poll(async () => (await taskOf(page, 2)).column).toBe('wip');
  // #3 だけ取り込んだ。#4 は次の同期でまた候補に出る
  expect(await taskOf(page, 3)).toBeDefined();
  expect(await taskOf(page, 4)).toBeUndefined();
  const panel = page.getByLabel('WIP ボード');
  await expect(panel).toContainText('Redmine の変更を戻した 1 件');
  await expect(panel).toContainText('取り込まなかった 1 件');
  const again = await sync(page, false);
  expect(again).toMatch(/Redmine の変更をボードに反映\s*0 件/);
  expect(again).toContain('#4 治具の手配');
});
