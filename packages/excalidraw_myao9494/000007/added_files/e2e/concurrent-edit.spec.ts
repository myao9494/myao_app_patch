/**
 * 同時編集の E2E テスト（実際のブラウザ × 複数の FastAPI × 共有フォルダ）
 *
 * ファイルサーバー上の 1 つの図面を、各自の PC の localhost で動くこのアプリから同時に編集する運用を、
 * ポート違いの FastAPI（3201〜3203）とブラウザのコンテキストで再現する。
 * 自動保存 10 秒・確認 3 秒の実際の間隔で動かすので、1 件あたり 20〜40 秒かかる。
 */
import fs from 'node:fs';
import path from 'node:path';
import { expect, test } from '@playwright/test';

import {
  EXTERNAL_CHECK_INTERVAL_MS,
  FORMATS,
  PORT_A,
  PORT_B,
  PORT_C,
  SAVE_DELAY_MS,
  colorAt,
  deleteAt,
  diskVisibleIds,
  dragBy,
  drawEllipse,
  drawRectangle,
  hasImageData,
  loadFromDisk,
  makeSharedDrawing,
  openUser,
  pasteImage,
  sceneOf,
  screenIds,
  seedDrawing,
  seedRect,
  setTabVisible,
  syncDir,
} from './helpers';

for (const format of FORMATS) {
  test.describe(`${format}`, () => {
    test('1. 2 人が別々の図形を同時に描くと、両方の画面とファイルに両方残る', async ({ browser }) => {
      const { filePath } = makeSharedDrawing(format);
      await seedDrawing(filePath, [seedRect('base', 100, 150, 'a0')]);
      const a = await openUser(browser, PORT_A, filePath, ['base']);
      const b = await openUser(browser, PORT_B, filePath, ['base']);

      const [byA, byB] = await Promise.all([
        drawRectangle(a, 400, 200, 520, 300),
        drawEllipse(b, 600, 400, 720, 500),
      ]);

      const expected = ['base', byA, byB].sort();
      await expect.poll(() => diskVisibleIds(filePath)).toEqual(expected);
      await expect.poll(() => screenIds(a)).toEqual(expected);
      await expect.poll(() => screenIds(b)).toEqual(expected);
    });

    test('3. 1 人が消した図形は、もう 1 人の画面から消え、その人の保存でも復活しない', async ({ browser }) => {
      const { filePath } = makeSharedDrawing(format);
      await seedDrawing(filePath, [seedRect('victim', 100, 150, 'a0'), seedRect('other', 400, 150, 'a1')]);
      const a = await openUser(browser, PORT_A, filePath, ['other', 'victim']);
      const b = await openUser(browser, PORT_B, filePath, ['other', 'victim']);

      // A が消すのと同時に、B は消されることを知らないまま別の図形を動かす
      await Promise.all([deleteAt(a, 180, 200), dragBy(b, 480, 200, 0, 250)]);

      await expect.poll(() => screenIds(b)).toEqual(['other']);
      await expect.poll(async () => (await loadFromDisk(filePath)).elements.find((e) => e.id === 'other')?.y).toBe(400);
      // B の保存が済んだ後も、削除は残っている
      await b.waitForTimeout(SAVE_DELAY_MS + EXTERNAL_CHECK_INTERVAL_MS);
      expect(await diskVisibleIds(filePath)).toEqual(['other']);
      await expect.poll(() => screenIds(a)).toEqual(['other']);
      expect((await sceneOf(a)).find((e) => e.id === 'other')?.y).toBe(400);
    });

    test('4. テキスト入力中にもう 1 人の保存が取り込まれても、入力中の文字は消えない', async ({ browser }) => {
      const { filePath } = makeSharedDrawing(format);
      await seedDrawing(filePath, [seedRect('base', 100, 150, 'a0')]);
      const a = await openUser(browser, PORT_A, filePath, ['base']);
      const b = await openUser(browser, PORT_B, filePath, ['base']);

      // B がテキストを打ち始める
      await b.mouse.dblclick(500, 550);
      await b.keyboard.type('hello ', { delay: 50 });
      // その間に A が描いて保存し、B の画面に取り込まれる
      const byA = await drawRectangle(a, 700, 200, 820, 300);
      await expect.poll(() => screenIds(b), { timeout: 30_000 }).toContain(byA);
      // 取り込み後も B は打ち続けられる
      await b.keyboard.type('world', { delay: 50 });
      await b.keyboard.press('Escape');

      const text = () => sceneOf(b).then((elements) => elements.find((e) => e.type === 'text' && !e.isDeleted));
      await expect.poll(async () => (await text())?.text).toBe('hello world');
      await expect.poll(async () =>
        (await loadFromDisk(filePath)).elements.find((e) => e.type === 'text' && !e.isDeleted)?.text,
      ).toBe('hello world');
      await expect.poll(() => screenIds(a)).toEqual(await diskVisibleIds(filePath));
    });

    test('5. 1 人が貼った画像は、もう 1 人の画面にも表示される', async ({ browser }) => {
      const { filePath } = makeSharedDrawing(format);
      await seedDrawing(filePath, [seedRect('base', 100, 150, 'a0')]);
      const a = await openUser(browser, PORT_A, filePath, ['base']);
      const b = await openUser(browser, PORT_B, filePath, ['base']);

      await a.mouse.move(600, 400);
      const image = await pasteImage(a, '#e03131');

      await expect.poll(() => screenIds(b)).toContain(image.id);
      await expect.poll(() => hasImageData(b, image.fileId!)).toBe(true);
      // B の画面に実際に描かれている（貼り付けた位置が画像の色になる）
      const center = (await sceneOf(b)).find((e) => e.id === image.id)!;
      await expect.poll(() => colorAt(b, center.x + 20, center.y + 20)).toBe('#e03131');
      // 画像を知らない B が別の図形を描いて保存しても、画像は残る
      const byB = await drawRectangle(b, 400, 450, 500, 520);
      await expect.poll(() => diskVisibleIds(filePath)).toEqual(['base', byB, image.id].sort());
      const disk = await loadFromDisk(filePath);
      expect(disk.files[image.fileId!]?.dataURL).toMatch(/^data:image\//);
    });
  });
}

test('2. 同じ図形を 2 人が同時に動かすと、どちらか一方の位置にそろう', async ({ browser }) => {
  const { filePath } = makeSharedDrawing();
  await seedDrawing(filePath, [seedRect('shared', 200, 200, 'a0')]);
  const a = await openUser(browser, PORT_A, filePath, ['shared']);
  const b = await openUser(browser, PORT_B, filePath, ['shared']);

  // A は右へ、B は下へ動かす
  await Promise.all([dragBy(a, 280, 250, 300, 0), dragBy(b, 280, 250, 0, 250)]);

  const position = async (page: typeof a) => {
    const element = (await sceneOf(page)).find((e) => e.id === 'shared')!;
    return `${Math.round(element.x)},${Math.round(element.y)}`;
  };
  const diskPosition = async () => {
    const element = (await loadFromDisk(filePath)).elements.find((e) => e.id === 'shared')!;
    return `${Math.round(element.x)},${Math.round(element.y)}`;
  };
  await expect.poll(async () => {
    const [pa, pb, disk] = await Promise.all([position(a), position(b), diskPosition()]);
    return pa === pb && pb === disk ? disk : `A=${pa} B=${pb} disk=${disk}`;
  }, { timeout: 45_000 }).toMatch(/^(500,200|200,450)$/);
});

test('3 人が同時に描いても、全員の画面とファイルに全員分そろう', async ({ browser }) => {
  const { filePath } = makeSharedDrawing();
  await seedDrawing(filePath, [seedRect('base', 100, 150, 'a0')]);
  const users = await Promise.all(
    [PORT_A, PORT_B, PORT_C].map((port) => openUser(browser, port, filePath, ['base'])),
  );

  const created = await Promise.all(
    users.map((page, i) => drawRectangle(page, 350 + i * 250, 300, 450 + i * 250, 400)),
  );

  const expected = ['base', ...created].sort();
  await expect.poll(() => diskVisibleIds(filePath)).toEqual(expected);
  for (const page of users) {
    await expect.poll(() => screenIds(page)).toEqual(expected);
  }
});

test('6. Undo（Cmd/Ctrl+Z）は自分の操作だけを取り消し、ほかの人の図形は消さない', async ({ browser }) => {
  const { filePath } = makeSharedDrawing();
  await seedDrawing(filePath, [seedRect('base', 100, 150, 'a0')]);
  const a = await openUser(browser, PORT_A, filePath, ['base']);
  const b = await openUser(browser, PORT_B, filePath, ['base']);

  const byA = await drawRectangle(a, 400, 200, 520, 300);
  await expect.poll(() => screenIds(b)).toContain(byA);

  const byB = await drawRectangle(b, 600, 400, 720, 500);
  await b.keyboard.press('ControlOrMeta+z');
  await expect.poll(() => screenIds(b)).toEqual(['base', byA].sort());

  // B の保存の後も、A の図形は残り、B の取り消した図形は戻らない
  await b.waitForTimeout(SAVE_DELAY_MS + EXTERNAL_CHECK_INTERVAL_MS);
  expect(await diskVisibleIds(filePath)).toEqual(['base', byA].sort());
  expect(await screenIds(a)).not.toContain(byB);
});

test('7a. ほかの人が保存中（ロック）なら待ち、10 秒を超えたら少し後に保存し直す', async ({ browser }) => {
  const { folder, filePath } = makeSharedDrawing();
  await seedDrawing(filePath, [seedRect('base', 100, 150, 'a0')]);
  const a = await openUser(browser, PORT_A, filePath, ['base']);

  const lock = path.join(syncDir(folder), 'board.excalidraw.lock');
  fs.writeFileSync(lock, 'other-pc');
  const byA = await drawRectangle(a, 400, 200, 520, 300);

  // 自動保存（10 秒後）→ サーバーが 10 秒待っても取れず 423 → その間はファイルに入らない
  await a.waitForTimeout(SAVE_DELAY_MS + 12_000);
  expect(await diskVisibleIds(filePath)).toEqual(['base']);
  expect(fs.existsSync(lock)).toBe(true);

  // ロックが外れると、フロントエンドの保存し直しで入る
  fs.rmSync(lock);
  await expect.poll(() => diskVisibleIds(filePath), { timeout: 25_000 }).toEqual(['base', byA].sort());
  await expect(a.getByText('保存に失敗')).toHaveCount(0);
});

test('7b. 30 秒より古いロック（落ちた人の残骸）は無視して保存する', async ({ browser }) => {
  const { folder, filePath } = makeSharedDrawing();
  await seedDrawing(filePath, [seedRect('base', 100, 150, 'a0')]);
  const a = await openUser(browser, PORT_A, filePath, ['base']);

  const lock = path.join(syncDir(folder), 'board.excalidraw.lock');
  fs.writeFileSync(lock, 'crashed-pc');
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(lock, old, old);
  const byA = await drawRectangle(a, 400, 200, 520, 300);

  await expect.poll(() => diskVisibleIds(filePath), { timeout: SAVE_DELAY_MS + 8_000 }).toEqual(['base', byA].sort());
  expect(fs.existsSync(lock)).toBe(false);
});

for (const [format, backupDir] of [['board.excalidraw', 'backup'], ['board.excalidraw.md', '.backup']] as const) {
  test(`8. 手動保存（Cmd/Ctrl+S）ですぐ保存し、${backupDir}/ にバックアップを作る（${format}）`, async ({ browser }) => {
    const { folder, filePath } = makeSharedDrawing(format);
    await seedDrawing(filePath, [seedRect('base', 100, 150, 'a0')]);
    const a = await openUser(browser, PORT_A, filePath, ['base']);

    const byA = await drawRectangle(a, 400, 200, 520, 300);
    await a.keyboard.press('ControlOrMeta+s');

    await expect.poll(() => diskVisibleIds(filePath), { timeout: 3_000 }).toEqual(['base', byA].sort());
    const backups = fs.readdirSync(path.join(folder, backupDir));
    expect(backups).toHaveLength(1);
    expect(backups[0]).toMatch(/^board(\.excalidraw)?_backup_\d{8}_\d{6}/);
  });
}

test('10. タブを裏に回すとすぐ保存し、表に戻すとすぐ最新を取り込む', async ({ browser }) => {
  const { filePath } = makeSharedDrawing();
  await seedDrawing(filePath, [seedRect('base', 100, 150, 'a0')]);
  const a = await openUser(browser, PORT_A, filePath, ['base']);
  const b = await openUser(browser, PORT_B, filePath, ['base']);

  // B が描いてすぐタブを裏に回す → 10 秒を待たずに保存される
  const byB = await drawRectangle(b, 600, 400, 720, 500);
  await setTabVisible(b, false);
  await expect.poll(() => diskVisibleIds(filePath), { timeout: 3_000 }).toEqual(['base', byB].sort());

  // B が裏にいる間に A が描いて保存する
  const byA = await drawRectangle(a, 400, 200, 520, 300);
  await a.keyboard.press('ControlOrMeta+s');
  await expect.poll(() => diskVisibleIds(filePath), { timeout: 3_000 }).toContain(byA);

  // B が表に戻ると、3 秒の確認を待たずに取り込む
  await setTabVisible(b, true);
  await expect.poll(() => screenIds(b), { timeout: 1_500 }).toContain(byA);
});
