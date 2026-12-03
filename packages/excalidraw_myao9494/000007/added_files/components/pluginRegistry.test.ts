import { describe, expect, it, vi } from 'vitest';

import { collectPlugins } from './pluginRegistry';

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
