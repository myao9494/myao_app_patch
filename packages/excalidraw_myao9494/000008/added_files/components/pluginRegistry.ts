/**
 * プラグインの一覧を作る（PluginHost が plugins/<名前>/index.tsx から読み込んだものを並べる）
 *
 * プラグインは index.tsx の default で { id, Component } を出す。Component には DrawPluginProps を渡す。
 * 形が正しくないもの・id が重なるものは、コンソールに出して飛ばす（本体は止めない）。
 * Excalidraw 本体に依存しない（テスト環境で読めるように、PluginHost.tsx と分けている）。
 */
import type { ComponentType } from 'react';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';

/** プラグインがハンバーガーメニューに足す項目 */
export interface PluginMenuItem {
  /** プラグインの中で一意な名前（画面の data-testid にもなる） */
  id: string;
  /** メニューに出す文字 */
  label: string;
  /** 押したとき */
  onSelect: () => void;
}

/** プラグインに渡すもの（本体とプラグインの約束はこれだけ） */
export interface DrawPluginProps {
  /** 図面の操作（読み込みが終わるまでは null） */
  excalidrawAPI: ExcalidrawImperativeAPI | null;
  /** 開いている図面のパス（localStorage モードでは null） */
  currentFilePath: string | null;
  /** 付箋のリンクを、図形のリンクをクリックしたときと同じ動きで開く（URL・ファイル・cmd・obsidian:// など） */
  openLink: (link: string) => void;
  /**
   * ハンバーガーメニューに足す項目を決める（呼ぶたびに、そのプラグインの項目を置き換える。空なら消す）。
   * どのプラグインも項目を足していなければ、メニューは Excalidraw の既定と同じ並び（components/PluginMainMenu.tsx）
   */
  setMenuItems: (items: PluginMenuItem[]) => void;
  /**
   * 10 秒の自動保存を待たずに、図面をすぐ保存する（ほかの人の変更は自動保存と同じくマージしてから書く）。
   * 外の仕組み（Redmine など）と図面をそろえた直後に、ほかの人へ早く伝えたいときに使う。書いたら true
   */
  requestSave: () => Promise<boolean>;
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

const isMenuItem = (value: unknown): value is PluginMenuItem =>
  typeof value === 'object' &&
  value !== null &&
  typeof (value as PluginMenuItem).id === 'string' &&
  typeof (value as PluginMenuItem).label === 'string' &&
  (value as PluginMenuItem).label.length > 0 &&
  typeof (value as PluginMenuItem).onSelect === 'function';

/** プラグインごとの項目を 1 列に並べる（プラグインの id の順。形が正しくないものはコンソールに出して飛ばす） */
export const flattenMenuItems = (byPlugin: Record<string, PluginMenuItem[]>): (PluginMenuItem & { key: string })[] =>
  Object.keys(byPlugin)
    .sort((a, b) => a.localeCompare(b))
    .flatMap((pluginId) =>
      byPlugin[pluginId].filter((item) => {
        if (isMenuItem(item)) return true;
        console.error(`[plugin] ${pluginId} のメニュー項目の形が正しくないので飛ばします`, item);
        return false;
      }).map((item) => ({ ...item, key: `${pluginId}:${item.id}` })),
    );
