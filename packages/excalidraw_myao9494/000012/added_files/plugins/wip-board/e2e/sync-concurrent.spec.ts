/**
 * 同期の確認画面を開いている間に、ほかの人が同期したときの E2E
 *
 * 確認画面を開いた時点の Redmine の状態のまま確定すると、ほかの人の同期で進んだ付箋を「Redmine で戻された」と
 * みなして元の列へ戻してしまう。確定するときに Redmine を読み直して、最新の状態で計画を作り直すことを確かめる。
 * 実際の Chrome・Excalidraw・FastAPI（2 台の PC）と偽の Redmine で、付箋は実際のマウスでドラッグする。
 */
import fs from 'node:fs';
import path from 'node:path';

import { expect, test } from '@playwright/test';

import { PORT_A, PORT_B, SAVE_DELAY_MS, makeSharedDrawing } from '../../../e2e/helpers';
import { FakeRedmine } from './wipFakeRedmine';
import { MEMBERS, createTaskAt, dragTaskTo, drawBoard, makeEmptyDrawing, openWipUser, retypeTask, sync, taskOf, writeWipConfig } from './wipHelpers';

const SATO = 6;
const NEW = 1;
const IN_PROGRESS = 2;

const fakes: FakeRedmine[] = [];
test.afterEach(async () => {
  await Promise.all(fakes.splice(0).map((fake) => fake.close()));
});

test('確認画面を開いている間にほかの人が同期しても、確定したときに付箋を前の列へ戻さない', async ({ browser }) => {
  const fake = await new FakeRedmine([{ id: 1, subject: '設計レビュー', assigneeId: SATO, statusId: NEW }]).start();
  fakes.push(fake);
  const { folder } = makeSharedDrawing();
  const filePath = makeEmptyDrawing(folder);
  writeWipConfig(filePath, fake.url);
  const a = await openWipUser(browser, PORT_A, filePath);
  await drawBoard(a);
  await sync(a);
  await a.keyboard.press('ControlOrMeta+s');

  const b = await openWipUser(browser, PORT_B, filePath);
  await expect.poll(async () => (await taskOf(b, 1))?.column, { timeout: SAVE_DELAY_MS * 3 }).toBe('todo');

  // A が同期の確認画面を開く（この時点の Redmine では #1 は新規）
  await a.getByRole('button', { name: 'Redmine と同期' }).click();
  const dialog = a.getByRole('dialog', { name: 'Redmine と同期' });
  await expect(dialog).toBeVisible();

  // その間に B が #1 を WIP へ動かして同期する（Redmine は進行中、付箋の同期時点の値も進行中）
  await dragTaskTo(b, 'wip-redmine-1', 'sato', 'wip');
  await sync(b);
  expect(fake.issues.get(1)!.statusId).toBe(IN_PROGRESS);
  await b.keyboard.press('ControlOrMeta+s');
  await expect.poll(async () => (await taskOf(a, 1)).column, { timeout: SAVE_DELAY_MS * 3 }).toBe('wip');

  // A が確定しても、#1 は WIP のまま（「Redmine でステータスが新規に変わった」とみなして ToDo へ戻さない）
  await dialog.getByRole('button', { name: '同期する' }).click();
  await expect(dialog).toBeHidden();
  await a.waitForTimeout(500);
  const task = await taskOf(a, 1);
  expect(`${task.member}:${task.column}`).toBe('sato:wip');
  expect(task.synced?.statusName).toBe('進行中');
  expect(fake.issues.get(1)!.statusId).toBe(IN_PROGRESS);
});

test('書き戻しの後に登録だけ失敗しても（ほかの人が登録中）、書き戻した結果は付箋に残り、同じ注記を 2 回書かない', async ({ browser }) => {
  const fake = await new FakeRedmine([{ id: 1, subject: '治具の手配', assigneeId: SATO, statusId: NEW }]).start();
  fakes.push(fake);
  const { folder } = makeSharedDrawing();
  const filePath = makeEmptyDrawing(folder);
  writeWipConfig(filePath, fake.url);
  const a = await openWipUser(browser, PORT_A, filePath);
  await drawBoard(a);
  await sync(a);

  // #1 をペンディングへ動かして待ちの理由を書き、新しいタスクも 1 枚作る
  await dragTaskTo(a, 'wip-redmine-1', 'sato', 'pending', 0.5);
  await retypeTask(a, 'wip-redmine-1', '#1\n治具の手配\n待ち: 業者の見積り');
  const fresh = await createTaskAt(a, 'sato', 'todo', '新しい仕事');

  // ほかの人が登録中（登録のロックがある）なので、登録は 10 秒待って 423 になる
  const lock = path.join(folder, '.excalidraw-sync', 'team.excalidraw.wip-registry.lock');
  fs.mkdirSync(path.dirname(lock), { recursive: true });
  fs.writeFileSync(lock, 'ほかの PC');
  await a.getByRole('button', { name: 'Redmine と同期' }).click();
  const dialog = a.getByRole('dialog', { name: 'Redmine と同期' });
  await dialog.getByRole('button', { name: '同期する' }).click();
  await expect(dialog).toBeHidden({ timeout: 30_000 });
  expect(fake.writes).toEqual([{ id: 1, issue: { status_id: 4, notes: '待ち: 業者の見積り' } }]);
  expect(fake.created).toHaveLength(0);

  // 書き戻した結果は付箋に残り（同期時点の値がペンディング・その理由）、登録できなかった付箋には理由の印が出る
  const task = await taskOf(a, 1);
  expect(task.synced).toMatchObject({ statusName: 'フィードバック', reason: '業者の見積り' });
  await expect(a.locator('.wip-panel__message')).toContainText('ほかの人が Redmine に登録しています');
  await expect(a.getByTestId(`wip-mark-syncError-${fresh}`)).toContainText('Redmine に反映できず');

  // ロックがなくなってから同期し直すと、登録だけ行い、同じ注記はもう書かない
  fs.unlinkSync(lock);
  await sync(a);
  expect(fake.writes).toHaveLength(1);
  expect(fake.created).toHaveLength(1);
});

test('ほかの人が設定（人の色）を変えると、開いたままの画面も新しい設定になり、付箋の色を塗り合わない', async ({ browser }) => {
  const fake = await new FakeRedmine([{ id: 1, subject: '設計レビュー', assigneeId: SATO, statusId: NEW }]).start();
  fakes.push(fake);
  const { folder } = makeSharedDrawing();
  const filePath = makeEmptyDrawing(folder);
  writeWipConfig(filePath, fake.url);
  const a = await openWipUser(browser, PORT_A, filePath);
  await drawBoard(a);
  await sync(a);
  await a.keyboard.press('ControlOrMeta+s');
  const b = await openWipUser(browser, PORT_B, filePath);
  await expect.poll(async () => (await taskOf(b, 1))?.column, { timeout: SAVE_DELAY_MS * 3 }).toBe('todo');

  // 3 人目が設定画面で佐藤の色を変えた（共有フォルダの .wip.json が変わる）
  const NEW_COLOR = '#ffc9c9';
  writeWipConfig(filePath, fake.url, { members: MEMBERS.map((m) => (m.key === 'sato' ? { ...m, color: NEW_COLOR } : m)) });

  // 開いたままの A・B とも、新しい色になる
  for (const page of [a, b]) {
    await expect.poll(async () => (await taskOf(page, 1)).backgroundColor, { timeout: 30_000 }).toBe(NEW_COLOR);
  }
  // そのあと塗り合わない（付箋の版が増え続けない）
  const versionOf = (page: typeof a) =>
    page.evaluate(() => (window as any).__EXCALIDRAW_API__.getSceneElements().find((el: any) => el.id === 'wip-redmine-1').version);
  await a.waitForTimeout(SAVE_DELAY_MS + 3_000);
  const before = await versionOf(a);
  await a.waitForTimeout(SAVE_DELAY_MS + 3_000);
  expect(await versionOf(a)).toBe(before);
  expect((await taskOf(b, 1)).backgroundColor).toBe(NEW_COLOR);
});
