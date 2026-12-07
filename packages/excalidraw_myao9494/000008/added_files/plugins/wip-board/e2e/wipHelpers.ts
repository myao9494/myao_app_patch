/**
 * WIP ボードの E2E の共通処理（図面の要素は ?e2e=1 のときだけ App が公開する window.__EXCALIDRAW_API__ から読む）
 */
import fs from 'node:fs';
import path from 'node:path';
import { expect, type Browser, type Page } from '@playwright/test';

export const MEMBERS = [
  { key: 'yamada', name: '山田', color: '#d0bfff', redmineUserId: 5, wipLimit: 2 },
  { key: 'sato', name: '佐藤', color: '#99e9f2', redmineUserId: 6, wipLimit: 2 },
];
export const COLOR = { yamada: '#d0bfff', sato: '#99e9f2', common: '#e9ecef' } as const;

export const wipConfigPath = (drawingPath: string) => drawingPath.replace(/\.excalidraw(\.md)?$/, '') + '.wip.json';

/** 図面の隣に .wip.json を置く */
export const writeWipConfig = (drawingPath: string, redmineUrl: string, extra: Record<string, unknown> = {}) => {
  fs.writeFileSync(
    wipConfigPath(drawingPath),
    JSON.stringify({ version: 1, redmine: { url: redmineUrl, projects: ['team', 'quality'], defaultProject: 'team' }, members: MEMBERS, ...extra }),
    'utf-8',
  );
};

/** マウスの位置に Shift + N でタスクを作り、件名を書く。作った四角の ID を返す */
export const createTaskAt = async (page: Page, member: string | null, column: string, subject: string, fy = 0.5) => {
  await deselect(page);
  const before = new Set((await tasksOf(page)).map((t) => t.id));
  const point = await pointInCell(page, member, column, 0.5, fy);
  await page.mouse.move(point.x, point.y);
  await page.keyboard.press('Shift+N');
  await expect.poll(async () => (await tasksOf(page)).filter((t) => !before.has(t.id)).length).toBe(1);
  const created = (await tasksOf(page)).find((t) => !before.has(t.id))!;
  await retypeTask(page, created.id, `未登録\n${subject}`);
  return created.id;
};

/** 空の図面ファイル（中身なし = 要素なしの図面） */
export const makeEmptyDrawing = (folder: string, name = 'team.excalidraw') => {
  const filePath = path.join(folder, name);
  fs.writeFileSync(filePath, '', 'utf-8');
  return filePath;
};

export interface TaskInfo {
  id: string;
  redmineId: number | null;
  member: string | null | undefined;
  column: string | undefined;
  x: number;
  y: number;
  width: number;
  height: number;
  backgroundColor: string;
  strokeStyle: string;
  fillStyle: string;
  link: string | null;
  text: string;
  originalText: string;
  textY: number;
  textHeight: number;
  synced: Record<string, unknown> | undefined;
}

/** タスク付箋の一覧（どの枠に入っているかも、図面の枠から求める） */
export const tasksOf = (page: Page): Promise<TaskInfo[]> =>
  page.evaluate(() => {
    const elements = (window as any).__EXCALIDRAW_API__.getSceneElements() as any[];
    const cells = elements.filter((el) => el.customData?.wip?.kind === 'cell');
    return elements
      .filter((el) => el.customData?.wip?.kind === 'task')
      .map((el) => {
        const cx = el.x + el.width / 2;
        const cy = el.y + el.height / 2;
        const cell = cells.find((c) => cx >= c.x && cx <= c.x + c.width && cy >= c.y && cy <= c.y + c.height);
        const text = elements.find((t) => t.containerId === el.id);
        return {
          id: el.id,
          redmineId: el.customData.wip.redmineId,
          member: cell?.customData.wip.member,
          column: cell?.customData.wip.column,
          x: el.x,
          y: el.y,
          width: el.width,
          height: el.height,
          backgroundColor: el.backgroundColor,
          strokeStyle: el.strokeStyle,
          fillStyle: el.fillStyle,
          link: el.link,
          text: text?.text ?? '',
          originalText: text?.originalText ?? '',
          textY: text?.y ?? 0,
          textHeight: text?.height ?? 0,
          synced: el.customData.wip.synced,
        };
      })
      .sort((a, b) => a.id.localeCompare(b.id));
  });

export const taskOf = async (page: Page, redmineId: number) =>
  (await tasksOf(page)).find((task) => task.redmineId === redmineId)!;

/** 図面の座標 → 画面の座標 */
export const toViewport = (page: Page, x: number, y: number) =>
  page.evaluate(
    ([sx, sy]) => {
      const state = (window as any).__EXCALIDRAW_API__.getAppState();
      return {
        x: (sx + state.scrollX) * state.zoom.value + state.offsetLeft,
        y: (sy + state.scrollY) * state.zoom.value + state.offsetTop,
      };
    },
    [x, y],
  );

const cellRect = (page: Page, member: string | null, column: string) =>
  page.evaluate(
    ([m, c]) =>
      (window as any).__EXCALIDRAW_API__
        .getSceneElements()
        .find((el: any) => el.customData?.wip?.kind === 'cell' && el.customData.wip.member === m && el.customData.wip.column === c),
    [member, column] as const,
  );

/** 枠の中の点（左上から割合で指定）を画面の座標で返す */
export const pointInCell = async (page: Page, member: string | null, column: string, fx = 0.5, fy = 0.5) => {
  const cell = await cellRect(page, member, column);
  return toViewport(page, cell.x + cell.width * fx, cell.y + cell.height * fy);
};

/** 付箋の中心（画面の座標） */
export const taskCenter = async (page: Page, rectId: string) => {
  const task = (await tasksOf(page)).find((t) => t.id === rectId)!;
  return toViewport(page, task.x + task.width / 2, task.y + task.height / 2);
};

/**
 * 選択を外す。Excalidraw では Escape で選択が外れず、選んだ付箋のリンクの吹き出しが近くの付箋にかぶるので、
 * 人と同じように空いている所（鍵のかかった枠の隅）をクリックする
 */
export const deselect = async (page: Page) => {
  await page.keyboard.press('Escape');
  const empty = await pointInCell(page, 'yamada', 'pool', 0.05, 0.97);
  await page.mouse.click(empty.x, empty.y);
};

/** WIP ボードの図面を 1 人分のブラウザで開き、パネルが出るまで待つ（図面の中身は問わない） */
export const openWipUser = async (browser: Browser, port: number, filePath: string) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(`http://localhost:${port}/?e2e=1&filepath=${encodeURIComponent(filePath)}`);
  await page.waitForFunction(() => Boolean((window as any).__EXCALIDRAW_API__));
  await expect(page.getByLabel('WIP ボード')).toBeVisible();
  // 読み込み直後の操作が初期化に食われないよう、少し待つ
  await page.waitForTimeout(500);
  return page;
};

/** 実際のマウスで付箋を枠へドラッグする */
export const dragTaskTo = async (page: Page, rectId: string, member: string | null, column: string, fy = 0.7) => {
  await deselect(page);
  const from = await taskCenter(page, rectId);
  const to = await pointInCell(page, member, column, 0.5, fy);
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  await page.mouse.move((from.x + to.x) / 2, (from.y + to.y) / 2, { steps: 6 });
  await page.mouse.move(to.x, to.y, { steps: 6 });
  await page.mouse.up();
  await deselect(page);
  await expect.poll(async () => {
    const task = (await tasksOf(page)).find((t) => t.id === rectId)!;
    return `${task.member}:${task.column}`;
  }).toBe(`${member}:${column}`);
};

/** 付箋をダブルクリックして、文字をすべて書き換える（実際のキーボード入力） */
export const retypeTask = async (page: Page, rectId: string, text: string) => {
  await deselect(page);
  const center = await taskCenter(page, rectId);
  await page.mouse.dblclick(center.x, center.y);
  const editor = page.locator('textarea.excalidraw-wysiwyg');
  await expect(editor).toBeVisible();
  await page.keyboard.press('ControlOrMeta+a');
  await page.keyboard.type(text);
  await page.keyboard.press('Escape');
  await expect(editor).toBeHidden();
  await deselect(page);
};

export const drawBoard = async (page: Page) => {
  await page.getByRole('button', { name: 'ボードを描く' }).click();
  await expect.poll(() => page.evaluate(() => (window as any).__EXCALIDRAW_API__
    .getSceneElements().filter((el: any) => el.customData?.wip?.kind === 'cell').length)).toBeGreaterThan(0);
  // 枠を描いた直後の表示の切り替えが落ち着くまで少し待つ
  await page.waitForTimeout(300);
};

/** 「Redmine と同期」を押して確認画面の文字を返す（confirm が true なら「同期する」まで押す） */
export const sync = async (page: Page, confirm = true) => {
  await page.getByRole('button', { name: 'Redmine と同期' }).click();
  const dialog = page.getByRole('dialog', { name: 'Redmine と同期' });
  await expect(dialog).toBeVisible();
  const summary = await dialog.innerText();
  if (confirm) {
    await dialog.getByRole('button', { name: '同期する' }).click();
    await expect(dialog).toBeHidden();
  } else {
    await dialog.getByRole('button', { name: 'キャンセル' }).click();
  }
  return summary;
};

/** パネルの最後のお知らせ */
export const panelMessage = (page: Page) => page.locator('.wip-panel__message').innerText();

/** 共通の領域（左の大きな四角）の位置と大きさ */
export const commonArea = (page: Page): Promise<{ x: number; y: number; width: number; height: number; locked: boolean }> =>
  page.evaluate(() => {
    const el = (window as any).__EXCALIDRAW_API__.getSceneElements().find((e: any) => e.id === 'wip-cell-common-new');
    return { x: el.x, y: el.y, width: el.width, height: el.height, locked: el.locked };
  });

/**
 * 条件がそろうまで「元に戻す」（Cmd/Ctrl + Z）を押す（最大 max 回）。押した回数を返す。
 * Excalidraw 0.18 は選択の変更も元に戻す対象なので、付箋を動かした後に選択を外していると 2 回目で戻る
 */
export const undoUntil = async (page: Page, done: () => Promise<boolean>, max = 5) => {
  for (let i = 1; i <= max; i += 1) {
    await page.keyboard.press('ControlOrMeta+z');
    await page.waitForTimeout(150);
    if (await done()) return i;
  }
  throw new Error(`元に戻すを ${max} 回押しても戻りませんでした`);
};

/**
 * 印・札の覆いの中で、Chrome が描き直さず残骸が残る作り（「どれ: どの辺」の一覧。なければ空）
 *
 * - 位置の基準の箱（いちばん近い position のある祖先）の外に描いた部分は、付箋を動かしたときに Chrome が描き直さず、
 *   残骸（上半分だけの札など）が画面に残ることがあった。覆いの層（.wip-view__layer）を基準にする要素だけは
 *   層の外に置いてよい（層は大きさ 0 で、全体を変換するだけ）
 */
export const overlayOverflows = (page: Page) =>
  page.evaluate(() => {
    const layer = document.querySelector('.wip-view__layer');
    if (!layer) return [];
    const found: string[] = [];
    const EPS = 0.5;
    for (const el of Array.from(layer.querySelectorAll('*'))) {
      if (getComputedStyle(el).display === 'contents') continue;
      // 位置の基準の箱（position のない祖先は飛ばす）と比べる
      let parent = el.parentElement!;
      while (parent !== layer && getComputedStyle(parent).position === 'static') parent = parent.parentElement!;
      if (parent === layer) continue;
      const box = parent.getBoundingClientRect();
      const r = el.getBoundingClientRect();
      const sides = [
        r.top < box.top - EPS && 'top',
        r.bottom > box.bottom + EPS && 'bottom',
        r.left < box.left - EPS && 'left',
        r.right > box.right + EPS && 'right',
      ].filter(Boolean);
      if (sides.length) found.push(`${el.className}: ${sides.join(',')}`);
    }
    return found;
  });
