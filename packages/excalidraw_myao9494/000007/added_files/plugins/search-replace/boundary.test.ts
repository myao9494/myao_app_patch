/**
 * 検索・置換プラグインを「フォルダを消すだけで外せる」状態に保つための境界のテスト
 *
 * - 本体（plugins/search-replace/ の外）はこのプラグインの名前を含まない（PluginHost が自動で読み込む）
 * - このプラグイン（e2e/ 以外）はアプリの本体のコードも、ほかのプラグインも import しない（ライブラリだけ）
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../..');
const FEATURE = path.join(ROOT, 'plugins', 'search-replace');
const SKIP = new Set(['node_modules', 'dist', '.git', 'backend', 'test-results', 'playwright-report', 'docs']);

const sourceFiles = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) return SKIP.has(entry.name) || entry.name.startsWith('.') ? [] : sourceFiles(full);
    return /\.(ts|tsx|json|scss)$/.test(entry.name) && !entry.name.startsWith('package') ? [full] : [];
  });

describe('検索・置換プラグインの境界', () => {
  it('本体はこのプラグインの名前を含まない', () => {
    const referrers = sourceFiles(ROOT)
      .filter((file) => !file.startsWith(FEATURE))
      .filter((file) => /search-replace|SearchReplace|searchReplace/.test(fs.readFileSync(file, 'utf-8')))
      .map((file) => path.relative(ROOT, file));
    expect(referrers).toEqual([]);
  });

  it('このプラグイン（e2e/ 以外）はフォルダの外のコードを import しない', () => {
    const offenders = sourceFiles(FEATURE)
      .filter((file) => !file.includes(`${path.sep}e2e${path.sep}`))
      .flatMap((file) =>
        Array.from(fs.readFileSync(file, 'utf-8').matchAll(/(?:import|from)\s*\(?\s*['"]([^'"]+)['"]/g), (m) => m[1])
          .filter((spec) => spec.startsWith('..'))
          .map((spec) => `${path.basename(file)}: ${spec}`),
      );
    expect(offenders).toEqual([]);
  });
});
