/**
 * ハンバーガーメニュー（Excalidraw の MainMenu）に、プラグインが足した項目を加える
 *
 * Excalidraw は <MainMenu> を渡すとそれで既定のメニューを置き換えるので、既定の項目（Excalidraw 0.18 の並び）を
 * 公式の部品（MainMenu.DefaultItems）で組み立て直し、その下にプラグインの項目を足す。
 * どのプラグインも項目を足していなければ、既定と同じ並びだけを出す。
 * 項目の有無で <MainMenu> を出したり消したりしないこと（Excalidraw の既定のメニューが残ったまま後から
 * <MainMenu> が加わると、ハンバーガーのボタンが 2 つ並ぶ。E2E の setup.spec.ts で見つけた）。
 * Excalidraw を上げて部品の形が変わったときは、型チェック・ビルドで気づける（黙って消えない）。
 */
import React from 'react';
import { MainMenu } from '@excalidraw/excalidraw';

import type { PluginMenuItem } from './pluginRegistry';

export const PluginMainMenu: React.FC<{ items: (PluginMenuItem & { key: string })[] }> = ({ items }) => {
  return (
    <MainMenu>
      <MainMenu.DefaultItems.LoadScene />
      <MainMenu.DefaultItems.SaveToActiveFile />
      <MainMenu.DefaultItems.Export />
      <MainMenu.DefaultItems.SaveAsImage />
      <MainMenu.DefaultItems.SearchMenu />
      <MainMenu.DefaultItems.Help />
      <MainMenu.DefaultItems.ClearCanvas />
      {items.length > 0 && <MainMenu.Separator />}
      {items.map((item) => (
        <MainMenu.Item key={item.key} onSelect={item.onSelect} data-testid={`plugin-menu-${item.key.replace(':', '-')}`}>
          {item.label}
        </MainMenu.Item>
      ))}
      <MainMenu.Separator />
      <MainMenu.Group title="Excalidraw links">
        <MainMenu.DefaultItems.Socials />
      </MainMenu.Group>
      <MainMenu.Separator />
      <MainMenu.DefaultItems.ToggleTheme />
      <MainMenu.DefaultItems.ChangeCanvasBackground />
    </MainMenu>
  );
};
