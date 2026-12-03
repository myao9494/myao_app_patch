/**
 * 同時編集の E2E テスト（e2e/）の設定
 *
 * 「各自の PC の localhost で FastAPI が動き、ファイルサーバー上の同じフォルダを読み書きする」構成を、
 * 1 台の Mac 上で FastAPI を 3 つ（3201〜3203）起動して再現する。各テストは一時フォルダを共有フォルダに見立てる。
 * FastAPI は git 管理の dist/ を配信するので、`npm run test:e2e` はビルドしてから実行する。
 * ブラウザはインストール済みの Google Chrome を使う（Playwright のブラウザのダウンロードは不要）。
 */
import fs from 'node:fs';
import path from 'node:path';
import { defineConfig } from '@playwright/test';

export const E2E_PORTS = [3201, 3202, 3203];

/**
 * 追加機能（plugins/<名前>/e2e/server-env.json）が E2E の FastAPI に渡したい環境変数をまとめる
 * （本体はプラグインの名前を知らない。プラグインを外せば、その環境変数も渡さなくなる）
 */
const pluginServerEnv = (): Record<string, string> => {
  const pluginsDir = path.join(__dirname, 'plugins');
  if (!fs.existsSync(pluginsDir)) return {};
  return Object.assign(
    {},
    ...fs.readdirSync(pluginsDir).map((name) => {
      const file = path.join(pluginsDir, name, 'e2e', 'server-env.json');
      return fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf-8')) : {};
    }),
  );
};

const python = process.platform === 'win32' ? 'backend\\.venv\\Scripts\\python.exe' : 'backend/.venv/bin/python';

export default defineConfig({
  // 本体の e2e/ と、各プラグインの plugins/<名前>/e2e/
  testDir: '.',
  testMatch: ['e2e/**/*.spec.ts', 'plugins/*/e2e/**/*.spec.ts'],
  testIgnore: ['**/node_modules/**'],
  // 自動保存 10 秒・確認 3 秒の実際の間隔で試すため、1 件ごとの制限時間は長めにする
  timeout: 120_000,
  expect: { timeout: 30_000 },
  fullyParallel: true,
  workers: 3,
  retries: 0,
  reporter: [['list']],
  use: {
    channel: 'chrome',
    headless: true,
    viewport: { width: 1280, height: 800 },
    trace: 'retain-on-failure',
  },
  webServer: E2E_PORTS.map((port) => ({
    command: `${python} -m uvicorn backend.main:app --port ${port}`,
    url: `http://localhost:${port}/api/ecosystem`,
    reuseExistingServer: false,
    timeout: 30_000,
    env: pluginServerEnv(),
  })),
});
