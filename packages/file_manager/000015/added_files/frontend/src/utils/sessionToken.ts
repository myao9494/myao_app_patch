/**
 * ターミナル・プログラムの実行・OS のアプリでの起動に付けるトークン
 * - GET /api/session で受け取る（バックエンドは同じオリジンの画面にだけ渡す）。サーバーを起動し直すと変わる
 * - installSessionTokenFetch: 同じオリジンの /api/ への書き込み（POST/PUT/PATCH/DELETE）に X-Session-Token を付ける。
 *   403 なら（サーバーを起動し直してトークンが変わった）、取り直して1回だけ送り直す
 * - ターミナルの WebSocket はヘッダーを付けられないので、getSessionToken() の値を ?token= に付ける
 */
import { API_BASE_URL } from '../config';

const TOKEN_HEADER = 'X-Session-Token';
const UNSAFE_METHODS = new Set(['POST', 'PUT', 'PATCH', 'DELETE']);

let token: string | null = null;
let rawFetch: typeof fetch | null = null;
let installed = false;

/** テスト用: 控えたトークンと、組み込みを外す */
export function resetSessionTokenForTests(): void {
  token = null;
  rawFetch = null;
  installed = false;
}

async function fetchToken(): Promise<string> {
  const response = await (rawFetch ?? globalThis.fetch)(`${API_BASE_URL}/api/session`);
  if (!response.ok) {
    throw new Error(`トークンを受け取れませんでした（${response.status}）`);
  }
  const body = await response.json();
  token = String(body?.token ?? '');
  return token;
}

/** 取り直す（ターミナルはつなぐたびに使う） */
export function refreshSessionToken(): Promise<string> {
  return fetchToken();
}

export async function getSessionToken(): Promise<string> {
  return token ?? fetchToken();
}

function needsToken(url: string, method: string): boolean {
  if (!UNSAFE_METHODS.has(method.toUpperCase())) {
    return false;
  }
  try {
    const parsed = new URL(url, window.location.origin);
    return parsed.origin === window.location.origin && parsed.pathname.startsWith('/api/');
  } catch {
    return false;
  }
}

export function installSessionTokenFetch(): void {
  if (installed) {
    return;
  }
  installed = true;
  const original = globalThis.fetch;
  rawFetch = original;
  globalThis.fetch = async function (input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
    const method = init?.method ?? (input instanceof Request ? input.method : 'GET');
    if (!needsToken(url, method)) {
      return original(input, init);
    }
    const send = (value: string) => {
      const headers = new Headers(init?.headers ?? (input instanceof Request ? input.headers : undefined));
      headers.set(TOKEN_HEADER, value);
      return original(input, { ...init, headers });
    };
    const response = await send(await getSessionToken());
    if (response.status !== 403) {
      return response;
    }
    return send(await fetchToken());
  } as typeof fetch;
}
