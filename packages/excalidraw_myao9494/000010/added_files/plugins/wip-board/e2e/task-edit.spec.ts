/**
 * 右クリックメニューの「タスクの編集」の E2E（実際の Chrome・Excalidraw・FastAPI・偽の Redmine）
 *
 * Redmine とつながったタスクを右クリック →「タスクの編集」で画面が開き、Redmine の今の値が入る。
 * 開始日・ずらす日数・期間（gantt_react_myao と同じ。暦の日数で土日も数える）・担当者・ステータス・進捗率・説明を変えて
 * 「保存」すると、変えた項目だけがその場で Redmine に書かれ、付箋も Redmine の値にそろう（段・列の移動、題名・期日の行）。
 * 未登録のタスクには項目を出さない。開いた後にほかの人が Redmine で変えていたら、上書きしない。
 */
import { expect, test, type Page } from '@playwright/test';

import { PORT_A, makeSharedDrawing } from '../../../e2e/helpers';
import { formatDue, localDateString } from '../dueDate';
import { formatDayWithWeekday, shiftDate } from '../taskPeriod';
import { FakeRedmine } from './wipFakeRedmine';
import { deselect, drawBoard, makeEmptyDrawing, openWipUser, pointInCell, sync, taskCenter, taskOf, tasksOf, writeWipConfig } from './wipHelpers';

const fakes: FakeRedmine[] = [];
test.afterEach(async () => {
  await Promise.all(fakes.splice(0).map((fake) => fake.close()));
});

const YAMADA = 5;
const SATO = 6;
const EDIT_ITEM = '[data-testid="wip-edit-task"]';
const CONVERT_ITEM = '[data-testid="wip-convert-to-task"]';

const today = localDateString();
/** 3 日以上先の金曜日（期間を延ばすと土日をまたぐ） */
const FRIDAY = (() => {
  let day = shiftDate(today, 3);
  while (new Date(`${day}T00:00:00Z`).getUTCDay() !== 5) day = shiftDate(day, 1);
  return day;
})();

const setup = async (browser: Parameters<typeof openWipUser>[0]) => {
  const fake = await new FakeRedmine([
    {
      id: 1, subject: '図面の確認', assigneeId: SATO, statusId: 1, startDate: FRIDAY, dueDate: FRIDAY,
      doneRatio: 30, description: '手順:\r\n1. 図面を開く',
    },
  ]).start();
  fakes.push(fake);
  const { folder } = makeSharedDrawing();
  const filePath = makeEmptyDrawing(folder);
  writeWipConfig(filePath, fake.url);
  const page = await openWipUser(browser, PORT_A, filePath);
  await drawBoard(page);
  await sync(page); // #1 を佐藤の ToDo に取り込む
  await expect.poll(async () => (await taskOf(page, 1))?.column).toBe('todo');
  return { fake, page };
};

const openEditor = async (page: Page, rectId: string) => {
  await deselect(page);
  const center = await taskCenter(page, rectId);
  await page.mouse.click(center.x, center.y, { button: 'right' });
  const item = page.locator(EDIT_ITEM);
  await expect(item).toHaveText('タスクの編集');
  await item.click();
  const dialog = page.getByRole('dialog', { name: 'タスクの編集' });
  await expect(dialog.getByLabel('題名')).toHaveValue('図面の確認');
  return dialog;
};

test('1. 右クリック →「タスクの編集」で Redmine の値を開き、保存すると Redmine と付箋の両方が変わる', async ({ browser }) => {
  const { fake, page } = await setup(browser);
  const task = await taskOf(page, 1);
  expect(task.member).toBe('sato');

  const dialog = await openEditor(page, task.id);
  // Redmine の今の値（説明の改行もそのまま）
  await expect(dialog.getByLabel('開始日')).toHaveValue(FRIDAY);
  await expect(dialog.getByLabel('期間（日）')).toHaveValue('1');
  await expect(dialog.getByLabel('終了日')).toHaveText(formatDayWithWeekday(FRIDAY));
  await expect(dialog.getByLabel('担当者')).toHaveValue(String(SATO));
  await expect(dialog.getByLabel('進捗率')).toHaveValue('30');
  await expect(dialog.getByLabel('説明')).toHaveValue('手順:\n1. 図面を開く');
  // 選べるステータスは Redmine が許すものだけ（偽の Redmine は「終了」を許さない）
  await expect(dialog.getByLabel('ステータス').locator('option')).toHaveText(['新規', '進行中', 'フィードバック']);

  // 期間を 4 日に: 金・土・日・月（土日も数える）
  await dialog.getByLabel('期間（日）').fill('4');
  await expect(dialog.getByLabel('終了日')).toHaveText(formatDayWithWeekday(shiftDate(FRIDAY, 3)));
  // ずらす日数 7 → 開始日が 1 週間後になり、期間は保つ
  await dialog.getByLabel('ずらす日数').fill('7');
  const start = shiftDate(FRIDAY, 7);
  const due = shiftDate(FRIDAY, 10);
  await expect(dialog.getByLabel('開始日')).toHaveValue(start);
  await expect(dialog.getByLabel('終了日')).toHaveText(formatDayWithWeekday(due));

  await dialog.getByLabel('題名').fill('図面の確認（改訂）');
  await dialog.getByLabel('担当者').selectOption(String(YAMADA));
  await dialog.getByLabel('ステータス').selectOption({ label: '進行中' });
  await dialog.getByLabel('進捗率').selectOption('50');
  await dialog.getByLabel('説明').fill('新しい説明');
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect(dialog).toBeHidden();

  // Redmine には変えた項目だけを 1 回で書く
  expect(fake.writes).toEqual([{
    id: 1,
    issue: {
      subject: '図面の確認（改訂）', start_date: start, due_date: due, assigned_to_id: YAMADA, status_id: 2, done_ratio: 50,
      description: '新しい説明',
    },
  }]);
  // 付箋は山田の WIP へ動き、題名と期日の行が変わる
  await expect.poll(async () => {
    const t = await taskOf(page, 1);
    return { member: t.member, column: t.column, text: t.originalText };
  }).toEqual({ member: 'yamada', column: 'wip', text: `#1 ・ チーム\n図面の確認（改訂）\n期日: ${formatDue(due, today)}` });
  await expect(page.locator('.wip-panel__message')).toContainText('#1 を Redmine に保存しました');

  // 次の同期で書き戻すものは残らない
  const summary = await sync(page, false);
  expect(summary).not.toMatch(/Redmine に書き戻す/);
  expect(fake.writes).toHaveLength(1);
});

test('2. 未登録のタスクには「タスクの編集」を出さない', async ({ browser }) => {
  const { page } = await setup(browser);
  await deselect(page);
  const point = await pointInCell(page, 'sato', 'wip');
  await page.mouse.move(point.x, point.y);
  await page.keyboard.press('Shift+N');
  await expect.poll(async () => (await tasksOf(page)).length).toBe(2);
  const draft = (await tasksOf(page)).find((t) => t.redmineId === null)!;
  await deselect(page);

  const center = await taskCenter(page, draft.id);
  await page.mouse.click(center.x, center.y, { button: 'right' });
  await expect(page.locator('.context-menu')).toBeVisible();
  await expect(page.locator(EDIT_ITEM)).toHaveCount(0);
  await expect(page.locator(CONVERT_ITEM)).toHaveCount(0);
});

test('3. 開いた後にほかの人が Redmine で変えていたら、上書きせずに知らせる', async ({ browser }) => {
  const { fake, page } = await setup(browser);
  const dialog = await openEditor(page, (await taskOf(page, 1)).id);
  fake.change(1, { subject: 'ほかの人が変えた題名', updatedOn: new Date(Date.now() + 60_000).toISOString() });
  await dialog.getByLabel('進捗率').selectOption('80');
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect(dialog.getByRole('alert')).toContainText('開き直して');
  expect(fake.writes).toEqual([]);
  // 閉じる（変えた内容は捨ててよいか聞かれる）
  page.once('dialog', (confirm) => void confirm.accept());
  await dialog.getByRole('button', { name: 'キャンセル' }).click();
  await expect(dialog).toBeHidden();
});
