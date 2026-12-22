/**
 * 設定ユーティリティのテスト
 * - デフォルト設定の生成
 * - Tailscaleホスト名やExcalidraw URLの解決検証
 */
import { describe, it, expect } from 'vitest';
import {
  DEFAULT_TAILSCALE_HOST,
  DEFAULT_BASE_PATH,
  getExcalidrawUrl,
  getApiBaseUrl,
} from './config';
import { AppSettings } from '../types';

describe('config utils', () => {
  const dummySettings: AppSettings = {
    serverHost: DEFAULT_TAILSCALE_HOST,
    serverPort: '8001',
    excalidrawPort: '3001',
    basePath: DEFAULT_BASE_PATH,
    theme: 'dark',
  };

  it('Excalidraw URLが正しく構築されること', () => {
    const url = getExcalidrawUrl(dummySettings, '/Users/mine/000_work/diagram.excalidraw');
    const { hostname, port, searchParams } = new URL(url);
    expect(hostname).toBe(DEFAULT_TAILSCALE_HOST);
    expect(port).toBe('3001');
    // Excalidraw アプリが読む引数は filepath（違う名前だと、図面を開かず空の画面になる）
    expect(searchParams.get('filepath')).toBe('/Users/mine/000_work/diagram.excalidraw');
  });

  it('別ホスト指定時にAPIベースURLが絶対パスで構築されること', () => {
    const url = getApiBaseUrl(dummySettings);
    expect(url).toContain(DEFAULT_TAILSCALE_HOST);
    expect(url).toContain('8001');
  });
});
