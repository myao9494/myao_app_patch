import { afterEach, describe, expect, it, vi } from 'vitest';

import {
  REDIRECT_SERVICE_BASE_URL,
  handleStickyNoteLink,
  openPathWithFallback,
} from './linkHandler';
import { resetSessionToken } from './backendApi';

/** /api/session にはトークンを、ほかには reply を返す fetch のモック */
const mockFetchWithSession = (reply: () => Partial<Response> | Promise<Partial<Response>>) =>
  vi.spyOn(globalThis, 'fetch').mockImplementation(async (input) => {
    if (String(input) === '/api/session') {
      return { ok: true, status: 200, json: async () => ({ token: 'tok' }) } as Response;
    }
    return (await reply()) as Response;
  });

const tokenHeaders = { 'Content-Type': 'application/json', 'X-Session-Token': 'tok' };

const createPopup = () => ({
  location: { href: '' },
  closed: false,
  close: vi.fn(),
}) as unknown as Window;

describe('openPathWithFallback', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('port 8001が応答する場合はリダイレクトサービスを優先する', async () => {
    const fetchMock = vi.spyOn(globalThis, 'fetch').mockResolvedValue({} as Response);
    const popup = createPopup();

    const method = await openPathWithFallback('/tmp/test file.pdf', popup);

    expect(method).toBe('redirect-service');
    expect(fetchMock).toHaveBeenCalledWith(
      `${REDIRECT_SERVICE_BASE_URL}/api/config`,
      expect.objectContaining({ method: 'GET', mode: 'no-cors' }),
    );
    expect(popup.location.href).toBe(
      `${REDIRECT_SERVICE_BASE_URL}/api/open-path?path=%2Ftmp%2Ftest%20file.pdf`,
    );
    expect(popup.close).not.toHaveBeenCalled();
  });

  it('port 8001がない場合は同梱FastAPIのOSハンドラーへフォールバックする（トークンを付ける）', async () => {
    resetSessionToken();
    const fetchMock = vi.spyOn(globalThis, 'fetch')
      .mockRejectedValueOnce(new TypeError('connection refused'))
      .mockResolvedValueOnce({ ok: true, status: 200, json: async () => ({ token: 'tok' }) } as Response)
      .mockResolvedValueOnce({
        ok: true,
        json: async () => ({ success: true, targetType: 'file' }),
      } as Response);
    const popup = createPopup();

    const method = await openPathWithFallback('/tmp/test.pdf', popup);

    expect(method).toBe('system-handler');
    expect(popup.close).toHaveBeenCalledOnce();
    expect(fetchMock).toHaveBeenLastCalledWith('/api/open-file', {
      method: 'POST',
      headers: tokenHeaders,
      body: JSON.stringify({ filepath: '/tmp/test.pdf' }),
    });
  });
});

describe('handleStickyNoteLink', () => {
  afterEach(() => {
    vi.restoreAllMocks();
  });

  it('cmdリンクは、実行するコマンドと作業フォルダを見せて確かめてから、図面のフォルダで実行する', async () => {
    resetSessionToken();
    const confirmMock = vi.spyOn(window, 'confirm').mockReturnValue(true);
    const fetchMock = mockFetchWithSession(() => ({
      ok: true,
      json: async () => ({ success: true, command: 'python a.py' }),
    }));

    await handleStickyNoteLink('cmd python &quot;a b.py&quot;', 'C:\\work\\dir');

    expect(confirmMock).toHaveBeenCalledOnce();
    const message = confirmMock.mock.calls[0][0] as string;
    expect(message).toContain('python "a b.py"');
    expect(message).toContain('C:/work/dir');
    expect(fetchMock).toHaveBeenCalledWith('/api/run-command', {
      method: 'POST',
      headers: tokenHeaders,
      body: JSON.stringify({ command: 'cmd python "a b.py"', working_directory: 'C:/work/dir' }),
    });
  });

  it('cmdリンクの確認でやめたら、実行しない', async () => {
    vi.spyOn(window, 'confirm').mockReturnValue(false);
    const fetchMock = vi.spyOn(globalThis, 'fetch');

    await handleStickyNoteLink('cmd rm -rf ~', '/work');

    expect(fetchMock).not.toHaveBeenCalled();
  });

  it('サーバーを起動し直してトークンが変わっていたら、取り直して1回だけ送り直す', async () => {
    resetSessionToken();
    vi.spyOn(window, 'confirm').mockReturnValue(true);
    let runs = 0;
    const fetchMock = mockFetchWithSession(() => {
      runs += 1;
      return runs === 1
        ? { ok: false, status: 403, json: async () => ({ detail: 'token' }) }
        : { ok: true, status: 200, json: async () => ({ success: true }) };
    });
    await handleStickyNoteLink('cmd echo 1', '/work');
    await handleStickyNoteLink('cmd echo 2', '/work');
    const sessions = fetchMock.mock.calls.filter(([url]) => url === '/api/session').length;
    // 1回目: 取る → 403 → 取り直す → 成功。2回目: 控えたトークンをそのまま使う
    expect(sessions).toBe(2);
    expect(runs).toBe(3);
  });

  it('相対パスのExcalidrawリンクは図面のフォルダ基準で新しいタブに開く', async () => {
    window.history.pushState({}, '', '/?filepath=%2Fwork%2Fmain.excalidraw');
    const openMock = vi.spyOn(window, 'open').mockReturnValue(null);

    await handleStickyNoteLink('../other/sub.excalidraw', '/work/dir');

    const openedUrl = new URL(openMock.mock.calls[0][0] as string);
    expect(openedUrl.searchParams.get('filepath')).toBe('/work/other/sub.excalidraw');
    expect(openMock.mock.calls[0][1]).toBe('_blank');
  });

  it('http(s)リンクはそのまま新しいタブで開く', async () => {
    const openMock = vi.spyOn(window, 'open').mockReturnValue(null);

    await handleStickyNoteLink('  https://example.com/a  ');

    expect(openMock).toHaveBeenCalledWith('https://example.com/a', '_blank');
  });

  it('obsidian:// はバックエンドのopen-urlに POST で渡す（トークンを付ける）', async () => {
    resetSessionToken();
    const fetchMock = mockFetchWithSession(() => ({ ok: true, status: 200 }));

    await handleStickyNoteLink('obsidian://open?vault=v&file=a');

    expect(fetchMock).toHaveBeenCalledWith('/api/open-url', {
      method: 'POST',
      headers: tokenHeaders,
      body: JSON.stringify({ url: 'obsidian://open?vault=v&file=a' }),
    });
  });
});
