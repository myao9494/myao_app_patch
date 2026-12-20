// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { getSessionToken, installSessionTokenFetch, resetSessionTokenForTests } from './sessionToken';

describe('危険な操作のトークン', () => {
  let calls: { url: string; init?: RequestInit }[];
  let runReplies: number[];
  const originalFetch = globalThis.fetch;

  beforeEach(() => {
    calls = [];
    runReplies = [];
    resetSessionTokenForTests();
    let issued = 0;
    globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
      const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
      calls.push({ url, init });
      if (url.endsWith('/api/session')) {
        issued += 1;
        return new Response(JSON.stringify({ token: `tok${issued}` }), { status: 200 });
      }
      const status = runReplies.shift() ?? 200;
      return new Response('{}', { status });
    }) as typeof fetch;
    installSessionTokenFetch();
  });

  afterEach(() => {
    globalThis.fetch = originalFetch;
  });

  it('同じオリジンの /api への書き込みにはトークンを付ける（読むだけ・ほかのサイトには付けない）', async () => {
    await fetch('/api/open/execute', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' });
    await fetch('/api/files?path=x');
    await fetch('https://example.com/api/x', { method: 'POST' });
    const execute = calls.find((call) => call.url === '/api/open/execute');
    const headers = new Headers(execute?.init?.headers);
    expect(headers.get('X-Session-Token')).toBe('tok1');
    expect(headers.get('Content-Type')).toBe('application/json');
    expect(new Headers(calls.find((call) => call.url === '/api/files?path=x')?.init?.headers).get('X-Session-Token')).toBeNull();
    expect(new Headers(calls.find((call) => call.url.startsWith('https://'))?.init?.headers).get('X-Session-Token')).toBeNull();
  });

  it('403（サーバーを起動し直した）なら、トークンを取り直して1回だけ送り直す', async () => {
    runReplies = [403, 200];
    const response = await fetch('/api/open/smart', { method: 'POST', body: '{}' });
    expect(response.status).toBe(200);
    const smart = calls.filter((call) => call.url === '/api/open/smart');
    expect(smart.map((call) => new Headers(call.init?.headers).get('X-Session-Token'))).toEqual(['tok1', 'tok2']);
  });

  it('ターミナルの WebSocket 用にトークンを取れる（控えたものを使い回す）', async () => {
    expect(await getSessionToken()).toBe('tok1');
    expect(await getSessionToken()).toBe('tok1');
    expect(calls.filter((call) => call.url.endsWith('/api/session'))).toHaveLength(1);
  });
});
