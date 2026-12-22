/**
 * バックエンドAPIクライアントのテスト（通信は偽の fetch に差し替える）
 * - 本文検索とファイル名検索を同時に始め、結果をまとめること
 * - 中止した検索が結果を返さないこと（後から打った語の結果を、前の検索が上書きしない）
 */
import { afterEach, describe, expect, it, vi } from 'vitest';
import { searchFiles } from './client';
import type { AppSettings } from '../types';

const settings: AppSettings = {
  serverHost: 'example.test',
  serverPort: '8001',
  excalidrawPort: '3001',
  basePath: '/work',
  theme: 'dark',
};

/** 検索の種類ごとの応答を決めた偽の fetch。応答を返すまで待たせられるよう、返すきっかけは呼び出し側が持つ */
function stubSearches(respond: (kind: 'content' | 'name') => Promise<unknown>) {
  const requests: URL[] = [];
  vi.stubGlobal('fetch', async (input: string) => {
    const url = new URL(input);
    requests.push(url);
    const body = await respond(url.pathname.endsWith('/fulltext-search') ? 'content' : 'name');
    return { ok: true, json: async () => body };
  });
  return requests;
}

const contentHit = { name: 'a.md', path: '/work/a.md', type: 'file', snippet: '本文' };
const nameHit = { name: 'b.md', path: '/work/b.md', is_directory: false };

describe('searchFiles', () => {
  afterEach(() => vi.unstubAllGlobals());

  it('本文検索の結果に、ファイル名だけで見つかったものを重複なしで続けること', async () => {
    stubSearches(async (kind) =>
      kind === 'content' ? { results: [contentHit] } : { items: [{ ...contentHit, is_directory: false }, nameHit] },
    );

    const results = await searchFiles('a', settings);

    expect(results.map((item) => [item.path, item.snippet])).toEqual([['/work/a.md', '本文'], ['/work/b.md', undefined]]);
  });

  it('本文検索の応答を待たずにファイル名検索も始め、依存ライブラリなどのフォルダは除くこと', async () => {
    let finishContent = (_: unknown) => {};
    const contentResponse = new Promise((resolve) => { finishContent = resolve; });
    const requests = stubSearches((kind) => (kind === 'content' ? contentResponse : Promise.resolve({ items: [nameHit] })));

    const searching = searchFiles('a', settings);

    expect(requests.map((url) => url.pathname)).toEqual(['/api/fulltext-search', '/api/search']);
    expect(requests[1].searchParams.get('ignore')?.split(',')).toEqual(expect.arrayContaining(['node_modules', '.venv']));
    finishContent({ results: [] });
    expect(await searching).toHaveLength(1);
  });

  it('片方の検索が失敗しても、もう片方の結果を返すこと', async () => {
    vi.spyOn(console, 'warn').mockImplementation(() => {});
    stubSearches((kind) => (kind === 'content' ? Promise.reject(new Error('停止中')) : Promise.resolve({ items: [nameHit] })));

    expect(await searchFiles('a', settings)).toHaveLength(1);
  });

  it('中止した検索は、応答が届いたあとでも結果を返さないこと', async () => {
    let finish = (_: unknown) => {};
    const response = new Promise((resolve) => { finish = resolve; });
    stubSearches(() => response);
    const controller = new AbortController();

    const searching = searchFiles('a', settings, controller.signal);
    controller.abort();
    finish({ results: [contentHit], items: [] });

    await expect(searching).rejects.toThrow();
  });
});
