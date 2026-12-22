/**
 * 付箋の最新のコメントの E2E（実際の Chrome・Excalidraw・FastAPI と偽の Redmine）
 *
 * - 1 回の取得で読めるのは 50 件まで。残りは同期のあとに自動で続けて読み、全部の付箋に出す（同じチケットを 2 回読まない）
 * - 消えたコメントの行は次の同期で戻る。非公開のコメントは出さず、その前の公開のコメントを出す。読めないチケットは番号を知らせる
 */
import { expect, test, type Page } from '@playwright/test';

import { PORT_A, makeSharedDrawing } from '../../../e2e/helpers';
import { FakeRedmine, type FakeIssue } from './wipFakeRedmine';
import { drawBoard, makeEmptyDrawing, openWipUser, retypeTask, sync, taskOf, tasksOf, writeWipConfig } from './wipHelpers';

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

const say = (text: string, isPrivate = false) => ({ author: '佐藤', text, createdOn: '2026-12-15T03:00:00Z', private: isPrivate });
const issue = (id: number, ...comments: ReturnType<typeof say>[]): FakeIssue => ({ id, subject: `作業${id}`, assigneeId: 5, statusId: 1, comments });
const textOf = async (page: Page, id: number) => (await taskOf(page, id)).originalText;

test('70 件のボード: 1 回の同期で、読み切れなかった分も続けて読み、全部の付箋に最新のコメントが出る', async ({ browser }) => {
  const { fake, filePath } = await setup(Array.from({ length: 70 }, (_, i) => issue(i + 1, say(`進捗${i + 1}です`))));
  const page = await openWipUser(browser, PORT_A, filePath);
  await drawBoard(page);
  await sync(page);
  const without = async () => (await tasksOf(page)).filter((t) => !t.originalText.includes(`> 進捗${t.redmineId}です`)).map((t) => t.redmineId);
  await expect.poll(without).toEqual([]);
  expect((await tasksOf(page)).length).toBe(70);
  await expect(page.getByLabel('最新のコメント', { exact: true })).toHaveCount(0);
  expect([...fake.journalReads].sort((a, b) => a - b)).toEqual(Array.from({ length: 70 }, (_, i) => i + 1));

  // 全部覚えたので、次の同期では読まない
  fake.journalReads.length = 0;
  await sync(page);
  expect(fake.journalReads).toEqual([]);
});

test('消えた行は次の同期で戻る。非公開のコメントは出さない。読めないチケットは番号を知らせ、読めるようになれば出る', async ({ browser }) => {
  const { fake, filePath } = await setup([
    issue(1, say('見積り済み')),
    issue(2, say('公開の話'), say('ないしょの話', true)),
    issue(3, say('後で読める')),
  ]);
  fake.failJournals.add(3);
  const page = await openWipUser(browser, PORT_A, filePath);
  await drawBoard(page);
  await sync(page);
  await expect.poll(() => textOf(page, 1)).toContain('> 見積り済み');
  expect(await textOf(page, 2)).toContain('> 公開の話');
  expect(await textOf(page, 2)).not.toContain('ないしょ');
  const note = page.getByLabel('最新のコメント', { exact: true });
  await expect(note).toContainText('#3');

  await retypeTask(page, 'wip-redmine-1', '#1 ・ チーム\n作業1');
  expect(await textOf(page, 1)).not.toContain('見積り済み');
  // 確認画面に、コメントの件数と読めないチケットの番号が出る
  await page.getByRole('button', { name: 'Redmine と同期' }).click();
  const section = page.getByRole('dialog', { name: 'Redmine と同期' }).getByLabel('最新のコメント', { exact: true });
  await expect(section).toContainText('最新のコメントを付箋に出す 1 件');
  await expect(section).toContainText('#3');
  fake.failJournals.clear();
  await page.getByRole('button', { name: '同期する' }).click();
  await expect.poll(() => textOf(page, 1)).toContain('> 見積り済み');
  await expect.poll(() => textOf(page, 3)).toContain('> 後で読める');
  await expect(note).toHaveCount(0);
  expect(fake.writes).toEqual([]);
});
