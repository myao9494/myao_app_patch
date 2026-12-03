/**
 * WIP ボードを「フォルダを消すだけで外せる」状態に保つための境界のテスト（フロントエンド側）
 *
 * - 本体（plugins/wip-board/ の外）は WIP ボードの名前を一切含まない（PluginHost が自動で読み込む）
 * - WIP ボードはアプリの本体のコードを import しない（ライブラリだけ）。e2e/ は本体の E2E の補助関数を使ってよい
 */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const ROOT = path.resolve(__dirname, '../..');
const FEATURE = path.join(ROOT, 'plugins', 'wip-board');
const SKIP = new Set(['node_modules', 'dist', '.git', 'backend', 'test-results', 'playwright-report', 'docs']);

const sourceFiles = (dir: string): string[] =>
  fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return SKIP.has(entry.name) || entry.name.startsWith('.') ? [] : sourceFiles(full);
    }
    return /\.(ts|tsx|json|scss)$/.test(entry.name) && !entry.name.startsWith('package') ? [full] : [];
  });

const importsOf = (file: string) =>
  Array.from(fs.readFileSync(file, 'utf-8').matchAll(/(?:import|from)\s*\(?\s*['"]([^'"]+)['"]/g), (m) => m[1]);

describe('WIP ボードの境界', () => {
  it('本体は WIP ボードの名前を含まない', () => {
    const referrers = sourceFiles(ROOT)
      .filter((file) => !file.startsWith(FEATURE))
      .filter((file) => /wip-board|wipBoard|WipBoard/.test(fs.readFileSync(file, 'utf-8')))
      .map((file) => path.relative(ROOT, file));
    expect(referrers).toEqual([]);
  });

  it('WIP ボード（e2e/ 以外）はフォルダの外のアプリのコードを import しない', () => {
    const offenders = sourceFiles(FEATURE)
      .filter((file) => !file.includes(`${path.sep}e2e${path.sep}`))
      .flatMap((file) =>
        importsOf(file)
          .filter((spec) => spec.startsWith('..'))
          .map((spec) => `${path.basename(file)}: ${spec}`),
      );
    expect(offenders).toEqual([]);
  });
});
