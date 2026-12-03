/**
 * プラグインの一覧を作る（PluginHost が plugins/<名前>/index.tsx から読み込んだものを並べる）
 *
 * プラグインは index.tsx の default で { id, Component } を出す。Component には DrawPluginProps を渡す。
 * 形が正しくないもの・id が重なるものは、コンソールに出して飛ばす（本体は止めない）。
 * Excalidraw 本体に依存しない（テスト環境で読めるように、PluginHost.tsx と分けている）。
 */
import type { ComponentType } from 'react';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';

/** プラグインに渡すもの（本体とプラグインの約束はこれだけ） */
export interface DrawPluginProps {
  /** 図面の操作（読み込みが終わるまでは null） */
  excalidrawAPI: ExcalidrawImperativeAPI | null;
  /** 開いている図面のパス（localStorage モードでは null） */
  currentFilePath: string | null;
  /** 付箋のリンクを、図形のリンクをクリックしたときと同じ動きで開く（URL・ファイル・cmd・obsidian:// など） */
  openLink: (link: string) => void;
}

export interface DrawPlugin {
  id: string;
  Component: ComponentType<DrawPluginProps>;
}

const isPlugin = (value: unknown): value is DrawPlugin =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as DrawPlugin).id === 'string' &&
  typeof (value as DrawPlugin).Component === 'function';

export const collectPlugins = (modules: Record<string, unknown>): DrawPlugin[] => {
  const plugins: DrawPlugin[] = [];
  for (const [path, value] of Object.entries(modules)) {
    if (!isPlugin(value)) {
      console.error(`[plugin] ${path} は default で { id, Component } を出していないので飛ばします`);
      continue;
    }
    if (plugins.some((plugin) => plugin.id === value.id)) {
      console.error(`[plugin] id「${value.id}」が重なっているので ${path} を飛ばします`);
      continue;
    }
    plugins.push(value);
  }
  return plugins.sort((a, b) => a.id.localeCompare(b.id));
};
