/**
 * 右クリックメニューの「タスクの編集」と「関連タスクを強調」: Redmine とつながったタスクの付箋を右クリックすると出る
 * （taskMenu.ts で差し込む）。未登録のタスク・メモ・何枚も選んでいるときは出さない。WIP ボードの図面を開いているときだけ有効。
 * - タスクの編集: 「タスクの編集」画面（TaskEditDialog.tsx）を開く（この画面からは新しいチケットを作らない）
 * - 関連タスクを強調: そのチケットの親・兄弟・子を強調する（related.ts。フィルターの「関連タスク #」と同じ）
 */
import { useEffect, useRef } from 'react';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';

import { editableTaskOf } from './taskEdit';
import { addMenuItem, EDIT_MENU_ITEM_TEST_ID, RELATED_MENU_ITEM_TEST_ID, watchContextMenu } from './taskMenu';
import type { SceneElement, WipConfig } from './types';

export const EDIT_MENU_LABEL = 'タスクの編集';
export const RELATED_MENU_LABEL = '関連タスクを強調';

export const useTaskEditMenu = (
  excalidrawAPI: ExcalidrawImperativeAPI | null,
  config: WipConfig | null,
  onOpen: (target: { rectId: string; redmineId: number }) => void,
  onRelated: (redmineId: number) => void,
) => {
  const onOpenRef = useRef(onOpen);
  onOpenRef.current = onOpen;
  const onRelatedRef = useRef(onRelated);
  onRelatedRef.current = onRelated;

  useEffect(() => {
    if (!excalidrawAPI || !config) return undefined;
    const api = excalidrawAPI;
    return watchContextMenu(document.body, (menu) => {
      const elements = api.getSceneElements() as unknown as SceneElement[];
      const target = editableTaskOf(elements, api.getAppState().selectedElementIds);
      if (!target) return;
      addMenuItem(menu, {
        testId: EDIT_MENU_ITEM_TEST_ID,
        label: EDIT_MENU_LABEL,
        onSelect: () => {
          api.updateScene({ appState: { contextMenu: null } as any });
          onOpenRef.current(target);
        },
      });
      addMenuItem(menu, {
        testId: RELATED_MENU_ITEM_TEST_ID,
        label: RELATED_MENU_LABEL,
        onSelect: () => {
          api.updateScene({ appState: { contextMenu: null } as any });
          onRelatedRef.current(target.redmineId);
        },
      });
    });
  }, [excalidrawAPI, config]);
};
