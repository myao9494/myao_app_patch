/**
 * 同時編集 E2E テストの共通処理
 *
 * - 共有フォルダ: テストごとの一時フォルダ（ファイルサーバーの共有フォルダの代わり）
 * - ユーザー: ブラウザのコンテキスト 1 つ = 1 人。それぞれ別ポートの FastAPI（= 各自の PC の localhost）につなぐ
 * - 図面の中身は、?e2e=1 のときだけ App が公開する window.__EXCALIDRAW_API__ から読む
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { expect, type Browser, type Page } from '@playwright/test';

import { E2E_PORTS } from '../playwright.config';

export const [PORT_A, PORT_B, PORT_C] = E2E_PORTS;
/** hooks/useFileSync.ts と同じ値 */
export const SAVE_DELAY_MS = 10_000;
export const EXTERNAL_CHECK_INTERVAL_MS = 3_000;

export type DrawingFormat = 'board.excalidraw' | 'board.excalidraw.md';
export const FORMATS: DrawingFormat[] = ['board.excalidraw', 'board.excalidraw.md'];

export interface SceneElement {
  id: string;
  type: string;
  x: number;
  y: number;
  isDeleted: boolean;
  version: number;
  text: string | null;
  fileId: string | null;
}

/** 共有フォルダ（テストごとに新しく作る）と、その中の図面のパス */
export const makeSharedDrawing = (name: DrawingFormat = 'board.excalidraw') => {
  const folder = fs.mkdtempSync(path.join(os.tmpdir(), 'excalidraw-e2e-'));
  return { folder, filePath: path.join(folder, name) };
};

/** 塗りつぶしの四角（中をつかんでドラッグできる） */
export const seedRect = (id: string, x: number, y: number, index: string) => ({
  id,
  type: 'rectangle',
  x,
  y,
  width: 160,
  height: 100,
  angle: 0,
  strokeColor: '#1e1e1e',
  backgroundColor: '#a5d8ff',
  fillStyle: 'solid',
  strokeWidth: 2,
  strokeStyle: 'solid',
  roughness: 0,
  opacity: 100,
  groupIds: [],
  frameId: null,
  index,
  roundness: null,
  seed: 1,
  version: 1,
  versionNonce: 1,
  isDeleted: false,
  boundElements: null,
  updated: Date.now(),
  link: null,
  locked: false,
});

const api = (port: number, route: string) => `http://localhost:${port}${route}`;

/** 図面を用意する（だれかが前に保存した状態） */
export const seedDrawing = async (filePath: string, elements: unknown[]) => {
  const response = await fetch(api(PORT_A, '/api/save-file'), {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      filepath: filePath,
      force_backup: false,
      data: { type: 'excalidraw', version: 2, source: 'e2e', elements, appState: {}, files: {} },
    }),
  });
  expect(response.ok).toBe(true);
};

/** ファイルに保存されている図面（.excalidraw.md も API 経由で読む） */
export const loadFromDisk = async (filePath: string) => {
  const response = await fetch(api(PORT_A, `/api/load-file?filepath=${encodeURIComponent(filePath)}`));
  expect(response.ok).toBe(true);
  return (await response.json()).data as { elements: SceneElement[]; files: Record<string, { dataURL?: string }> };
};

export const visibleIds = (elements: SceneElement[]) =>
  elements.filter((element) => !element.isDeleted).map((element) => element.id).sort();

export const diskVisibleIds = async (filePath: string) => visibleIds((await loadFromDisk(filePath)).elements);

/** 1 人分のブラウザを開き、図面の読み込み完了まで待つ */
export const openUser = async (browser: Browser, port: number, filePath: string, expectedIds: string[]) => {
  const context = await browser.newContext();
  const page = await context.newPage();
  await page.goto(api(port, `/?e2e=1&filepath=${encodeURIComponent(filePath)}`));
  await page.waitForFunction(() => Boolean((window as any).__EXCALIDRAW_API__));
  await expect.poll(async () => screenIds(page)).toEqual([...expectedIds].sort());
  // 読み込み直後の操作が初期化に食われないよう、少し待ってからキャンバスにフォーカスを当てる
  await page.waitForTimeout(500);
  await page.mouse.click(1200, 760);
  return page;
};

export const sceneOf = (page: Page): Promise<SceneElement[]> =>
  page.evaluate(() =>
    (window as any).__EXCALIDRAW_API__.getSceneElementsIncludingDeleted().map((element: any) => ({
      id: element.id,
      type: element.type,
      x: element.x,
      y: element.y,
      isDeleted: element.isDeleted,
      version: element.version,
      text: element.text ?? null,
      fileId: element.fileId ?? null,
    })),
  );

export const screenIds = async (page: Page) => visibleIds(await sceneOf(page));

/** ツールを選び、マウスで描く。新しくできた要素の id を返す */
const drawWithTool = async (page: Page, key: string, x1: number, y1: number, x2: number, y2: number) => {
  const before = new Set((await sceneOf(page)).map((element) => element.id));
  await page.keyboard.press('Escape');
  await page.keyboard.press(key);
  await page.mouse.move(x1, y1);
  await page.mouse.down();
  await page.mouse.move((x1 + x2) / 2, (y1 + y2) / 2, { steps: 4 });
  await page.mouse.move(x2, y2, { steps: 4 });
  await page.mouse.up();
  await page.keyboard.press('Escape');
  const created = (await sceneOf(page)).filter((element) => !before.has(element.id) && !element.isDeleted);
  expect(created).toHaveLength(1);
  return created[0].id;
};

export const drawRectangle = (page: Page, x1: number, y1: number, x2: number, y2: number) =>
  drawWithTool(page, 'r', x1, y1, x2, y2);

export const drawEllipse = (page: Page, x1: number, y1: number, x2: number, y2: number) =>
  drawWithTool(page, 'o', x1, y1, x2, y2);

/** 図形の中をつかんで動かす */
export const dragBy = async (page: Page, fromX: number, fromY: number, dx: number, dy: number) => {
  await page.keyboard.press('Escape');
  await page.mouse.move(fromX, fromY);
  await page.mouse.down();
  await page.mouse.move(fromX + dx / 2, fromY + dy / 2, { steps: 5 });
  await page.mouse.move(fromX + dx, fromY + dy, { steps: 5 });
  await page.mouse.up();
  await page.keyboard.press('Escape');
};

/** 図形をクリックで選んで削除する */
export const deleteAt = async (page: Page, x: number, y: number) => {
  await page.keyboard.press('Escape');
  await page.mouse.click(x, y);
  await page.keyboard.press('Delete');
};

/** タブの表示 / 非表示を切り替えたことにする（visibilitychange を発生させる） */
export const setTabVisible = (page: Page, visible: boolean) =>
  page.evaluate((isVisible) => {
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => (isVisible ? 'visible' : 'hidden'),
    });
    document.dispatchEvent(new Event('visibilitychange'));
  }, visible);

/** 画像をクリップボードから貼り付ける（40×40 の PNG をページ内で作る） */
export const pasteImage = async (page: Page, color: string) => {
  const before = new Set((await sceneOf(page)).map((element) => element.id));
  await page.evaluate(async (fill) => {
    const canvas = document.createElement('canvas');
    canvas.width = 40;
    canvas.height = 40;
    const context = canvas.getContext('2d')!;
    context.fillStyle = fill;
    context.fillRect(0, 0, 40, 40);
    const blob: Blob = await new Promise((resolve) => canvas.toBlob((b) => resolve(b!), 'image/png'));
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], 'pasted.png', { type: 'image/png' }));
    document.dispatchEvent(new ClipboardEvent('paste', { clipboardData: transfer, bubbles: true }));
  }, color);
  // fileId は画像の読み込み後に入るので、それまで待つ
  const pasted = async () =>
    (await sceneOf(page)).filter((element) => !before.has(element.id) && element.type === 'image' && element.fileId);
  await expect.poll(async () => (await pasted()).length).toBe(1);
  return (await pasted())[0];
};

/** キャンバス上のその位置に、実際に描かれている色（#rrggbb） */
export const colorAt = (page: Page, x: number, y: number) =>
  page.evaluate(([px, py]) => {
    const canvas = document.querySelector<HTMLCanvasElement>('canvas.excalidraw__canvas.static');
    if (!canvas) {
      return null;
    }
    const scale = canvas.width / canvas.getBoundingClientRect().width;
    const pixel = canvas.getContext('2d')!.getImageData(Math.round(px * scale), Math.round(py * scale), 1, 1).data;
    return `#${[pixel[0], pixel[1], pixel[2]].map((value) => value.toString(16).padStart(2, '0')).join('')}`;
  }, [x, y]);

/** その画面が画像の中身（dataURL）を持っているか */
export const hasImageData = (page: Page, fileId: string) =>
  page.evaluate(
    (id) => Boolean((window as any).__EXCALIDRAW_API__.getFiles()?.[id]?.dataURL),
    fileId,
  );

export const syncDir = (folder: string) => path.join(folder, '.excalidraw-sync');
