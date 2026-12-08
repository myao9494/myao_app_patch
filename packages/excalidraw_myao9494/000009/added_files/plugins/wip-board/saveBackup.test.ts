/**
 * 保存のたびの、人ごとの控え（saveBackup.ts）のテスト。API はモックする
 */
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import React, { act } from 'react';
import { createRoot } from 'react-dom/client';

vi.mock('./api', () => ({ fetchMe: vi.fn(), postBackup: vi.fn() }));

import * as api from './api';
import { useSaveBackup, type SaveEvent } from './saveBackup';

const fetchMeMock = vi.mocked(api.fetchMe);
const postBackupMock = vi.mocked(api.postBackup);
const FILE = '\\\\server\\share\\チーム.excalidraw.md';
const DATA = { type: 'excalidraw', elements: [{ id: 'a' }] };

/** 本体の subscribeSave の代わり（知らせる相手を 1 つ持つ） */
const makeHost = () => {
  const listeners = new Set<(event: SaveEvent) => void>();
  return {
    subscribe: (listener: (event: SaveEvent) => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    save: (filePath = FILE) => listeners.forEach((listener) => listener({ filePath, data: DATA })),
    count: () => listeners.size,
  };
};

describe('useSaveBackup', () => {
  let container: HTMLDivElement;
  let root: ReturnType<typeof createRoot>;
  let host: ReturnType<typeof makeHost>;

  const Harness = ({ enabled, filePath = FILE }: { enabled: boolean; filePath?: string | null }) => {
    useSaveBackup(host.subscribe, filePath, enabled);
    return null;
  };
  const render = async (props: { enabled: boolean; filePath?: string | null }) => {
    await act(async () => {
      root.render(React.createElement(Harness, props));
    });
  };

  beforeEach(() => {
    window.localStorage.clear();
    container = document.createElement('div');
    root = createRoot(container);
    host = makeHost();
    fetchMeMock.mockResolvedValue({ userId: 3, login: 'sato', memberKey: 'sato', memberName: '佐藤' });
    postBackupMock.mockResolvedValue({ path: '/local/sato/x.excalidraw' });
  });

  afterEach(async () => {
    await act(async () => root.unmount());
    vi.clearAllMocks();
  });

  it('WIP の設定がある図面では、保存のたびに、わかった人で控えを送る', async () => {
    await render({ enabled: true });
    host.save();
    host.save();
    expect(postBackupMock).toHaveBeenCalledTimes(2);
    expect(postBackupMock).toHaveBeenCalledWith(FILE, 'sato', DATA);
  });

  it('WIP の設定がない図面・ほかの図面の保存では、控えを作らない（今まで通り）', async () => {
    await render({ enabled: false });
    host.save();
    expect(host.count()).toBe(0);
    expect(fetchMeMock).not.toHaveBeenCalled();

    await render({ enabled: true });
    host.save('/other.excalidraw');
    expect(postBackupMock).not.toHaveBeenCalled();
  });

  it('Redmine や共有フォルダにつながらなくても、前に覚えた人で控える。一度もわからなければ null（PC のログイン名）', async () => {
    await render({ enabled: true });
    await act(async () => root.unmount());
    root = createRoot(container);

    fetchMeMock.mockRejectedValue(new Error('つながりません'));
    await render({ enabled: true });
    host.save();
    expect(postBackupMock).toHaveBeenLastCalledWith(FILE, 'sato', DATA);

    window.localStorage.clear();
    await act(async () => root.unmount());
    root = createRoot(container);
    await render({ enabled: true });
    host.save();
    expect(postBackupMock).toHaveBeenLastCalledWith(FILE, null, DATA);
  });

  it('控えの失敗は投げない（保存を止めない）', async () => {
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => undefined);
    postBackupMock.mockRejectedValue(new Error('ディスクがいっぱい'));
    await render({ enabled: true });
    expect(() => host.save()).not.toThrow();
    await act(async () => {});
    expect(warn).toHaveBeenCalled();
    warn.mockRestore();
  });
});
