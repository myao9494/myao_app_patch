import { describe, expect, it, vi } from 'vitest';

import { collectPlugins, createSaveListeners, flattenMenuItems } from './pluginRegistry';

const Dummy = () => null;

describe('collectPlugins（plugins/<名前>/index.tsx から読み込んだものを並べる）', () => {
  it('id と Component を持つものだけを、id の順に並べる', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const plugins = collectPlugins({
      '../plugins/zeta/index.tsx': { id: 'zeta', Component: Dummy },
      '../plugins/alpha/index.tsx': { id: 'alpha', Component: Dummy },
      '../plugins/broken/index.tsx': { id: 'broken' },
      '../plugins/empty/index.tsx': undefined,
    });
    expect(plugins.map((p) => p.id)).toEqual(['alpha', 'zeta']);
    expect(error).toHaveBeenCalledTimes(2);
    error.mockRestore();
  });

  it('同じ id が 2 つあれば、先の 1 つだけ', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const plugins = collectPlugins({
      '../plugins/a/index.tsx': { id: 'same', Component: Dummy },
      '../plugins/b/index.tsx': { id: 'same', Component: Dummy },
    });
    expect(plugins).toHaveLength(1);
    error.mockRestore();
  });
});

describe('flattenMenuItems（プラグインがハンバーガーメニューに足す項目）', () => {
  const noop = () => {};

  it('プラグインの id の順、各プラグインの中は渡した順に並べる。キーはプラグインの id 付き', () => {
    const items = flattenMenuItems({
      zeta: [{ id: 'z1', label: 'Z の項目', onSelect: noop }],
      alpha: [
        { id: 'a1', label: 'A の 1', onSelect: noop },
        { id: 'a2', label: 'A の 2', onSelect: noop },
      ],
    });
    expect(items.map((item) => item.key)).toEqual(['alpha:a1', 'alpha:a2', 'zeta:z1']);
    expect(items.map((item) => item.label)).toEqual(['A の 1', 'A の 2', 'Z の項目']);
  });

  it('項目がなければ空（このときハンバーガーメニューは Excalidraw の既定と同じ並び）', () => {
    expect(flattenMenuItems({})).toEqual([]);
    expect(flattenMenuItems({ alpha: [] })).toEqual([]);
  });

  it('形が正しくない項目は飛ばす（プラグインの不具合で本体のメニューを壊さない）', () => {
    const error = vi.spyOn(console, 'error').mockImplementation(() => {});
    const items = flattenMenuItems({
      alpha: [
        { id: 'ok', label: '正しい', onSelect: noop },
        { id: 'no-label', label: '', onSelect: noop },
        { id: 'no-action', label: '押せない' } as never,
      ],
    });
    expect(items.map((item) => item.id)).toEqual(['ok']);
    expect(error).toHaveBeenCalledTimes(2);
    error.mockRestore();
  });
});

describe('createSaveListeners（保存の直前の知らせ）', () => {
  const event = { filePath: '/share/board.excalidraw', data: { type: 'excalidraw', version: 2, source: 't', elements: [], appState: {}, files: {} } };

  it('登録した相手すべてに知らせ、止めたら知らせない', () => {
    const listeners = createSaveListeners();
    const first = vi.fn();
    const second = vi.fn();
    const stop = listeners.subscribe(first);
    listeners.subscribe(second);
    listeners.emit(event);
    stop();
    listeners.emit(event);
    expect(first).toHaveBeenCalledTimes(1);
    expect(first).toHaveBeenCalledWith(event);
    expect(second).toHaveBeenCalledTimes(2);
  });

  it('1 つの相手のエラーで、ほかの相手と保存を止めない', () => {
    const listeners = createSaveListeners();
    const after = vi.fn();
    const error = vi.spyOn(console, 'error').mockImplementation(() => undefined);
    listeners.subscribe(() => {
      throw new Error('壊れたプラグイン');
    });
    listeners.subscribe(after);
    expect(() => listeners.emit(event)).not.toThrow();
    expect(after).toHaveBeenCalledOnce();
    expect(error).toHaveBeenCalled();
    error.mockRestore();
  });
});
