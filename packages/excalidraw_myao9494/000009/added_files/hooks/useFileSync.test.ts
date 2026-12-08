/**
 * useFileSync（読み込み・自動保存・外部更新の取り込み）のテスト
 * バックエンド呼び出しはモックし、Excalidraw API は最小限のフェイクを使う。
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act, useRef } from 'react';
import { createRoot } from 'react-dom/client';

vi.mock('../utils/backendApi', async (importOriginal) => {
  const original = await importOriginal<typeof import('../utils/backendApi')>();
  return {
    ...original,
    loadExcalidrawFile: vi.fn(),
    getFileInfo: vi.fn(),
    saveExcalidrawFile: vi.fn(),
    archiveFile: vi.fn(),
  };
});
vi.mock('../utils/embeddedMarkdown', () => ({
  resolveEmbeddedMarkdownSources: vi.fn(async (_data: unknown, paths: Record<string, string> = {}) => paths),
  hydrateEmbeddedMarkdownFiles: vi.fn(async (data: { files?: Record<string, unknown> }) => ({ ...(data.files || {}) })),
}));
vi.mock('../utils/libraryItems', () => ({ fetchLibraryItems: vi.fn(async () => null) }));
vi.mock('../utils/linkHandler', () => ({ openPathWithFallback: vi.fn(async () => 'system-handler') }));

import * as backendApi from '../utils/backendApi';
import { EXTERNAL_CHECK_INTERVAL_MS, SAVE_DELAY_MS, useFileSync, type UseFileSyncResult } from './useFileSync';

const loadMock = vi.mocked(backendApi.loadExcalidrawFile);
const infoMock = vi.mocked(backendApi.getFileInfo);
const saveMock = vi.mocked(backendApi.saveExcalidrawFile);
const archiveMock = vi.mocked(backendApi.archiveFile);

let nextVersion = 1;
const element = (id: string, overrides: Record<string, unknown> = {}) => ({
  id,
  type: 'rectangle',
  x: 0,
  y: 0,
  width: 10,
  height: 10,
  angle: 0,
  strokeColor: '#000',
  backgroundColor: 'transparent',
  fillStyle: 'solid',
  strokeWidth: 1,
  strokeStyle: 'solid',
  roughness: 1,
  opacity: 100,
  groupIds: [],
  isDeleted: false,
  version: nextVersion,
  versionNonce: nextVersion++,
  ...overrides,
});

const fileResult = (elements: any[], modified = 100, extra: Record<string, unknown> = {}) => ({
  data: { type: 'excalidraw', version: 2, source: 'test', elements, appState: {}, files: {} },
  modified,
  resolvedPath: '/work/a.excalidraw',
  shouldMigrateToMarkdown: false,
  ...extra,
}) as any;

/** シーンを保持するだけの Excalidraw API フェイク */
const createFakeApi = () => {
  let elements: any[] = [];
  let appState: Record<string, unknown> = { viewBackgroundColor: '#fff', scrollX: 0, scrollY: 0 };
  return {
    getSceneElements: vi.fn(() => elements.filter((e) => !e.isDeleted)),
    getSceneElementsIncludingDeleted: vi.fn(() => elements),
    getAppState: vi.fn(() => appState),
    getFiles: vi.fn(() => ({})),
    addFiles: vi.fn(),
    updateScene: vi.fn((scene: { elements?: any[] }) => {
      if (scene.elements) {
        elements = scene.elements;
      }
    }),
    /** ユーザーの編集を再現する */
    setElements: (next: any[]) => {
      elements = next;
    },
    setAppState: (next: Record<string, unknown>) => {
      appState = { ...appState, ...next };
    },
  };
};

describe('useFileSync', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let api: ReturnType<typeof createFakeApi>;
  let notify: ReturnType<typeof vi.fn>;
  let result: UseFileSyncResult;
  let onBeforeWrite: ReturnType<typeof vi.fn> | undefined;

  const Harness = () => {
    const embeddedFilePathsRef = useRef<Record<string, string>>({});
    result = useFileSync({ excalidrawAPI: api as any, notify, embeddedFilePathsRef, onBeforeWrite });
    return null;
  };

  /** フックを描画し、初期データの読み込み完了まで進める */
  const mount = async () => {
    await act(async () => {
      root.render(React.createElement(Harness));
    });
    const scene = await result.initialDataPromise;
    api.setElements((scene?.elements as any[]) ?? []);
    return scene;
  };

  /** ユーザーが要素を変更し、Excalidraw が onChange を呼んだ状態にする */
  const edit = (elements: any[]) => {
    api.setElements(elements);
    result.handleChange(elements);
  };

  beforeEach(() => {
    vi.useFakeTimers({ shouldAdvanceTime: true });
    window.history.pushState({}, '', '/?filepath=%2Fwork%2Fa.excalidraw');
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    api = createFakeApi();
    notify = vi.fn();
    onBeforeWrite = undefined;
    infoMock.mockResolvedValue({ exists: true, modified: 100 });
    saveMock.mockResolvedValue({ success: true, modified: 200 });
    archiveMock.mockResolvedValue({ success: true });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    container.remove();
    vi.useRealTimers();
    vi.clearAllMocks();
    // mockResolvedValueOnce の使い残しが次のテストに漏れないようにする
    loadMock.mockReset();
    infoMock.mockReset();
    saveMock.mockReset();
  });

  it('URLのファイルを読み込んで初期データにし、読み込んだだけでは保存しない', async () => {
    loadMock.mockResolvedValue(fileResult([element('r1')]));

    const scene = await mount();

    expect(loadMock).toHaveBeenCalledWith('/work/a.excalidraw');
    expect((scene?.elements as any[]).map((e) => e.id)).toEqual(['r1']);
    expect(result.currentFilePath).toBe('/work/a.excalidraw');
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS * 2);
    expect(saveMock).not.toHaveBeenCalled();
  });

  it('編集から10秒後に1回だけ保存する（10秒以内の編集はまとめる）', async () => {
    loadMock.mockResolvedValue(fileResult([element('r1')]));
    await mount();

    edit([element('r1', { x: 5 })]);
    await vi.advanceTimersByTimeAsync(3000);
    edit([element('r1', { x: 9 })]);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS - 3000 - 100);
    expect(saveMock).not.toHaveBeenCalled();

    await vi.advanceTimersByTimeAsync(200);
    expect(saveMock).toHaveBeenCalledOnce();
    const [path, data, forceBackup] = saveMock.mock.calls[0];
    expect(path).toBe('/work/a.excalidraw');
    expect(data.elements[0].x).toBe(9);
    expect(forceBackup).toBe(false);
  });

  it('バージョンが変わっても内容が保存済みと同じなら保存しない', async () => {
    const original = element('r1');
    loadMock.mockResolvedValue(fileResult([original]));
    await mount();

    edit([{ ...original, version: 99, versionNonce: 99 }]);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS + 100);

    expect(saveMock).not.toHaveBeenCalled();
  });

  it('要素が変わらない onChange（スクロール・選択など）では保存処理を始めない', async () => {
    const elements = [element('r1')];
    loadMock.mockResolvedValue(fileResult(elements));
    await mount();

    result.handleChange(elements);
    result.handleChange(elements);
    result.handleChange(elements);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS + 100);

    expect(saveMock).not.toHaveBeenCalled();
  });

  it('削除は削除済みの印（isDeleted）として保存し、削除後に変更がなければ保存し続けない', async () => {
    loadMock.mockResolvedValue(fileResult([element('r1'), element('r2')]));
    await mount();

    edit([element('r1'), element('r2', { isDeleted: true })]);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS + 100);
    expect(saveMock).toHaveBeenCalledOnce();
    // 同時編集では「送らない」は「知らない」の意味になるため、削除は印として送る
    expect(saveMock.mock.calls[0][1].elements.map((e: any) => [e.id, e.isDeleted])).toEqual([
      ['r1', false],
      ['r2', true],
    ]);

    // 同じシーンで onChange が続いても再保存しない
    const scene = api.getSceneElementsIncludingDeleted();
    result.handleChange([...scene.map((e: any) => ({ ...e, versionNonce: e.versionNonce + 1000 }))]);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS + 100);
    expect(saveMock).toHaveBeenCalledOnce();
  });

  it('手動保存は内容が同じでもバックアップ付きで保存し、成功時だけ「保存しました」と通知する', async () => {
    loadMock.mockResolvedValue(fileResult([element('r1')]));
    await mount();

    await act(async () => result.saveNow());
    expect(saveMock).toHaveBeenCalledWith('/work/a.excalidraw', expect.anything(), true);
    expect(notify).toHaveBeenCalledWith('保存しました');

    notify.mockClear();
    saveMock.mockResolvedValueOnce({ success: false, message: 'disk full' });
    await act(async () => result.saveNow());
    expect(notify).toHaveBeenCalledWith('disk full', true);
    expect(notify).not.toHaveBeenCalledWith('保存しました');
  });

  it('すぐ保存（flushSave）は 10 秒を待たずに保存し、保存待ちをまとめる。バックアップは強制せず、通知も出さない', async () => {
    loadMock.mockResolvedValue(fileResult([element('r1')]));
    await mount();

    edit([element('r1', { x: 4 })]);
    let saved = false;
    await act(async () => {
      saved = await result.flushSave();
    });
    expect(saved).toBe(true);
    expect(saveMock).toHaveBeenCalledOnce();
    expect(saveMock.mock.calls[0][1].elements[0].x).toBe(4);
    expect(saveMock.mock.calls[0][2]).toBe(false);
    expect(notify).not.toHaveBeenCalled();

    // 保存待ちのタイマーは消えているので、10 秒後にもう一度保存しない
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS + 100);
    expect(saveMock).toHaveBeenCalledOnce();

    // 変更がなければ書かない
    await act(async () => {
      saved = await result.flushSave();
    });
    expect(saveMock).toHaveBeenCalledOnce();
  });

  it('ほかの人の保存は、編集していなくても数秒ごとに取り込み、自分の未保存の編集は消さない', async () => {
    const r1 = element('r1');
    loadMock.mockResolvedValueOnce(fileResult([r1], 100, { revision: 'rev1' }));
    await mount();

    edit([{ ...r1, x: 7, version: r1.version + 1 }]);
    infoMock.mockResolvedValue({ exists: true, modified: 150, revision: 'rev2' });
    loadMock.mockResolvedValueOnce(fileResult([r1, element('external')], 150, { revision: 'rev2' }));
    await vi.advanceTimersByTimeAsync(EXTERNAL_CHECK_INTERVAL_MS + 100);

    const scene = api.getSceneElementsIncludingDeleted();
    expect(scene.map((e: any) => e.id)).toEqual(['r1', 'external']);
    expect(scene[0].x).toBe(7);
    expect(api.updateScene).toHaveBeenLastCalledWith(expect.objectContaining({ captureUpdate: 'NEVER' }));
    expect(saveMock).not.toHaveBeenCalled();

    // 自分の編集は通常どおり 10 秒後に保存される（ほかの人の要素も含めて）
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS);
    expect(saveMock).toHaveBeenCalledOnce();
    const saved = saveMock.mock.calls[0][1].elements;
    expect(saved.map((e: any) => e.id)).toEqual(['r1', 'external']);
    expect(saved[0].x).toBe(7);
    expect(saveMock.mock.calls[0][2]).toBe(false);
    // 取り込みのたびに通知は出さない
    expect(notify).not.toHaveBeenCalled();
  });

  it('ほかの人の変更を取り込んだだけで、自分の変更がなければ保存しない', async () => {
    const r1 = element('r1');
    loadMock.mockResolvedValueOnce(fileResult([r1], 100, { revision: 'rev1' }));
    await mount();

    infoMock.mockResolvedValue({ exists: true, modified: 150, revision: 'rev2' });
    loadMock.mockResolvedValueOnce(fileResult([r1, element('external')], 150, { revision: 'rev2' }));
    await vi.advanceTimersByTimeAsync(EXTERNAL_CHECK_INTERVAL_MS + 100);
    // 実際の Excalidraw は updateScene で onChange を呼ぶ
    result.handleChange(api.getSceneElementsIncludingDeleted());
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS + 100);

    expect(api.getSceneElementsIncludingDeleted().map((e: any) => e.id)).toEqual(['r1', 'external']);
    expect(saveMock).not.toHaveBeenCalled();
  });

  it('更新日時が変わらなくてもリビジョンが変われば取り込む（SMB の更新日時キャッシュ対策）', async () => {
    const r1 = element('r1');
    loadMock.mockResolvedValueOnce(fileResult([r1], 100, { revision: 'rev1' }));
    infoMock.mockResolvedValue({ exists: true, modified: 100, revision: 'rev1' });
    await mount();
    await vi.advanceTimersByTimeAsync(EXTERNAL_CHECK_INTERVAL_MS + 100);
    expect(loadMock).toHaveBeenCalledOnce();

    infoMock.mockResolvedValue({ exists: true, modified: 100, revision: 'rev2' });
    loadMock.mockResolvedValueOnce(fileResult([r1, element('external')], 100, { revision: 'rev2' }));
    await vi.advanceTimersByTimeAsync(EXTERNAL_CHECK_INTERVAL_MS + 100);

    expect(api.getSceneElementsIncludingDeleted().map((e: any) => e.id)).toEqual(['r1', 'external']);
  });

  it('ほかの人が消した図形は、自分の画面からも消える', async () => {
    const r1 = element('r1');
    const r2 = element('r2');
    loadMock.mockResolvedValueOnce(fileResult([r1, r2], 100, { revision: 'rev1' }));
    await mount();

    infoMock.mockResolvedValue({ exists: true, modified: 150, revision: 'rev2' });
    loadMock.mockResolvedValueOnce(fileResult([r1, { ...r2, isDeleted: true, version: r2.version + 1 }], 150, { revision: 'rev2' }));
    await vi.advanceTimersByTimeAsync(EXTERNAL_CHECK_INTERVAL_MS + 100);

    expect(api.getSceneElements().map((e: any) => e.id)).toEqual(['r1']);
  });

  it('テキスト入力中の要素は、取り込みで上書きしない', async () => {
    const t1 = element('t1', { type: 'text', text: '' });
    loadMock.mockResolvedValueOnce(fileResult([t1], 100, { revision: 'rev1' }));
    await mount();

    edit([{ ...t1, text: '入力中', version: t1.version + 1 }]);
    api.setAppState({ editingTextElement: { id: 't1' } });
    infoMock.mockResolvedValue({ exists: true, modified: 150, revision: 'rev2' });
    loadMock.mockResolvedValueOnce(fileResult([{ ...t1, text: '他人の版', version: t1.version + 5 }], 150, { revision: 'rev2' }));
    await vi.advanceTimersByTimeAsync(EXTERNAL_CHECK_INTERVAL_MS + 100);

    expect(api.getSceneElementsIncludingDeleted()[0].text).toBe('入力中');
  });

  it('保存の応答で、ほかの人の変更をマージしたと分かったら読み込み直して取り込む', async () => {
    const r1 = element('r1');
    loadMock.mockResolvedValueOnce(fileResult([r1], 100, { revision: 'rev1' }));
    await mount();

    infoMock.mockResolvedValue({ exists: true, modified: 100, revision: 'rev1' });
    saveMock.mockResolvedValueOnce({ success: true, modified: 200, revision: 'rev3', mergedRemoteChanges: true });
    loadMock.mockResolvedValueOnce(fileResult([r1, element('mine'), element('by_other')], 200, { revision: 'rev3' }));
    edit([r1, element('mine')]);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS + 100);

    expect(saveMock).toHaveBeenCalledOnce();
    expect(loadMock).toHaveBeenCalledTimes(2);
    expect(api.getSceneElementsIncludingDeleted().map((e: any) => e.id)).toEqual(['r1', 'mine', 'by_other']);

    // 取り込んだ内容は保存済みなので、次の確認で再び読み込まない
    infoMock.mockResolvedValue({ exists: true, modified: 200, revision: 'rev3' });
    await vi.advanceTimersByTimeAsync(EXTERNAL_CHECK_INTERVAL_MS + 100);
    expect(loadMock).toHaveBeenCalledTimes(2);
  });

  it('書く直前に、書く内容を知らせる（書き込みが失敗しても知らせ、知らせ先のエラーで保存を止めない）', async () => {
    loadMock.mockResolvedValue(fileResult([element('r1')], 100));
    saveMock.mockResolvedValueOnce({ success: false, message: 'サーバーにつながりません' });
    onBeforeWrite = vi.fn(() => {
      throw new Error('控えの失敗');
    });
    vi.spyOn(console, 'error').mockImplementation(() => undefined);
    await mount();

    edit([element('r1', { x: 3 })]);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS + 100);
    expect(onBeforeWrite).toHaveBeenCalledOnce();
    expect(onBeforeWrite!.mock.calls[0][0]).toBe('/work/a.excalidraw');
    expect(onBeforeWrite!.mock.calls[0][1].elements[0].x).toBe(3);
    expect(saveMock).toHaveBeenCalledOnce();
    expect(saveMock.mock.invocationCallOrder[0]).toBeGreaterThan(onBeforeWrite!.mock.invocationCallOrder[0]);
    expect(notify).toHaveBeenCalledWith('サーバーにつながりません', true);

    // 内容が保存済みと同じで書かないときは、知らせない
    await act(async () => {
      await result.flushSave();
    });
    expect(onBeforeWrite).toHaveBeenCalledTimes(2); // 前回は失敗したので、まだ保存済みではない
    await act(async () => {
      await result.flushSave();
    });
    expect(onBeforeWrite).toHaveBeenCalledTimes(2);
  });

  it('ほかの人が保存中（ロック）で保存できなければ、少し待って保存し直す', async () => {
    loadMock.mockResolvedValue(fileResult([element('r1')], 100));
    saveMock.mockResolvedValueOnce({ success: false, locked: true, message: '他の人が保存中です' });
    await mount();

    edit([element('r1', { x: 3 })]);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS + 100);
    expect(saveMock).toHaveBeenCalledOnce();
    expect(notify).not.toHaveBeenCalledWith(expect.anything(), true);

    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS + 100);
    expect(saveMock).toHaveBeenCalledTimes(2);
    expect(saveMock.mock.calls[1][1].elements[0].x).toBe(3);
  });

  it('自分の保存による更新日時・リビジョンの変化は外部更新とみなさない', async () => {
    loadMock.mockResolvedValue(fileResult([element('r1')], 100, { revision: 'rev1' }));
    infoMock.mockResolvedValue({ exists: true, modified: 100, revision: 'rev1' });
    saveMock.mockResolvedValue({ success: true, modified: 200, revision: 'rev-saved' });
    await mount();

    edit([element('r1', { x: 1 })]);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS + 100);
    expect(saveMock).toHaveBeenCalledOnce();

    infoMock.mockResolvedValue({ exists: true, modified: 200, revision: 'rev-saved' });
    await vi.advanceTimersByTimeAsync(6000);
    edit([element('r1', { x: 2 })]);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS + 100);

    expect(loadMock).toHaveBeenCalledOnce();
    expect(saveMock).toHaveBeenCalledTimes(2);
  });

  it('読み込みに失敗したファイルは、空の図面で上書きしないよう保存を止める', async () => {
    loadMock.mockRejectedValue({ status: 400, error: { error_type: 'json_syntax', message: 'JSON構文エラー' } });
    await mount();

    expect(notify).toHaveBeenCalledWith(expect.stringContaining('ファイルを読み込めませんでした'), true);
    edit([element('new')]);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS + 100);
    await act(async () => result.saveNow());

    expect(saveMock).not.toHaveBeenCalled();
  });

  it('存在しないファイルは新規ファイルとして始め、編集すると保存する', async () => {
    loadMock.mockResolvedValue(null);
    infoMock.mockResolvedValue({ exists: false, modified: 0 });
    await mount();

    edit([element('first')]);
    await vi.advanceTimersByTimeAsync(SAVE_DELAY_MS + 100);

    expect(saveMock).toHaveBeenCalledOnce();
  });

  it('Vault内の .excalidraw は .excalidraw.md に変換して開き直し、元ファイルを退避する', async () => {
    loadMock.mockResolvedValue(fileResult([element('r1')], 100, { shouldMigrateToMarkdown: true }));
    await mount();
    await vi.advanceTimersByTimeAsync(0);

    expect(saveMock).toHaveBeenCalledWith('/work/a.excalidraw.md', expect.anything(), true);
    expect(archiveMock).toHaveBeenCalledWith('/work/a.excalidraw');
    expect(result.currentFilePath).toBe('/work/a.excalidraw.md');
    expect(new URL(window.location.href).searchParams.get('filepath')).toBe('/work/a.excalidraw.md');
  });
});
