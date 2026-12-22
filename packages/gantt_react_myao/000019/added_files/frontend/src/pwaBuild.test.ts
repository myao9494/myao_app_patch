/**
 * コミットしている dist の PWA の部品のテスト
 */
import { readdirSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';

describe('dist の PWA の部品', () => {
  it('ビルドした場所のパスで名前が変わる workbox のファイルを、sw.js と別に作らないこと', () => {
    const files = readdirSync(resolve(__dirname, '../dist'));

    expect(files).toContain('sw.js');
    expect(files.filter((file) => file.startsWith('workbox-'))).toEqual([]);
  });
});
