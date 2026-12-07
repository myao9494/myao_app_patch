/**
 * 期日の行と、同期のし忘れに気づく表示の E2E
 *
 * - 付箋の「期日: 12/10(木)」の行: 取り込みで書き、手で書き換えると同期で Redmine の期日になる。Redmine の変更は行に反映する
 * - パネルの「Redmine に未反映 N 件 ・ 前回の同期 今日 9:05」: 図面から数えるので、もう 1 人の画面でも同じ件数・日時になる。
 *   畳んだパネルの見出しにも「未反映 N」を出す
 * 実際の Chrome・Excalidraw・FastAPI と偽の Redmine で、文字の入力・ドラッグは実際のキーボードとマウスで行う。
 */
import { expect, test, type Page } from '@playwright/test';

import { PORT_A, PORT_B, SAVE_DELAY_MS, makeSharedDrawing } from '../../../e2e/helpers';
import { formatDue, localDateString } from '../dueDate';
import { FakeRedmine, type FakeIssue } from './wipFakeRedmine';
import { createTaskAt, dragTaskTo, drawBoard, makeEmptyDrawing, openWipUser, retypeTask, sync, taskOf, writeWipConfig } from './wipHelpers';

const NEW = 1;
const SATO = 6;
const DAY_MS = 24 * 60 * 60 * 1000;

const fakes: FakeRedmine[] = [];
test.afterEach(async () => {
  await Promise.all(fakes.splice(0).map((fake) => fake.close()));
});

const setup = async (issues: FakeIssue[]) => {
  const fake = await new FakeRedmine(issues).start();
  fakes.push(fake);
  const { folder } = makeSharedDrawing();
  const filePath = makeEmptyDrawing(folder);
  writeWipConfig(filePath, fake.url);
  return { fake, filePath };
};

/** 今日から days 日後（この PC の日付。ブラウザと同じ） */
const daysLater = (days: number) => localDateString(Date.now() + days * DAY_MS);
const shown = (date: string) => formatDue(date, localDateString());
/** 月/日（年と曜日なし。人が手で書く形） */
const monthDay = (date: string) => `${Number(date.slice(5, 7))}/${Number(date.slice(8, 10))}`;

/** E2E の設定はプロジェクトが 2 つなので、見出しにプロジェクト名が付く */
const H1 = '#1 ・ チーム';

const syncStatus = (page: Page) => page.getByLabel('同期の状態').innerText();

test('期日: 取り込みで行を書き、書き換えると Redmine の期日になる。Redmine の変更は行に反映し、行を消すと期日を消す', async ({ browser }) => {
  const first = daysLater(3);
  const { fake, filePath } = await setup([{ id: 1, subject: '治具の手配', assigneeId: SATO, statusId: NEW, dueDate: first }]);
  const page = await openWipUser(browser, PORT_A, filePath);
  await drawBoard(page);
  await sync(page);
  await expect.poll(async () => (await taskOf(page, 1)).originalText).toBe(`${H1}\n治具の手配\n期日: ${shown(first)}`);

  // 付箋で期日を書き換える（人が書く形の 月/日）→ 同期で書き戻す
  const second = daysLater(10);
  await retypeTask(page, 'wip-redmine-1', `${H1}\n治具の手配\n期日: ${monthDay(second)}`);
  await expect.poll(() => syncStatus(page)).toContain('Redmine に未反映 1 件');
  const summary = await sync(page);
  expect(summary).toContain(`#1 治具の手配：期日 → ${shown(second)}`);
  expect(fake.writes).toEqual([{ id: 1, issue: { due_date: second } }]);
  expect(fake.issues.get(1)!.dueDate).toBe(second);
  await expect.poll(() => syncStatus(page)).toContain('Redmine に未反映なし');

  // Redmine で期日を変えた → 付箋の行が変わる（書き戻しはしない）
  const third = daysLater(20);
  fake.change(1, { dueDate: third });
  expect(await sync(page)).toContain(`Redmine で期日が ${shown(third)} に変わりました`);
  await expect.poll(async () => (await taskOf(page, 1)).originalText).toBe(`${H1}\n治具の手配\n期日: ${shown(third)}`);
  expect(fake.writes).toHaveLength(1);

  // 期日の行を消す → 期日を消す
  await retypeTask(page, 'wip-redmine-1', `${H1}\n治具の手配`);
  expect(await sync(page)).toContain('#1 治具の手配：期日を消す');
  expect(fake.writes.at(-1)).toEqual({ id: 1, issue: { due_date: '' } });
  expect(fake.issues.get(1)!.dueDate).toBeUndefined();

  // 読めない期日は書き戻さず、確認画面で知らせる
  await retypeTask(page, 'wip-redmine-1', `${H1}\n治具の手配\n期日: そのうち`);
  expect(await sync(page, false)).toContain('#1 期日「そのうち」を読めません');
});

test('期日: 未登録のタスクに書いた期日は、登録のときに Redmine の期日になる', async ({ browser }) => {
  const { fake, filePath } = await setup([]);
  const page = await openWipUser(browser, PORT_A, filePath);
  await drawBoard(page);
  // Shift + N で作って、ToDo に置いて期日を書く
  const due = daysLater(5);
  const createdId = await createTaskAt(page, 'sato', 'todo', '手順書の誤記修正');
  await retypeTask(page, createdId, `未登録\n手順書の誤記修正\n期日: ${monthDay(due)}`);
  await sync(page);
  expect(fake.created).toEqual([expect.objectContaining({ subject: '手順書の誤記修正', due_date: due })]);
  const id = Array.from(fake.issues.keys())[0];
  await expect.poll(async () => (await taskOf(page, id)).originalText).toBe(`#${id} ・ チーム\n手順書の誤記修正\n期日: ${shown(due)}`);
});

test('未反映の件数と前回の同期は、もう 1 人の画面でも同じ。畳んだパネルの見出しにも出る', async ({ browser }) => {
  const { filePath } = await setup([
    { id: 1, subject: '設計レビュー', assigneeId: SATO, statusId: NEW },
    { id: 2, subject: '試験データ作成', assigneeId: SATO, statusId: NEW },
  ]);
  const a = await openWipUser(browser, PORT_A, filePath);
  await drawBoard(a);
  expect(await syncStatus(a)).toContain('前回の同期 まだ同期していません');
  await sync(a);
  await expect.poll(() => syncStatus(a)).toMatch(/Redmine に未反映なし ・ 前回の同期 今日 \d{1,2}:\d{2}/);

  const b = await openWipUser(browser, PORT_B, filePath);
  // A の同期の日時が B にも届く（見出しに書いて、保存と同時編集で伝わる）
  await expect.poll(() => syncStatus(b), { timeout: SAVE_DELAY_MS * 3 }).toMatch(/前回の同期 今日 \d{1,2}:\d{2}/);

  // A が付箋を 2 枚動かす → A も B も「未反映 2 件」
  await dragTaskTo(a, 'wip-redmine-1', 'sato', 'wip');
  await dragTaskTo(a, 'wip-redmine-2', 'yamada', 'todo');
  await expect.poll(() => syncStatus(a)).toContain('Redmine に未反映 2 件');
  await a.keyboard.press('ControlOrMeta+s');
  await expect.poll(() => syncStatus(b), { timeout: SAVE_DELAY_MS * 3 }).toContain('Redmine に未反映 2 件');

  // マウスを載せると中身が分かる
  expect(await b.getByLabel('同期の状態').getAttribute('title')).toBe(
    '#1 設計レビュー：状態 ToDo → WIP（進行中）\n#2 試験データ作成：担当 佐藤 → 山田',
  );

  // 畳んでも見出しに件数が出る
  await b.getByRole('button', { name: /^WIP ボード/ }).click();
  await expect(b.locator('.wip-panel__pending-badge')).toHaveText('未反映 2');

  // B が同期すると、A も「未反映なし」になる
  await b.getByRole('button', { name: /^WIP ボード/ }).click();
  await sync(b);
  await expect.poll(() => syncStatus(b)).toContain('Redmine に未反映なし');
  await expect.poll(() => syncStatus(a), { timeout: SAVE_DELAY_MS * 3 }).toContain('Redmine に未反映なし');
});
