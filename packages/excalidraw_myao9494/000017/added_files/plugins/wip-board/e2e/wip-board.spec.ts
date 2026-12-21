/**
 * WIP ボード（Redmine 同期）の E2E テスト
 *
 * 実際の Chrome・Excalidraw・FastAPI（3201〜3203）に、テストごとの偽の Redmine（e2e/wipFakeRedmine.ts）をつなぎ、
 * 使い方の流れを通しで確かめる。ドラッグ・文字の入力・ショートカットは実際のマウスとキーボードで行う。
 * 図面の中身は ?e2e=1 のときだけ App が公開する window.__EXCALIDRAW_API__ から読む。
 */
import { expect, test, type Page } from '@playwright/test';

import {
  EXTERNAL_CHECK_INTERVAL_MS,
  PORT_A,
  PORT_B,
  SAVE_DELAY_MS,
  drawEllipse,
  drawRectangle,
  loadFromDisk,
  makeSharedDrawing,
  openUser,
  visibleIds,
} from '../../../e2e/helpers';
import { FakeRedmine, type FakeIssue } from './wipFakeRedmine';
import {
  COLOR,
  commonArea,
  createTaskAt,
  deselect,
  dragTaskTo,
  drawBoard,
  makeEmptyDrawing,
  openWipUser,
  panelMessage,
  pointInCell,
  retypeTask,
  sync,
  taskCenter,
  taskOf,
  tasksOf,
  toViewport,
  undoUntil,
  wipConfigPath,
  writeWipConfig,
} from './wipHelpers';
import fs from 'node:fs';

const NEW = 1;
const IN_PROGRESS = 2;
const FEEDBACK = 4;
const CLOSED = 5;
const YAMADA = 5;
const SATO = 6;

const fakes: FakeRedmine[] = [];
test.afterEach(async () => {
  await Promise.all(fakes.splice(0).map((fake) => fake.close()));
});

/** 偽の Redmine と、WIP ボードの設定付きの空の図面を用意する */
const setup = async (issues: FakeIssue[], extraConfig: Record<string, unknown> = {}) => {
  const fake = await new FakeRedmine(issues).start();
  fakes.push(fake);
  const { folder } = makeSharedDrawing();
  const filePath = makeEmptyDrawing(folder);
  writeWipConfig(filePath, fake.url, extraConfig);
  return { fake, filePath };
};

const openBoard = openWipUser;

const issue = (id: number, subject: string, assigneeId: number | null, statusId = NEW): FakeIssue => ({
  id,
  subject,
  assigneeId,
  statusId,
});

const visibleTaskIds = async (page: Page) => (await tasksOf(page)).map((task) => task.id);

test('1. ボードを描いて取り込むと、担当者とステータスに合う場所に置き、2 回目は増えない。ファイルにも残る', async ({ browser }) => {
  // メインのプロジェクトは担当者を問わず全部。担当者なし・ボードの人以外の担当は共通の領域へ（担当は書き換えない）
  const { fake, filePath } = await setup([
    issue(1, '設計レビュー', YAMADA),
    issue(2, '試験データ作成', SATO, IN_PROGRESS),
    issue(3, '備品発注', null),
    issue(4, '他チームの仕事', 99),
    issue(5, '終わった仕事', YAMADA, CLOSED),
  ]);
  const page = await openBoard(browser, PORT_A, filePath);
  await drawBoard(page);

  const summary = await sync(page);
  expect(summary).toMatch(/Redmine から取り込む\s*4 件/);
  const placed = Object.fromEntries((await tasksOf(page)).map((t) => [t.redmineId, `${t.member}:${t.column}:${t.backgroundColor}`]));
  expect(placed).toEqual({
    1: `yamada:todo:${COLOR.yamada}`,
    2: `sato:wip:${COLOR.sato}`,
    3: `null:new:${COLOR.common}`,
    4: `null:new:${COLOR.common}`,
  });
  await expect(page.getByLabel('WIP ボード')).toContainText('佐藤WIP 1/2');

  // もう一度同期しても増えない
  expect(await sync(page)).toContain('新しいチケットはありません');
  expect(await visibleTaskIds(page)).toEqual(['wip-redmine-1', 'wip-redmine-2', 'wip-redmine-3', 'wip-redmine-4']);
  expect(fake.writes).toEqual([]); // 他チームの人の担当を外したりしない

  // 手動保存でファイルにも残る
  await page.keyboard.press('ControlOrMeta+s');
  await expect
    .poll(async () => (await loadFromDisk(filePath)).elements.filter((e) => e.id.startsWith('wip-redmine-') && !e.isDeleted).map((e) => e.id).sort())
    .toEqual([
      'wip-redmine-1', 'wip-redmine-1-text', 'wip-redmine-2', 'wip-redmine-2-text',
      'wip-redmine-3', 'wip-redmine-3-text', 'wip-redmine-4', 'wip-redmine-4-text',
    ]);
});

test('2. Shift + N はタスクを 1 枚だけ作って段の色で塗る。N はメモ。メモを選んで Shift + N でタスクに変わる', async ({ browser }) => {
  const { filePath } = await setup([]);
  const page = await openBoard(browser, PORT_A, filePath);
  await drawBoard(page);

  const count = () => page.evaluate(() => (window as any).__EXCALIDRAW_API__.getSceneElements().length);
  const before = await count();
  const satoPool = await pointInCell(page, 'sato', 'pool');
  await page.mouse.move(satoPool.x, satoPool.y);
  await page.keyboard.press('Shift+N');
  await expect.poll(count).toBe(before + 2); // タスクの四角と文字だけ（ふつうの付箋は作らない）
  const [task] = await tasksOf(page);
  expect(task).toMatchObject({ redmineId: null, member: 'sato', column: 'pool', backgroundColor: COLOR.sato, strokeStyle: 'dashed' });
  expect(task.text.startsWith('未登録')).toBe(true);

  // N はメモ（タスクではない）
  await page.keyboard.press('Escape');
  const yamadaPool = await pointInCell(page, 'yamada', 'pool');
  await page.mouse.move(yamadaPool.x, yamadaPool.y);
  await page.keyboard.press('n');
  await expect.poll(count).toBe(before + 4);
  expect(await tasksOf(page)).toHaveLength(1);

  // N の直後は付箋の文字が選ばれている。そのまま Shift + N でタスクに変える
  await page.keyboard.press('Shift+N');
  await expect.poll(async () => (await tasksOf(page)).length).toBe(2);
  const converted = (await tasksOf(page)).find((t) => t.member === 'yamada')!;
  expect(converted.originalText).toBe('未登録\nメモを入力');
  expect(converted.backgroundColor).toBe(COLOR.yamada);
});

test('3. 段・列を移して同期すると担当者・ステータスを書き戻し、Redmine 側の変更はボードに反映する。両方ならボード優先', async ({ browser }) => {
  const { fake, filePath } = await setup([
    issue(1, '設計レビュー', YAMADA),
    issue(2, '試験データ作成', SATO),
    issue(3, '部品表の更新', SATO),
  ]);
  const page = await openBoard(browser, PORT_A, filePath);
  await drawBoard(page);
  await sync(page);

  await dragTaskTo(page, 'wip-redmine-1', 'sato', 'todo');
  await expect.poll(async () => (await taskOf(page, 1)).backgroundColor).toBe(COLOR.sato); // その場で塗り直す
  await dragTaskTo(page, 'wip-redmine-2', 'sato', 'wip');
  fake.change(3, { assigneeId: YAMADA }); // Redmine 側で担当を変えた
  fake.change(2, { statusId: FEEDBACK }); // Redmine 側でもステータスを変えた（ボードと食い違う）

  const summary = await sync(page);
  expect(summary).toContain('#1 設計レビュー：担当 山田 → 佐藤');
  expect(summary).toContain('#2 試験データ作成：状態 ToDo → WIP（進行中）');
  expect(summary).toContain('#3 部品表の更新：Redmine で担当が 山田 に変わりました');

  expect(fake.writes).toEqual([
    { id: 1, issue: { assigned_to_id: SATO } },
    { id: 2, issue: { status_id: IN_PROGRESS } },
  ]);
  expect(fake.issues.get(2)!.statusId).toBe(IN_PROGRESS); // ボードを優先
  await expect.poll(async () => {
    const t = await taskOf(page, 3);
    return `${t.member}:${t.column}:${t.backgroundColor}`;
  }).toBe(`yamada:todo:${COLOR.yamada}`);
  expect((await taskOf(page, 2)).column).toBe('wip');

  // そろった後は、もう書き戻すものも反映するものもない
  const again = await sync(page);
  expect(again).toMatch(/Redmine へ書き戻す\s*0 件/);
  expect(again).toMatch(/Redmine の変更をボードに反映\s*0 件/);
  expect(fake.writes).toHaveLength(2);
});

test('4. 手で長い件名を入力すると付箋が文字に合わせて伸び、同期で件名がそのまま書き戻る', async ({ browser }) => {
  const { fake, filePath } = await setup([issue(1, '短い件名', YAMADA)]);
  const page = await openBoard(browser, PORT_A, filePath);
  await drawBoard(page);
  await sync(page);

  const longSubject = '部品表の更新と関連する図面一式の改訂および客先への説明資料の作成を来週の打合せまでに終える';
  await retypeTask(page, 'wip-redmine-1', `#1\n${longSubject}`);
  const task = await taskOf(page, 1);
  expect(task.text.split('\n').length).toBeGreaterThan(2); // Excalidraw が付箋の幅で折り返した
  expect(task.originalText).toBe(`#1\n${longSubject}`);
  expect(task.height).toBeGreaterThan(90);
  expect(task.textY + task.textHeight).toBeLessThanOrEqual(task.y + task.height);

  await sync(page);
  // 折り返しの改行や空白が混ざらず、入力したとおりに書き戻る
  expect(fake.writes).toEqual([{ id: 1, issue: { subject: longSubject } }]);
});

test('5. Redmine の長い題名を取り込むと付箋が伸び、同じ列の次の付箋と重ならない。題名の変更でも伸びる', async ({ browser }) => {
  const longSubject = '客先への説明資料の作成と関係部署への事前確認および社内レビューの日程調整を行う';
  const { fake, filePath } = await setup([issue(1, longSubject, YAMADA), issue(2, '短い', YAMADA)]);
  const page = await openBoard(browser, PORT_A, filePath);
  await drawBoard(page);
  await sync(page);

  const first = await taskOf(page, 1);
  const second = await taskOf(page, 2);
  expect(first.height).toBeGreaterThan(90);
  expect(first.textY + first.textHeight).toBeLessThanOrEqual(first.y + first.height);
  expect(second.y).toBeGreaterThanOrEqual(first.y + first.height);
  expect(second.height).toBe(90);

  fake.change(2, { subject: longSubject });
  expect(await sync(page)).toContain('Redmine で題名が');
  const grown = await taskOf(page, 2);
  expect(grown.originalText).toBe(`#2 ・ チーム\n${longSubject}`);
  expect(grown.height).toBeGreaterThan(90);
  expect(grown.textY + grown.textHeight).toBeLessThanOrEqual(grown.y + grown.height);
});

test('6. ペンディングに移して待ちの理由を書くと、ステータスと注記を書き戻す。同じ理由は 2 回書かない', async ({ browser }) => {
  const { fake, filePath } = await setup([issue(1, '治具の手配', SATO)]);
  const page = await openBoard(browser, PORT_A, filePath);
  await drawBoard(page);
  await sync(page);

  await dragTaskTo(page, 'wip-redmine-1', 'sato', 'pending', 0.5);
  await retypeTask(page, 'wip-redmine-1', '#1\n治具の手配\n待ち: 業者の見積り');
  await sync(page);
  expect(fake.writes).toEqual([{ id: 1, issue: { status_id: FEEDBACK, notes: '待ち: 業者の見積り' } }]);

  await sync(page);
  expect(fake.writes).toHaveLength(1);
});

test('7. コピーしたタスクは未登録になり、リンクが外れる。元の付箋はそのまま', async ({ browser }) => {
  const { filePath } = await setup([issue(1, '設計レビュー', YAMADA)]);
  const page = await openBoard(browser, PORT_A, filePath);
  await drawBoard(page);
  await sync(page);

  await deselect(page);
  const center = await taskCenter(page, 'wip-redmine-1');
  await page.mouse.click(center.x, center.y);
  await page.keyboard.press('ControlOrMeta+d');
  await expect.poll(async () => (await tasksOf(page)).length).toBe(2);
  await expect.poll(async () => (await tasksOf(page)).find((t) => t.id !== 'wip-redmine-1')?.redmineId).toBeNull();

  const copy = (await tasksOf(page)).find((t) => t.id !== 'wip-redmine-1')!;
  expect(copy).toMatchObject({ link: null, strokeStyle: 'dashed', originalText: '未登録\n設計レビュー' });
  expect(copy.synced).toBeUndefined();
  const original = await taskOf(page, 1);
  expect(original).toMatchObject({ link: expect.stringContaining('/issues/1'), strokeStyle: 'solid', originalText: '#1 ・ チーム\n設計レビュー' });
  // ToDo の列でコピーした未登録のタスクは、同期で登録の対象になる（第 3 段階）
  expect(await sync(page, false)).toMatch(/Redmine に登録する\s*1 件/);
});

test('8. 書き戻しが 1 件失敗しても、ほかは書き戻して理由を出す。失敗した付箋は次の同期でやり直す', async ({ browser }) => {
  const { fake, filePath } = await setup([issue(1, '設計レビュー', YAMADA), issue(2, '試験データ作成', YAMADA)]);
  const page = await openBoard(browser, PORT_A, filePath);
  await drawBoard(page);
  await sync(page);

  fake.reject.add(1);
  await dragTaskTo(page, 'wip-redmine-1', 'yamada', 'wip');
  await dragTaskTo(page, 'wip-redmine-2', 'yamada', 'wip', 0.4);
  await sync(page);

  expect(await panelMessage(page)).toContain('#1 Redmine に受け付けてもらえません（422）: ステータス は不正な値です');
  expect(fake.writes).toEqual([{ id: 2, issue: { status_id: IN_PROGRESS } }]);
  expect(fake.issues.get(1)!.statusId).toBe(NEW);
  expect((await taskOf(page, 1)).synced).toMatchObject({ column: 'todo', statusName: '新規' }); // 同期時点の値は変えない

  fake.reject.delete(1);
  expect(await sync(page)).toContain('#1 設計レビュー：状態 ToDo → WIP（進行中）');
  expect(fake.issues.get(1)!.statusId).toBe(IN_PROGRESS);
});

test('8b. Redmine がワークフローで黙って無視した変更は失敗として知らせ、付箋は動かしたまま次の同期でやり直す（戻さない）', async ({ browser }) => {
  const { fake, filePath } = await setup([issue(1, '設計レビュー', SATO, IN_PROGRESS)]);
  const page = await openBoard(browser, PORT_A, filePath);
  await drawBoard(page);
  await sync(page);
  expect(await taskOf(page, 1)).toMatchObject({ member: 'sato', column: 'wip' });

  // 開発者は 進行中 → 新規 にできない Redmine（204 を返すが変わらない）
  fake.ignoreStatus.add(1);
  await dragTaskTo(page, 'wip-redmine-1', 'sato', 'todo');
  await sync(page);
  expect(await panelMessage(page)).toContain('#1 ステータスを「新規」にできませんでした（Redmine では「進行中」のまま）');
  expect(await panelMessage(page)).toContain('権限のある人（管理者など）が同期すると反映されます');
  expect(fake.issues.get(1)!.statusId).toBe(IN_PROGRESS);
  expect(await taskOf(page, 1)).toMatchObject({ column: 'todo', synced: expect.objectContaining({ column: 'wip', statusName: '進行中' }) });
  // ボードの上で、どの付箋が反映できなかったか分かる。選ぶと理由が出る
  const mark = page.getByTestId('wip-mark-syncError-wip-redmine-1');
  await expect(mark.locator('.wip-view__mark-frame')).toBeVisible(); // まとめ役は大きさ 0 なので枠で見る
  await expect(mark).toContainText('Redmine に反映できず');
  // ボード全体を見ている（縮小している）ときも、札の字は画面で 12 ピクセル以上
  const labelPx = await mark.locator('.wip-view__mark-label').evaluate((el) => el.getBoundingClientRect().height);
  expect(labelPx).toBeGreaterThanOrEqual(12);
  expect(await mark.locator('.wip-view__mark-label').evaluate((el) => getComputedStyle(el).backgroundColor)).toBe('rgb(194, 37, 92)');
  const center = await taskCenter(page, 'wip-redmine-1');
  await page.mouse.click(center.x, center.y);
  await expect(page.locator('.wip-panel__sync-error')).toContainText('ステータスを「新規」にできませんでした');
  await deselect(page);

  // 次の同期でも付箋を WIP に戻さず、書き戻しをやり直す（権限のある人が同期すれば通る）
  expect(await sync(page)).toContain('#1 設計レビュー：状態 WIP → ToDo（新規）');
  expect(await taskOf(page, 1)).toMatchObject({ column: 'todo' });
  await expect(mark.locator('.wip-view__mark-frame')).toBeVisible();
  fake.ignoreStatus.delete(1);
  await sync(page);
  expect(fake.issues.get(1)!.statusId).toBe(NEW);
  expect((await taskOf(page, 1)).synced).toMatchObject({ column: 'todo', statusName: '新規' });
  await expect(mark).toHaveCount(0); // 反映できたら印は消える
});

test('9. 2 人が同時に同期しても、付箋は 1 枚ずつで、両方の画面とファイルがそろう', async ({ browser }) => {
  const { filePath } = await setup([issue(1, '設計レビュー', YAMADA), issue(2, '試験データ作成', SATO), issue(3, '備品発注', null)]);
  const a = await openBoard(browser, PORT_A, filePath);
  await drawBoard(a);
  await a.keyboard.press('ControlOrMeta+s');
  const b = await openBoard(browser, PORT_B, filePath);
  await expect.poll(() => b.getByRole('button', { name: 'ボードを描く' }).count()).toBe(0); // 枠が B にも届いた

  await Promise.all([sync(a), sync(b)]);

  const expected = ['wip-redmine-1', 'wip-redmine-2', 'wip-redmine-3'];
  const shape = async (page: Page) => (await tasksOf(page)).map((t) => `${t.id}:${t.member}:${t.column}:${t.originalText}`);
  await expect.poll(() => visibleTaskIds(a), { timeout: SAVE_DELAY_MS * 3 }).toEqual(expected);
  await expect.poll(() => visibleTaskIds(b), { timeout: SAVE_DELAY_MS * 3 }).toEqual(expected);
  await expect.poll(async () => JSON.stringify(await shape(a)), { timeout: SAVE_DELAY_MS * 3 }).toBe(JSON.stringify(await shape(b)));
  // 付箋の文字もそれぞれ 1 つずつ
  const texts = await a.evaluate(() =>
    (window as any).__EXCALIDRAW_API__.getSceneElements().filter((el: any) => el.containerId?.startsWith('wip-redmine-')).map((el: any) => el.containerId).sort(),
  );
  expect(texts).toEqual(expected);
  await a.waitForTimeout(SAVE_DELAY_MS + EXTERNAL_CHECK_INTERVAL_MS);
  const onDisk = (await loadFromDisk(filePath)).elements.filter((e) => e.id.startsWith('wip-redmine-') && !e.isDeleted && e.type === 'rectangle');
  expect(onDisk.map((e) => e.id).sort()).toEqual(expected);
});

test('10. 段の高さ・列の幅を変えると下・右が中身ごと動き、もう 1 人の画面にも伝わる', async ({ browser }) => {
  const { filePath } = await setup([issue(1, '試験データ作成', SATO), issue(2, '品質の確認', SATO, FEEDBACK)]);
  const a = await openBoard(browser, PORT_A, filePath);
  await drawBoard(a);
  await sync(a);
  await a.keyboard.press('ControlOrMeta+s');
  const b = await openBoard(browser, PORT_B, filePath);
  await expect.poll(async () => (await tasksOf(b)).length).toBe(2);

  const before1 = await taskOf(a, 1);
  const before2 = await taskOf(a, 2);
  const commonBefore = await commonArea(a);
  await a.getByRole('button', { name: '枠の大きさを変える' }).click();
  await a.getByRole('button', { name: '山田の段の高さを高くする' }).click();
  await a.getByRole('button', { name: 'ToDoの列の幅を広くする' }).click();

  const after1 = await taskOf(a, 1);
  const after2 = await taskOf(a, 2);
  expect(after1.y).toBe(before1.y + 120); // 下の段（佐藤）が中身ごと下がる
  expect(after1.x).toBe(before1.x); // 広げた列の中身は動かない
  expect(after2.x).toBe(before2.x + 80); // 右の列（ペンディング）は右へ
  expect(`${after1.member}:${after1.column}`).toBe('sato:todo');
  expect(await commonArea(a)).toEqual(commonBefore); // 左の共通の領域は変わらない

  await a.keyboard.press('ControlOrMeta+s');
  await expect.poll(async () => (await taskOf(b, 1)).y).toBe(after1.y);
  await expect.poll(async () => (await taskOf(b, 2)).x).toBe(after2.x);
});

test('17c. 設定画面で、ユニットの領域に出す親のトラッカーを Redmine の一覧から複数選べる。同期の対象にないものは知らせる', async ({ browser }) => {
  const { filePath } = await setup([]);
  const page = await openBoard(browser, PORT_A, filePath);
  await drawBoard(page);

  await page.getByLabel('WIP ボード').getByRole('button', { name: '設定', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'WIP ボードの設定' });
  const units = dialog.getByRole('group', { name: /ユニットの領域に出す親のトラッカー/ });
  // Redmine の一覧（バグ・タスク）の後ろに、既定で選んである「ユニット」（この Redmine には無い）
  await expect(units.getByRole('checkbox')).toHaveCount(3);
  await expect(units.getByLabel('ユニット', { exact: false })).toBeChecked();
  await expect(units).toContainText('ユニット（Redmine にありません）');
  await units.getByLabel('タスク', { exact: true }).check();
  // バグは同期の対象に入っていないので、選ぶと知らせる
  await units.getByLabel('バグ', { exact: true }).check();
  await expect(units).toContainText('バグ は同期の対象に入っていない');
  await units.getByLabel('バグ', { exact: true }).uncheck();
  await expect(units).not.toContainText('同期の対象に入っていない');
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect(dialog).toBeHidden();

  const saved = JSON.parse(fs.readFileSync(wipConfigPath(filePath), 'utf-8'));
  expect(saved.redmine.unitTrackers).toEqual(['タスク', 'ユニット']); // Redmine の並び、一覧に無いものは後ろ
});

test('17d. ボードにあるチケットに Redmine で子ができたら、親は動かさず、同じ人の段なら子の列の親のすぐ下の高さに置く', async ({ browser }) => {
  const { fake, filePath } = await setup([issue(1, '親の仕事', YAMADA), issue(2, '下の仕事', YAMADA)]);
  const page = await openBoard(browser, PORT_A, filePath);
  await drawBoard(page);
  await sync(page);
  const before = Object.fromEntries((await tasksOf(page)).map((t) => [t.redmineId, t]));

  // Redmine で 1 に子ができた（9 は同じ山田・同じ新規、10 は山田の進行中、11 は佐藤）
  fake.issues.set(9, { ...issue(9, '子A', YAMADA), parentId: 1 });
  fake.issues.set(10, { ...issue(10, '子B', YAMADA, IN_PROGRESS), parentId: 1 });
  fake.issues.set(11, { ...issue(11, '子C', SATO), parentId: 1 });
  await sync(page);
  const after = Object.fromEntries((await tasksOf(page)).map((t) => [t.redmineId, t]));

  expect([after[1].member, after[1].column, after[1].x, after[1].y]).toEqual([before[1].member, before[1].column, before[1].x, before[1].y]);
  expect([after[9].member, after[9].column, after[9].x]).toEqual(['yamada', 'todo', before[1].x]);
  expect(after[9].y).toBeGreaterThan(before[1].y);
  expect(after[9].y).toBeLessThan(after[2].y); // 下の付箋はずらす
  expect([after[10].member, after[10].column]).toEqual(['yamada', 'wip']);
  expect(after[10].y).toBe(after[9].y); // 子のステータスの列で、親のすぐ下の高さ
  expect([after[11].member, after[11].column]).toEqual(['sato', 'todo']); // 担当が違えば担当の人の段
  expect(fake.writes).toEqual([]); // ステータス・担当を書き換えない
});

test('17e. 設定画面は Esc で閉じる（閉じるボタンと同じく保存しない）。候補・API キーの画面が開いていれば、そちらだけ閉じる', async ({ browser }) => {
  const { filePath } = await setup([]);
  const page = await openBoard(browser, PORT_A, filePath);
  await drawBoard(page);
  const saved = fs.readFileSync(wipConfigPath(filePath), 'utf-8');
  const openSettings = async () => {
    await page.getByLabel('WIP ボード').getByRole('button', { name: '設定', exact: true }).click();
    return page.getByRole('dialog', { name: 'WIP ボードの設定' });
  };

  // 開いてすぐ（どこにも触らず）Esc で閉じる。書き換えた所は保存しない
  let dialog = await openSettings();
  await dialog.getByRole('button', { name: '人を足す' }).click();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
  expect(fs.readFileSync(wipConfigPath(filePath), 'utf-8')).toBe(saved);

  // ユーザーの検索の入力中の Esc は、入力を元に戻すだけ（画面は閉じない）。もう一度で閉じる
  dialog = await openSettings();
  const search = dialog.locator('.wip-settings__members tbody tr').nth(0).getByLabel('Redmine のユーザーを名前で検索');
  await search.fill('99');
  await search.press('Escape');
  await expect(dialog).toBeVisible();
  await expect(search).toHaveValue('山田（#5）');
  await search.press('Escape');
  await expect(dialog).toBeHidden();

  // API キーの画面が上にあれば、Esc はそちらだけ閉じる
  dialog = await openSettings();
  await dialog.getByRole('button', { name: /API キーを(設定|変更)/ }).click();
  const apiKey = page.getByRole('dialog', { name: 'API キーを設定' });
  await expect(apiKey).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(apiKey).toBeHidden();
  await expect(dialog).toBeVisible();
  await page.keyboard.press('Escape');
  await expect(dialog).toBeHidden();
});

test('12. 左の共通の領域はマウスで広げられ、広げた所も共通の扱い。担当者なしのチケットは広げた幅に並ぶ', async ({ browser }) => {
  const { filePath } = await setup([1, 2, 3, 4].map((id) => issue(id, `備品発注${id}`, null)));
  const page = await openBoard(browser, PORT_A, filePath);
  await drawBoard(page);
  const before = await commonArea(page);
  expect(before.locked).toBe(false);
  // 共通の領域は人の段の左にある
  expect((await toViewport(page, before.x + before.width, 0)).x).toBeLessThan((await pointInCell(page, 'yamada', 'pool', 0, 0.5)).x);

  // 選ぶと画面の左に書式のパネルが出て左辺のつまみに重なるので、図面を右へずらしてから、
  // 枠の線をクリックして選び、左上の角のつまみを左へドラッグする
  await deselect(page);
  await page.mouse.move(640, 400);
  await page.mouse.wheel(-500, 0);
  await page.waitForTimeout(300);
  const edge = await toViewport(page, before.x, before.y + before.height / 2);
  await page.mouse.click(edge.x, edge.y);
  await expect.poll(() => page.evaluate(() => Object.keys((window as any).__EXCALIDRAW_API__.getAppState().selectedElementIds))).toEqual(['wip-cell-common-new']);
  const corner = await toViewport(page, before.x, before.y);
  await page.mouse.move(corner.x - 6, corner.y - 6);
  await page.mouse.down();
  await page.mouse.move(corner.x - 150, corner.y - 6, { steps: 6 });
  await page.mouse.move(corner.x - 300, corner.y - 6, { steps: 6 });
  await page.mouse.up();
  await deselect(page);
  const after = await commonArea(page);
  expect(after.width).toBeGreaterThan(before.width + 500);
  expect(after.x + after.width).toBeCloseTo(before.x + before.width, 0); // 右端（人の段の側）は動かない

  await sync(page);
  const tasks = await tasksOf(page);
  expect(tasks.map((t) => `${t.member}:${t.column}`)).toEqual(Array(4).fill('null:new'));
  expect(new Set(tasks.map((t) => t.y)).size).toBe(1); // 広げた幅に 4 枚が 1 行で並ぶ
  expect(Math.min(...tasks.map((t) => t.x))).toBeLessThan(before.x); // 広げた所にも置く
});

test('13. タスク以外のメモ（付箋・図形・文字）はどこに書いても同期で変わらず、Redmine にも送らない', async ({ browser }) => {
  const { fake, filePath } = await setup([issue(1, '設計レビュー', YAMADA), issue(2, '試験データ作成', SATO)]);
  const page = await openBoard(browser, PORT_A, filePath);
  await drawBoard(page);
  await sync(page);

  // 段・列の中にメモを書く（すべて実際のキーボードとマウス）
  await deselect(page);
  const satoTodo = await pointInCell(page, 'sato', 'todo', 0.5, 0.85);
  await page.mouse.move(satoTodo.x, satoTodo.y);
  await page.keyboard.press('n'); // ふつうの付箋（メモ）
  await deselect(page);
  const wip = await pointInCell(page, 'yamada', 'wip', 0.2, 0.3);
  const wipEnd = await pointInCell(page, 'yamada', 'wip', 0.8, 0.6);
  await drawRectangle(page, wip.x, wip.y, wipEnd.x, wipEnd.y); // WIP 列の中の四角
  const pending = await pointInCell(page, 'sato', 'pending', 0.2, 0.2);
  const pendingEnd = await pointInCell(page, 'sato', 'pending', 0.7, 0.5);
  await drawEllipse(page, pending.x, pending.y, pendingEnd.x, pendingEnd.y);
  const done = await pointInCell(page, 'sato', 'done', 0.2, 0.6); // 右上のパネルに隠れない所
  await page.keyboard.press('t');
  await page.mouse.click(done.x, done.y);
  await expect(page.locator('textarea.excalidraw-wysiwyg')).toBeVisible(); // 入力欄が開いてから打つ
  await page.keyboard.type('朝会メモ: 来週は出張');
  await page.keyboard.press('Escape');
  await deselect(page);
  await page.waitForTimeout(800); // 付箋の文字の大きさの調整などが落ち着くまで

  const memosOf = () =>
    page.evaluate(() =>
      (window as any).__EXCALIDRAW_API__
        .getSceneElements()
        .filter((el: any) => !el.customData?.wip && !(el.containerId ?? '').startsWith('wip-'))
        .map((el: any) => ({
          id: el.id, type: el.type, x: el.x, y: el.y, width: el.width, height: el.height,
          version: el.version, backgroundColor: el.backgroundColor, text: el.text ?? null,
        }))
        .sort((a: any, b: any) => a.id.localeCompare(b.id)),
    );
  const memos = await memosOf();
  expect(memos.map((m: any) => m.type).sort()).toEqual(['ellipse', 'rectangle', 'rectangle', 'text', 'text']);
  expect(memos.some((m: any) => m.text === '朝会メモ: 来週は出張')).toBe(true);
  // 書いたときの色のまま（段の中にあっても、その人の色に塗り直さない）
  expect(memos.filter((m: any) => m.type === 'rectangle').map((m: any) => m.backgroundColor).sort()).toEqual(['#fef3bd', 'transparent']);
  expect(memos.find((m: any) => m.type === 'ellipse').backgroundColor).toBe('transparent');
  await expect(page.getByLabel('WIP ボード')).toContainText('山田WIP 0/2'); // WIP 列の四角は数えない

  // タスクを動かし、Redmine 側でも変えてから同期する
  await dragTaskTo(page, 'wip-redmine-1', 'yamada', 'pending', 0.8);
  fake.change(2, { subject: '試験データ作成（再）' });
  const summary = await sync(page);
  expect(summary).not.toContain('メモ');
  expect(summary).not.toContain('未登録のタスク');

  expect(await memosOf()).toEqual(memos); // メモは位置・大きさ・色・文字・版のどれも変わらない
  expect(fake.writes).toEqual([{ id: 1, issue: { status_id: FEEDBACK } }]); // Redmine に送るのはタスクの分だけ
  await expect(page.getByLabel('WIP ボード')).toContainText('山田WIP 0/2');
});

test('14. 未登録のタスクは置いた所で登録する（人の段（「誰でもできる」も）→ その人の担当、共通の領域 → 担当者なし）', async ({ browser }) => {
  const { fake, filePath } = await setup([]);
  const page = await openBoard(browser, PORT_A, filePath);
  await drawBoard(page);

  const satoTask = await createTaskAt(page, 'sato', 'wip', '手順書の誤記修正');
  const commonTask = await createTaskAt(page, null, 'new', '備品発注', 0.3);
  const poolTask = await createTaskAt(page, 'yamada', 'pool', 'だれかがやる');

  // 佐藤のタスクを選んで、登録先のプロジェクトを選ぶ
  const center = await taskCenter(page, satoTask);
  await page.mouse.click(center.x, center.y);
  await expect(page.getByLabel('選んでいるタスク')).toHaveAttribute('data-task-id', satoTask);
  await page.getByLabel('登録先のプロジェクト').selectOption('quality');
  // 選んだプロジェクトが付箋に記録される
  await expect.poll(() => page.evaluate((id) => (window as any).__EXCALIDRAW_API__
    .getSceneElements().find((el: any) => el.id === id)?.customData?.wip?.project, satoTask)).toBe('quality');
  await deselect(page);

  const summary = await sync(page);
  expect(summary).toMatch(/Redmine に登録する\s*3 件/);
  expect(fake.created).toEqual([
    { project_id: 'quality', subject: '手順書の誤記修正', assigned_to_id: SATO, status_id: IN_PROGRESS },
    { project_id: 'team', subject: '備品発注' },
    // 「誰でもできる」はその人の担当で、ステータスは Redmine の既定
    { project_id: 'team', subject: 'だれかがやる', assigned_to_id: YAMADA },
  ]);

  // 同じ場所にチケット番号の付箋が置かれ、元の付箋は消える
  const tasks = await tasksOf(page);
  expect(tasks.map((t) => t.id).sort()).toEqual(['wip-redmine-1001', 'wip-redmine-1002', 'wip-redmine-1003']);
  expect(await taskOf(page, 1001)).toMatchObject({ member: 'sato', column: 'wip', strokeStyle: 'solid', originalText: '#1001 ・ チーム\n手順書の誤記修正' });
  expect((await taskOf(page, 1001)).link).toContain('/issues/1001');
  expect(await taskOf(page, 1002)).toMatchObject({ member: null, column: 'new' });
  expect(await taskOf(page, 1003)).toMatchObject({ member: 'yamada', column: 'pool', strokeStyle: 'solid' });
  expect(tasks.some((t) => t.id === commonTask || t.id === poolTask)).toBe(false);

  // 同期の直後にすぐ保存する（自動保存の 10 秒を待たない）
  await expect
    .poll(async () => visibleIds(((await loadFromDisk(filePath)).elements).filter((el: any) => el.customData?.wip?.kind === 'task')), {
      timeout: SAVE_DELAY_MS / 2,
    })
    .toEqual(['wip-redmine-1001', 'wip-redmine-1002', 'wip-redmine-1003']);

  // 次の同期では登録し直さない。「誰でもできる」に置いたまま（新規のステータスでも ToDo へ動かさない）
  expect(await sync(page)).toMatch(/Redmine に登録する\s*0 件/);
  expect(fake.created).toHaveLength(3);
  expect(await taskOf(page, 1003)).toMatchObject({ member: 'yamada', column: 'pool' });
});

test('14b. 作成時にステータスを無視する Redmine でも、置いた列のステータスにそろえる。断られたら理由を出し、次の同期でやり直す', async ({ browser }) => {
  const { fake, filePath } = await setup([]);
  fake.ignoreStatusOnCreate = true;
  const page = await openBoard(browser, PORT_A, filePath);
  await drawBoard(page);

  await createTaskAt(page, 'sato', 'wip', '治具の手配');
  await sync(page);
  expect(fake.issues.get(1001)!.statusId).toBe(IN_PROGRESS); // 作った後の変更で進行中にした
  expect(await taskOf(page, 1001)).toMatchObject({ member: 'sato', column: 'wip' });

  // ワークフローで断られる（チケットはできる）→ 理由を出し、付箋は置いた列のまま
  await createTaskAt(page, 'sato', 'wip', '検査治具', 0.8);
  fake.reject.add(1002);
  await sync(page);
  expect(fake.issues.get(1002)!.statusId).toBe(NEW);
  await expect(page.locator('.wip-panel__message')).toContainText('#1002 は「進行中」にできず「新規」で登録しました');
  expect(await taskOf(page, 1002)).toMatchObject({ member: 'sato', column: 'wip' });

  // 次の同期で書き戻しをやり直す（黙ってずれたままにしない）
  fake.reject.delete(1002);
  expect(await sync(page)).toMatch(/#1002 検査治具：状態 ToDo → WIP（進行中）/);
  expect(fake.issues.get(1002)!.statusId).toBe(IN_PROGRESS);
  expect(fake.created).toHaveLength(2);
});

test('15. 2 人が同時に同期しても、未登録のタスクは 1 件しか登録されない', async ({ browser }) => {
  const { fake, filePath } = await setup([]);
  const a = await openBoard(browser, PORT_A, filePath);
  await drawBoard(a);
  const draftId = await createTaskAt(a, 'sato', 'todo', '治具の手配');
  await a.keyboard.press('ControlOrMeta+s');
  const b = await openBoard(browser, PORT_B, filePath);
  await expect.poll(async () => (await tasksOf(b)).map((t) => t.id)).toEqual([draftId]);

  await Promise.all([sync(a), sync(b)]);

  expect(fake.created).toHaveLength(1);
  const id = Number(String(Array.from(fake.issues.keys())[0]));
  for (const page of [a, b]) {
    await expect.poll(async () => (await tasksOf(page)).map((t) => t.id), { timeout: SAVE_DELAY_MS * 3 }).toEqual([`wip-redmine-${id}`]);
  }
});

test('16. Done に入って設定の日数がたったタスクは同期でボードから消す。メモは残り、取り込みでも戻らない', async ({ browser }) => {
  const { fake, filePath } = await setup([issue(1, '設計レビュー', YAMADA), issue(2, '試験データ作成', YAMADA)], { doneRetentionDays: 0 });
  const page = await openBoard(browser, PORT_A, filePath);
  await drawBoard(page);
  await sync(page);

  await dragTaskTo(page, 'wip-redmine-1', 'yamada', 'done', 0.3);
  await expect.poll(async () => typeof (await tasksOf(page)).find((t) => t.redmineId === 1)).toBe('object');
  // Done に入った日時が付く
  await expect.poll(() => page.evaluate(() => (window as any).__EXCALIDRAW_API__
    .getSceneElements().find((el: any) => el.id === 'wip-redmine-1').customData.wip.doneAt)).toBeGreaterThan(0);
  const memoAt = await pointInCell(page, 'yamada', 'done', 0.5, 0.8);
  await page.mouse.move(memoAt.x, memoAt.y);
  await page.keyboard.press('n');
  await deselect(page);

  const summary = await sync(page);
  expect(summary).toMatch(/ボードから消す（Done から 0 日）\s*1 件/);
  expect(fake.issues.get(1)!.statusId).toBe(CLOSED); // 終了を書き戻してから消す
  expect((await tasksOf(page)).map((t) => t.redmineId)).toEqual([2]);
  const memos = await page.evaluate(() =>
    (window as any).__EXCALIDRAW_API__.getSceneElements().filter((el: any) => el.type === 'rectangle' && !el.customData?.wip).length);
  expect(memos).toBe(1);

  // 終了したチケットは取り込みでも戻らない
  expect(await sync(page)).toContain('新しいチケットはありません');
  expect((await tasksOf(page)).map((t) => t.redmineId)).toEqual([2]);
});

test('17. 設定画面で人を足して保存し、段を足せる。接続テストの結果が見える', async ({ browser }) => {
  const { filePath } = await setup([]);
  const page = await openBoard(browser, PORT_A, filePath);
  await drawBoard(page);

  await page.getByLabel('WIP ボード').getByRole('button', { name: '設定', exact: true }).click();
  const dialog = page.getByRole('dialog', { name: 'WIP ボードの設定' });
  await dialog.getByRole('button', { name: '接続テスト（この PC の API キーで、読み取りだけ）' }).click();
  await expect(dialog.locator('.wip-settings__check')).toContainText('[OK] 接続と API キー: yamada');

  // Redmine のユーザーは、名前で検索して選ぶとユーザー ID が入る（候補は取り込むプロジェクトのメンバー）
  const rows = dialog.locator('.wip-settings__members tbody tr');
  await expect(rows.nth(0).getByLabel('Redmine のユーザーを名前で検索')).toHaveValue('山田（#5）');
  await dialog.getByRole('button', { name: '人を足す' }).click();
  const search = rows.nth(2).getByLabel('Redmine のユーザーを名前で検索');
  await search.fill('鈴');
  await expect(dialog.getByRole('listbox').getByRole('option')).toHaveText(['鈴木（#7）']);
  await search.fill('田中');
  await expect(dialog.getByText('一致する人はいません')).toBeVisible();
  await search.fill('鈴木');
  await dialog.getByRole('option', { name: '鈴木（#7）' }).click();
  await expect(rows.nth(2).getByLabel('Redmine のユーザー ID')).toHaveText('7');
  await expect(search).toHaveValue('鈴木（#7）');
  await expect(rows.nth(2).getByLabel('名前', { exact: true })).toHaveValue('鈴木'); // 名前が空なら Redmine の名前が入る
  // 「名前」の欄で選んでも、名前とユーザー ID の両方が入る
  const name = rows.nth(2).getByLabel('名前', { exact: true });
  await name.fill('佐');
  await expect(dialog.getByRole('listbox', { name: '名前の候補' }).getByRole('option')).toHaveText(['佐藤（#6）']);
  await name.press('Enter');
  await expect(name).toHaveValue('佐藤');
  await expect(rows.nth(2).getByLabel('Redmine のユーザー ID')).toHaveText('6');
  // 選ばずに書いた名前はそのまま（候補は閉じる）
  await name.fill('すず');
  await expect(dialog.getByText('一致する人はいません（この名前のまま使えます）')).toBeVisible();
  await name.fill('鈴');
  await dialog.getByRole('option', { name: '鈴木（#7）' }).click();
  await expect(name).toHaveValue('鈴木');
  await expect(rows.nth(2).getByLabel('Redmine のユーザー ID')).toHaveText('7');
  await rows.nth(2).getByLabel('ID（key）').fill('suzuki');
  // キーボードでも選べる。メンバーでない人は ID をそのまま入れられ、Esc で元に戻せる
  const sato = rows.nth(1).getByLabel('Redmine のユーザーを名前で検索');
  await sato.fill('99');
  await expect(dialog.getByRole('listbox').getByRole('option')).toHaveText(['ユーザー ID 99 をそのまま使う']);
  await sato.press('Escape');
  await expect(sato).toHaveValue('佐藤（#6）');
  await expect(dialog).toBeVisible();
  const parents = dialog.getByLabel('子チケットのある親（まとめ役）も取り込む', { exact: false });
  await expect(parents).not.toBeChecked();
  await parents.check();
  await dialog.getByRole('button', { name: '保存' }).click();
  await expect(dialog).toBeHidden();

  const saved = JSON.parse(fs.readFileSync(wipConfigPath(filePath), 'utf-8'));
  expect(saved.members.map((m: any) => [m.key, m.name, m.redmineUserId])).toEqual([
    ['yamada', '山田', 5],
    ['sato', '佐藤', 6],
    ['suzuki', '鈴木', 7],
  ]);
  expect(saved.redmine.includeParentIssues).toBe(true);
  expect(JSON.stringify(saved)).not.toContain('e2eRedmineKey2026');

  await expect(page.getByLabel('WIP ボード')).toContainText('段がない人がいます（鈴木）');
  await page.getByRole('button', { name: '段を足す' }).click();
  await expect(page.getByLabel('WIP ボード')).not.toContainText('段がない人');
  const suzukiTodo = await pointInCell(page, 'suzuki', 'todo');
  expect(suzukiTodo.y).toBeGreaterThan((await pointInCell(page, 'sato', 'todo')).y);
});

test('18. 取り込んだ後に付箋を動かして元に戻す（Cmd/Ctrl + Z）と、動かした分だけ戻り、取り込んだ付箋は消えない', async ({ browser }) => {
  const { filePath } = await setup([issue(1, '設計レビュー', YAMADA), issue(2, '試験データ作成', YAMADA)]);
  const page = await openBoard(browser, PORT_A, filePath);
  await drawBoard(page);
  await sync(page);
  expect((await tasksOf(page)).map((t) => t.redmineId)).toEqual([1, 2]);

  await dragTaskTo(page, 'wip-redmine-1', 'yamada', 'wip');
  const presses = await undoUntil(page, async () => (await taskOf(page, 1))?.column === 'todo');
  expect(presses).toBeLessThanOrEqual(2); // 選択を外した操作の分と、動かした分
  await page.waitForTimeout(500);
  expect((await tasksOf(page)).map((t) => t.redmineId)).toEqual([1, 2]);
  expect(await sync(page, false)).toMatch(/Redmine へ書き戻す\s*0 件/);
});

test('19. 段を移したタスクを元に戻すと、色も元の人の色に戻る', async ({ browser }) => {
  const { filePath } = await setup([issue(1, '設計レビュー', YAMADA)]);
  const page = await openBoard(browser, PORT_A, filePath);
  await drawBoard(page);
  await sync(page);

  await dragTaskTo(page, 'wip-redmine-1', 'sato', 'todo');
  await expect.poll(async () => (await taskOf(page, 1)).backgroundColor).toBe(COLOR.sato);
  await undoUntil(page, async () => (await taskOf(page, 1))?.member === 'yamada');
  await expect.poll(async () => `${(await taskOf(page, 1)).member}:${(await taskOf(page, 1)).backgroundColor}`).toBe(`yamada:${COLOR.yamada}`);
  await page.waitForTimeout(800);
  expect((await taskOf(page, 1)).backgroundColor).toBe(COLOR.yamada);
});

test('20. 作って登録したタスクの後で元に戻しても、チケットが二重にできず、付箋も 1 枚のまま', async ({ browser }) => {
  const { fake, filePath } = await setup([]);
  const page = await openBoard(browser, PORT_A, filePath);
  await drawBoard(page);
  await createTaskAt(page, 'sato', 'todo', '治具の手配');
  await sync(page);
  expect(fake.created).toHaveLength(1);
  const id = fake.created.length && Array.from(fake.issues.keys())[0];

  // ボードを描いた操作の手前まで、取り消せるだけ取り消す（ボードの枠が消えたら、やり直しで 1 回分戻して止める）
  const boardGone = async () => (await page.getByRole('button', { name: 'ボードを描く' }).count()) > 0;
  for (let i = 0; i < 6; i += 1) {
    await page.keyboard.press('ControlOrMeta+z');
    await page.waitForTimeout(400);
    if (await boardGone()) {
      await page.keyboard.press('ControlOrMeta+Shift+z');
      await expect.poll(boardGone).toBe(false);
      break;
    }
  }
  await page.waitForTimeout(800);
  await sync(page);
  expect(fake.created).toHaveLength(1);
  const tasks = await tasksOf(page);
  expect(tasks.filter((t) => t.redmineId === id)).toHaveLength(tasks.length ? 1 : 0);
  expect(tasks.filter((t) => t.redmineId === null)).toEqual([]);
});

test('21. 1 人 100 件 × 3 人（300 件）でも、正しい段と列に重ならずに入り、操作が遅くならない', async ({ browser }) => {
  test.setTimeout(240_000);
  const SUZUKI = 7;
  const issues: FakeIssue[] = [];
  for (const [base, user] of [[1000, YAMADA], [2000, SATO], [3000, SUZUKI]] as const) {
    for (let i = 0; i < 100; i += 1) {
      const status = i < 50 ? NEW : i < 75 ? IN_PROGRESS : FEEDBACK;
      issues.push(issue(base + i, `${user === YAMADA ? '山田' : user === SATO ? '佐藤' : '鈴木'}のタスク ${i + 1} 番（打合せ資料の確認など）`, user, status));
    }
  }
  const { filePath } = await setup(issues, {
    members: [
      { key: 'yamada', name: '山田', color: COLOR.yamada, redmineUserId: YAMADA, wipLimit: 2 },
      { key: 'sato', name: '佐藤', color: COLOR.sato, redmineUserId: SATO, wipLimit: 2 },
      { key: 'suzuki', name: '鈴木', color: '#ffd8a8', redmineUserId: SUZUKI, wipLimit: 2 },
    ],
  });
  const a = await openBoard(browser, PORT_A, filePath);
  await drawBoard(a);

  let started = Date.now();
  await sync(a);
  const syncMs = Date.now() - started;
  const tasks = await tasksOf(a);
  expect(tasks).toHaveLength(300);

  // 全部が正しい人の、ステータスに合う列に入っている（下の人の段にはみ出していない）
  const expected = (id: number) => {
    const member = id < 2000 ? 'yamada' : id < 3000 ? 'sato' : 'suzuki';
    const i = id % 1000;
    return `${member}:${i < 50 ? 'todo' : i < 75 ? 'wip' : 'pending'}`;
  };
  expect(tasks.filter((t) => `${t.member}:${t.column}` !== expected(t.redmineId!)).map((t) => t.id)).toEqual([]);
  const overlaps = tasks.filter((t, i) => tasks.some((u, j) => j > i && t.x < u.x + u.width && t.x + t.width > u.x && t.y < u.y + u.height && t.y + t.height > u.y));
  expect(overlaps.map((t) => t.id)).toEqual([]);
  expect(tasks.every((t) => t.textY + t.textHeight <= t.y + t.height)).toBe(true);

  // 縦に長くなりすぎない: 段は付箋 12 枚分ほどの高さに収まり、足りない分は列を横に広げている
  const board = await a.evaluate(() => {
    const cells = (window as any).__EXCALIDRAW_API__.getSceneElements().filter((el: any) => el.customData?.wip?.kind === 'cell' && el.customData.wip.member);
    return {
      laneHeight: Math.max(...cells.map((c: any) => c.height)),
      width: Math.max(...cells.map((c: any) => c.x + c.width)) - Math.min(...cells.map((c: any) => c.x)),
      height: Math.max(...cells.map((c: any) => c.y + c.height)) - Math.min(...cells.map((c: any) => c.y)),
    };
  });
  expect(board.laneHeight).toBeLessThanOrEqual(12 * 106 + 60);
  expect(board.height / board.width).toBeLessThan(1.5);

  // 付箋を別の人の段へ動かすと、すぐにその人の色になる（その場の整えが遅くない）
  started = Date.now();
  await dragTaskTo(a, 'wip-redmine-1000', 'suzuki', 'todo', 0.02);
  await expect.poll(async () => (await taskOf(a, 1000)).backgroundColor, { timeout: 5_000 }).toBe('#ffd8a8');
  const dragMs = Date.now() - started;

  // 保存して、もう 1 人が開く
  started = Date.now();
  await a.keyboard.press('ControlOrMeta+s');
  await expect.poll(async () => (await loadFromDisk(filePath)).elements.filter((e) => e.id.startsWith('wip-redmine-') && e.type === 'rectangle' && !e.isDeleted).length).toBe(300);
  const saveMs = Date.now() - started;
  started = Date.now();
  const b = await openBoard(browser, PORT_B, filePath);
  await expect.poll(async () => (await tasksOf(b)).length).toBe(300);
  const openMs = Date.now() - started;

  // 2 回目の同期（書き戻し 1 件・ほかは変化なし）
  started = Date.now();
  const summary = await sync(a);
  const resyncMs = Date.now() - started;
  expect(summary).toMatch(/Redmine へ書き戻す\s*1 件/);

  console.log(`[300 件] 取り込みの同期 ${syncMs} ms / ドラッグして色が変わるまで ${dragMs} ms / 保存 ${saveMs} ms / もう 1 人が開く ${openMs} ms / 2 回目の同期 ${resyncMs} ms`);
  expect(syncMs).toBeLessThan(30_000);
  expect(dragMs).toBeLessThan(5_000);
  expect(resyncMs).toBeLessThan(30_000);
});

test('22. 「整列」で枠の中の付箋を左上から詰めて並べ直す。正しい枠のまま重ならず、元に戻すで戻せる', async ({ browser }) => {
  const { filePath } = await setup([1, 2, 3, 4, 5].map((id) => issue(id, `件名${id}`, SATO)));
  const page = await openBoard(browser, PORT_A, filePath);
  await drawBoard(page);
  await sync(page);

  // 付箋を枠の中で散らばせる（重ならないよう、空いている「誰でもできる」の上の方と下の方へ。ToDo には穴が空く）
  await dragTaskTo(page, 'wip-redmine-1', 'sato', 'pool', 0.8);
  await dragTaskTo(page, 'wip-redmine-3', 'sato', 'pool', 0.3);
  const positions = async () => (await tasksOf(page)).map((t) => `${t.id}:${t.y}`);
  await page.waitForTimeout(600); // その場の整えが終わるまで
  const scattered = await positions();

  await page.getByRole('button', { name: '整列（付箋を並べ直す）' }).click();
  await expect.poll(positions).not.toEqual(scattered);
  const arranged = await tasksOf(page);
  expect(arranged.every((t) => t.member === 'sato')).toBe(true);
  // 枠ごとに、左上から重ならずに詰めて並ぶ
  for (const column of ['pool', 'todo']) {
    const inCell = arranged.filter((t) => t.column === column);
    const ys = inCell.map((t) => t.y).sort((p, q) => p - q);
    for (let i = 1; i < ys.length; i += 1) expect(ys[i]).toBeGreaterThanOrEqual(ys[i - 1] + 90);
    expect(new Set(inCell.map((t) => t.x)).size).toBe(1);
  }
  // 並び順はそのまま（上に置いた #3 が上）
  expect(arranged.filter((t) => t.column === 'pool').sort((p, q) => p.y - q.y).map((t) => t.redmineId)).toEqual([3, 1]);
  const poolTop = (await pointInCell(page, 'sato', 'pool', 0, 0)).y;
  const firstInPool = await toViewport(page, 0, Math.min(...arranged.filter((t) => t.column === 'pool').map((t) => t.y)));
  expect(firstInPool.y).toBeGreaterThan(poolTop); // 枠の上から詰める（上の余白の分だけ下）
  expect(firstInPool.y - poolTop).toBeLessThan(20);

  // 「整列」を押した直後でも、元に戻す（Cmd/Ctrl + Z）が効く（キーボードの入力先が図面に戻っている）
  await undoUntil(page, async () => JSON.stringify((await tasksOf(page)).map((t) => `${t.id}:${t.y}`)) === JSON.stringify(scattered), 1);
});

test('23. ボードを描くと・同期の後は、ボード全体がパネルに隠れずに見える。付箋は読みやすい字で、プロジェクトが 2 つならプロジェクト名が出る', async ({ browser }) => {
  // E2E の設定は 2 つのプロジェクト（team・quality）
  const { filePath } = await setup([issue(1, '出図', SATO), issue(7, '出図', YAMADA, IN_PROGRESS)]);
  const page = await openBoard(browser, PORT_A, filePath);
  /**
   * ボード（枠）の画面上の範囲と、パネルの左端。
   * 描いた直後・同期の後は、付箋が読める大きさにするため本体（人の段と共通の領域）だけを収める（Done の右の定期タスクの枠と、
   * ゴミ箱の上のユニットの領域ははみ出してよい）。「ボード全体を見る」は定期タスクの枠とユニットの領域まで収める
   */
  const layout = async (withMonths: boolean) => {
    const box = await page.evaluate((months) => {
      const parts = (window as any).__EXCALIDRAW_API__.getSceneElements().filter((el: any) =>
        el.customData?.wip && el.type !== 'text' && (months || !['month', 'monthLabel', 'units', 'unitsLabel'].includes(el.customData.wip.kind)));
      return {
        left: Math.min(...parts.map((el: any) => el.x)),
        top: Math.min(...parts.map((el: any) => el.y)),
        right: Math.max(...parts.map((el: any) => el.x + el.width)),
        bottom: Math.max(...parts.map((el: any) => el.y + el.height)),
      };
    }, withMonths);
    const topLeft = await toViewport(page, box.left, box.top);
    const bottomRight = await toViewport(page, box.right, box.bottom);
    const panel = (await page.getByLabel('WIP ボード').boundingBox())!;
    return { topLeft, bottomRight, panelLeft: panel.x, height: page.viewportSize()!.height };
  };
  const expectWholeBoard = async (withMonths = false) => {
    const { topLeft, bottomRight, panelLeft, height } = await layout(withMonths);
    expect(topLeft.x).toBeGreaterThanOrEqual(216); // 左のプロパティの欄（図形を選ぶと出る）に共通の領域が隠れない
    expect(topLeft.y).toBeGreaterThanOrEqual(0);
    expect(bottomRight.x).toBeLessThanOrEqual(panelLeft); // Done の列がパネルに隠れない
    expect(bottomRight.y).toBeLessThanOrEqual(height);
  };

  await drawBoard(page);
  await expectWholeBoard();
  // 自分で動かしても、「ボード全体を見る」で戻せる
  await page.mouse.wheel(0, 900);
  await page.getByRole('button', { name: 'ボード全体を見る' }).click();
  await expectWholeBoard(true);

  await sync(page);
  await expectWholeBoard();
  expect((await taskOf(page, 1)).originalText).toBe('#1 ・ チーム\n出図');
  expect((await taskOf(page, 7)).originalText).toBe('#7 ・ チーム\n出図');
  const fonts = await page.evaluate(() =>
    (window as any).__EXCALIDRAW_API__.getSceneElements().filter((el: any) => el.containerId?.startsWith('wip-redmine-')).map((el: any) => el.fontFamily),
  );
  expect(new Set(fonts)).toEqual(new Set([6]));
});

test('24. 付箋をほかの付箋の上に落とすと、落とした付箋だけが近くの空いている所へずれる。もう 1 人の画面も同じ。元に戻すと元の場所へ', async ({ browser }) => {
  const { filePath } = await setup([issue(1, '設計レビュー', YAMADA), issue(2, '試験データ作成', YAMADA), issue(3, '備品発注', YAMADA, IN_PROGRESS)]);
  const page = await openBoard(browser, PORT_A, filePath);
  await drawBoard(page);
  await sync(page);
  await page.keyboard.press('ControlOrMeta+s');
  const other = await openBoard(browser, PORT_B, filePath);
  const before = await tasksOf(page);
  const one = before.find((t) => t.redmineId === 1)!;
  const three = before.find((t) => t.redmineId === 3)!;

  // WIP の #3 を、ToDo の #1 の真上に落とす
  await deselect(page);
  const from = await taskCenter(page, 'wip-redmine-3');
  const to = await taskCenter(page, 'wip-redmine-1');
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 6 });
  await page.mouse.move(to.x, to.y + 3, { steps: 6 });
  await page.mouse.up();
  await deselect(page);

  const overlapping = (tasks: Awaited<ReturnType<typeof tasksOf>>) =>
    tasks.some((a, i) => tasks.some((b, j) => j > i && a.x < b.x + b.width && a.x + a.width > b.x && a.y < b.y + b.height && a.y + a.height > b.y));
  await expect.poll(async () => overlapping(await tasksOf(page))).toBe(false);
  const after = await tasksOf(page);
  expect(after.find((t) => t.redmineId === 1)).toMatchObject({ x: one.x, y: one.y }); // 前からある付箋は動かない
  expect(after.find((t) => t.redmineId === 3)).toMatchObject({ member: 'yamada', column: 'todo' });
  // 文字も付箋と一緒にずれる
  const moved = after.find((t) => t.redmineId === 3)!;
  expect(moved.textY).toBeGreaterThanOrEqual(moved.y);
  expect(moved.textY + moved.textHeight).toBeLessThanOrEqual(moved.y + moved.height);

  // もう 1 人の画面でも重ならない（同じ位置）
  await page.keyboard.press('ControlOrMeta+s');
  await expect
    .poll(async () => {
      const t = (await tasksOf(other)).find((x) => x.redmineId === 3)!;
      return `${t.x},${t.y}`;
    }, { timeout: SAVE_DELAY_MS * 2 })
    .toBe(`${moved.x},${moved.y}`);
  expect(overlapping(await tasksOf(other))).toBe(false);

  // 元に戻すと、#3 は元の WIP の場所へ戻る（重なりも残らない）
  await undoUntil(page, async () => (await taskOf(page, 3))?.column === 'wip');
  await page.waitForTimeout(800);
  expect(await taskOf(page, 3)).toMatchObject({ x: three.x, y: three.y, column: 'wip' });
  expect(overlapping(await tasksOf(page))).toBe(false);
});

test('25. パネルを畳むと細くなり、見出しの横の「全体」で、空いた分だけボードを大きく見せる', async ({ browser }) => {
  const { filePath } = await setup([issue(1, '設計レビュー', YAMADA)]);
  const page = await openBoard(browser, PORT_A, filePath);
  await drawBoard(page);
  const zoom = () => page.evaluate(() => (window as any).__EXCALIDRAW_API__.getAppState().zoom.value as number);
  // 開いたパネルでの「ボード全体を見る」（定期タスクの枠まで）と比べる
  await page.getByRole('button', { name: 'ボード全体を見る' }).click();
  const opened = await zoom();
  const wide = (await page.getByLabel('WIP ボード').boundingBox())!.width;

  await page.getByRole('button', { name: /WIP ボード/ }).click();
  const panel = (await page.getByLabel('WIP ボード').boundingBox())!;
  expect(panel.width).toBeLessThan(wide);
  await page.getByRole('button', { name: '全体' }).click();
  expect(await zoom()).toBeGreaterThan(opened);
  // ボードの右端（定期タスクの枠まで）は畳んだパネルより左
  const right = await page.evaluate(() => {
    const parts = (window as any).__EXCALIDRAW_API__.getSceneElements().filter((el: any) => ['cell', 'month'].includes(el.customData?.wip?.kind));
    return Math.max(...parts.map((el: any) => el.x + el.width));
  });
  expect((await toViewport(page, right, 0)).x).toBeLessThanOrEqual(panel.x);
});

test('26. 同時編集のマージで 1 つだけずれた枠は、段・列にそろえ直す（中の付箋は動かさない）。もう 1 人の画面とファイルにも伝わる', async ({ browser }) => {
  const { filePath } = await setup([issue(1, '試験データ作成', SATO)]);
  const a = await openBoard(browser, PORT_A, filePath);
  await drawBoard(a);
  await sync(a);
  await a.keyboard.press('ControlOrMeta+s');
  const b = await openBoard(browser, PORT_B, filePath);
  await expect.poll(async () => (await tasksOf(b)).length).toBe(1);
  const cell = (page: Page, id: string) =>
    page.evaluate((cellId) => {
      const el = (window as any).__EXCALIDRAW_API__.getSceneElements().find((x: any) => x.id === cellId);
      return { x: el.x, y: el.y, width: el.width, height: el.height };
    }, id);
  const todo = await cell(a, 'wip-cell-sato-todo');
  const task = await taskOf(a, 1);

  // 2 人が同時に段を伸ばしたときのマージの結果を再現: 佐藤の ToDo の枠だけ、上の段に食い込む位置に残る
  await a.evaluate(() => {
    const api = (window as any).__EXCALIDRAW_API__;
    const elements = api.getSceneElementsIncludingDeleted().map((el: any) =>
      el.id === 'wip-cell-sato-todo' ? { ...el, y: el.y - 39, version: el.version + 1, versionNonce: el.versionNonce + 1 } : el,
    );
    api.updateScene({ elements, captureUpdate: 'NEVER' });
  });

  await expect.poll(() => cell(a, 'wip-cell-sato-todo')).toEqual(todo);
  expect(await taskOf(a, 1)).toMatchObject({ x: task.x, y: task.y, member: 'sato', column: 'todo' });
  await a.keyboard.press('ControlOrMeta+s');
  await expect.poll(() => cell(b, 'wip-cell-sato-todo')).toEqual(todo);
  await expect
    .poll(async () => {
      const saved = (await loadFromDisk(filePath)).elements.find((el) => el.id === 'wip-cell-sato-todo') as any;
      return { x: saved.x, y: saved.y, width: saved.width, height: saved.height };
    })
    .toEqual(todo);
});

test('27. サブのプロジェクトはボードの人のタスクだけ取り込み、担当がボードの人でなくなったら付箋を残して「管理対象外」の印を付ける', async ({ browser }) => {
  const { fake, filePath } = await setup(
    [
      issue(1, 'メインの担当なし', null),
      { ...issue(10, 'サブの佐藤さんの分', SATO), project: 'other' },
      { ...issue(11, 'サブの担当なし', null), project: 'other' },
      { ...issue(12, 'サブの他チームの人の分', 99), project: 'other' },
  ]);
  // 偽の Redmine の URL が決まってから、メイン team・サブ other の設定に書き直す
  writeWipConfig(filePath, fake.url, { redmine: { url: fake.url, projects: ['team'], subProjects: ['other'], defaultProject: 'team' } });
  const page = await openBoard(browser, PORT_A, filePath);
  await drawBoard(page);
  await sync(page);
  expect((await tasksOf(page)).map((t) => t.redmineId).sort((x, y) => x! - y!)).toEqual([1, 10]);

  fake.change(10, { assigneeId: null }); // Redmine 側で担当を外した
  expect(await sync(page)).toContain('管理対象外');
  expect(await taskOf(page, 10)).toMatchObject({ member: 'sato', column: 'todo' }); // 付箋は動かさず残す
  const mark = page.getByTestId('wip-mark-outOfScope-wip-redmine-10');
  await expect(mark).toContainText('管理対象外');
  const center = await taskCenter(page, 'wip-redmine-10');
  await page.mouse.click(center.x, center.y);
  await expect(page.locator('.wip-panel__selected')).toContainText('サブのプロジェクト（他部署）');

  // 佐藤さんの担当に戻ったら印を外す
  fake.change(10, { assigneeId: SATO });
  await sync(page);
  await expect(mark).toHaveCount(0);
});

test('28. ゴミ箱に入れたタスクは、同期で「不要になったため完了」の注記を付けて終了にし、付箋を消す（未登録は付箋だけ消す）', async ({ browser }) => {
  const { fake, filePath } = await setup([issue(1, '要らなくなった調査', SATO), issue(2, '続ける仕事', SATO)]);
  const page = await openBoard(browser, PORT_A, filePath);
  await drawBoard(page);
  await sync(page);
  const draft = await createTaskAt(page, 'yamada', 'todo', '書きかけ');

  // ゴミ箱は左の共通の領域の上にある
  const boxes = await page.evaluate(() => {
    const els = (window as any).__EXCALIDRAW_API__.getSceneElements();
    const pick = (id: string) => (({ x, y, width, height }: any) => ({ x, y, width, height }))(els.find((el: any) => el.id === id));
    return { trash: pick('wip-trash'), common: pick('wip-cell-common-new') };
  });
  expect(boxes.trash.x).toBe(boxes.common.x);
  expect(boxes.trash.y + boxes.trash.height).toBeLessThan(boxes.common.y);

  // 実際のマウスでゴミ箱へドラッグする
  const intoTrash = async (rectId: string, fx: number) => {
    await deselect(page);
    const from = await taskCenter(page, rectId);
    const to = await toViewport(page, boxes.trash.x + boxes.trash.width * fx, boxes.trash.y + boxes.trash.height * 0.6);
    await page.mouse.move(from.x, from.y);
    await page.mouse.down();
    await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 6 });
    await page.mouse.move(to.x, to.y, { steps: 6 });
    await page.mouse.up();
    await deselect(page);
  };
  await intoTrash('wip-redmine-1', 0.3);
  await intoTrash(draft, 0.7);
  await expect(page.getByLabel('同期の状態')).toContainText('Redmine に未反映');

  const summary = await sync(page);
  expect(summary).toMatch(/ゴミ箱（完了にして付箋を消す）\s*2 件/);
  expect(summary).toContain('#1 要らなくなった調査 → 終了');
  expect(summary).toContain('未登録 書きかけ（付箋だけ消す）');
  expect(fake.writes).toEqual([{ id: 1, issue: { status_id: CLOSED, notes: '不要になったため完了' } }]);
  expect(fake.issues.get(1)!.statusId).toBe(CLOSED);
  expect((await tasksOf(page)).map((t) => t.id)).toEqual(['wip-redmine-2']);
  expect(await panelMessage(page)).toContain('ゴミ箱 2 件');

  // 次の同期で戻ってこない（終了のチケットは取り込まない）
  expect(await sync(page)).toContain('新しいチケットはありません');
  expect((await tasksOf(page)).map((t) => t.id)).toEqual(['wip-redmine-2']);
});

test('28b. 子・孫を持つチケットをゴミ箱に入れると、子・孫の一覧を出して確かめ、OK なら子・孫を深い順に完了にしてから親を完了にする', async ({ browser }) => {
  // ユニット 1 の子 2、2 の子 3（孫）。キャンセルなら何も変えない
  const { fake, filePath } = await setup([
    { ...issue(1, '要らなくなった親', SATO), tracker: { id: 5, name: 'ユニット' } },
    { ...issue(2, '子の仕事', SATO), parentId: 1 },
    { ...issue(3, '孫の仕事', 99), parentId: 2 },
  ]);
  const page = await openBoard(browser, PORT_A, filePath);
  await drawBoard(page);
  await sync(page);
  // 子を持つユニットはユニットの領域（ゴミ箱の上）に出る
  const unitBox = await page.evaluate(() => {
    const els = (window as any).__EXCALIDRAW_API__.getSceneElements();
    const box = els.find((e: any) => e.id === 'wip-units');
    const unit = els.find((e: any) => e.id === 'wip-redmine-1');
    return { inside: unit.y > box.y && unit.y + unit.height < box.y + box.height && unit.x > box.x, column: unit.customData.wip.synced.column };
  });
  expect(unitBox).toEqual({ inside: true, column: 'unit' });
  await page.getByRole('button', { name: 'ボード全体を見る' }).click();
  const trash = await page.evaluate(() => {
    const el = (window as any).__EXCALIDRAW_API__.getSceneElements().find((e: any) => e.id === 'wip-trash');
    return { x: el.x, y: el.y, width: el.width, height: el.height };
  });
  await deselect(page);
  const from = await taskCenter(page, 'wip-redmine-1');
  const to = await toViewport(page, trash.x + trash.width * 0.3, trash.y + trash.height * 0.6);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 6 });
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
  await deselect(page);

  const messages: string[] = [];
  page.once('dialog', (dialog) => {
    messages.push(dialog.message());
    void dialog.dismiss();
  });
  await sync(page);
  expect(messages[0]).toContain('子・孫が 2 件');
  expect(messages[0]).toContain('#2 子の仕事');
  expect(messages[0]).toContain('#3 孫の仕事');
  expect(fake.writes).toEqual([]);
  expect(await panelMessage(page)).toContain('同期をやめました');

  page.once('dialog', (dialog) => void dialog.accept());
  await sync(page);
  expect(fake.writes).toEqual([
    { id: 3, issue: { status_id: CLOSED, notes: '親チケット #1 をゴミ箱に入れたため完了' } },
    { id: 2, issue: { status_id: CLOSED, notes: '親チケット #1 をゴミ箱に入れたため完了' } },
    { id: 1, issue: { status_id: CLOSED, notes: '不要になったため完了' } },
  ]);
  expect((await tasksOf(page)).map((t) => t.id)).toEqual([]);
  expect(await panelMessage(page)).toContain('ゴミ箱の子・孫を完了 2 件');
});

test('11. WIP ボードの設定がない図面では、パネルもタスクも出ない（これまでどおり）', async ({ browser }) => {
  const { folder } = makeSharedDrawing();
  const filePath = makeEmptyDrawing(folder, 'plain.excalidraw');
  const page = await openUser(browser, PORT_A, filePath, []);
  await page.waitForTimeout(1000);
  await expect(page.getByLabel('WIP ボード')).toHaveCount(0);
  await page.mouse.move(600, 400);
  await page.keyboard.press('Shift+N');
  await page.waitForTimeout(500);
  expect(await tasksOf(page)).toEqual([]);
});
