/**
 * Shift + N: マウスの位置にタスク付箋を作る。メモの付箋を選んでいれば、文字を残したままタスクに変える（何枚でも）
 * 右クリックメニュー: メモの付箋を右クリックすると「タスクに切り替え」が出る（Shift + N と同じ動き。taskMenu.ts）
 *
 * 既存のショートカット（hooks/useKeyboardShortcuts.ts、document で受ける）には足さず、window で先に受け取る。
 * こうすると既存の N（ふつうの付箋）と二重にならず、WIP の機能を外せばこのキーも一緒に消える。
 * WIP ボードの図面（隣に .wip.json がある図面）を開いているときだけ有効。
 */
import { useEffect, useRef } from 'react';
import { viewportCoordsToSceneCoords } from '@excalidraw/excalidraw';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';

import { measureBoundText } from './measureText';
import { injectMenuItem, watchContextMenu } from './taskMenu';
import {
  colorAt,
  convertMemosToTasks,
  createTaskElements,
  findMemoStickies,
  isTaskShortcut,
  TASK_HEIGHT,
  TASK_WIDTH,
} from './taskSticky';
import type { SceneElement, WipConfig } from './types';

const CONVERTED_MESSAGE = 'メモをタスクに変えました（未登録。ToDo などに移して同期すると Redmine に登録します）';

/** 選んでいるメモの付箋をすべてタスクに変える。変えたら true */
const convertSelectedMemos = (api: ExcalidrawImperativeAPI, config: WipConfig, closeMenu = false) => {
  const elements = api.getSceneElementsIncludingDeleted() as unknown as SceneElement[];
  const memos = findMemoStickies(elements, api.getAppState().selectedElementIds);
  if (!memos.length) return false;
  api.updateScene({
    elements: convertMemosToTasks(elements, memos.map((memo) => memo.id), config, measureBoundText) as any,
    ...(closeMenu ? { appState: { contextMenu: null } as any } : {}),
    captureUpdate: 'IMMEDIATELY',
  });
  return true;
};

export const useTaskShortcut = (
  excalidrawAPI: ExcalidrawImperativeAPI | null,
  config: WipConfig | null,
  notify: (message: string) => void,
) => {
  const pointerRef = useRef({ x: 0, y: 0 });

  useEffect(() => {
    if (!excalidrawAPI || !config) {
      return undefined;
    }
    const api = excalidrawAPI;

    const handlePointerMove = (event: PointerEvent) => {
      pointerRef.current = { x: event.clientX, y: event.clientY };
    };

    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isTaskShortcut(event)) return;
      const target = event.target as HTMLElement | null;
      if (target && typeof target.matches === 'function' && target.matches('input, textarea, [contenteditable]')) return;
      event.preventDefault();
      event.stopImmediatePropagation();

      if (convertSelectedMemos(api, config)) {
        notify(CONVERTED_MESSAGE);
        return;
      }
      const appState = api.getAppState();
      const elements = api.getSceneElementsIncludingDeleted() as unknown as SceneElement[];

      const { x, y } = viewportCoordsToSceneCoords(
        { clientX: pointerRef.current.x, clientY: pointerRef.current.y },
        appState,
      );
      const [rect, label] = createTaskElements({
        x: x - TASK_WIDTH / 2,
        y: y - TASK_HEIGHT / 2,
        subject: 'タスクを入力',
        color: colorAt(elements, config, x, y),
      });
      api.updateScene({
        elements: [...elements, rect, label] as any,
        appState: { ...appState, selectedElementIds: { [label.id]: true } },
        captureUpdate: 'IMMEDIATELY',
      });
    };

    // 右クリックメニューが開いたとき、メモの付箋を選んでいれば「タスクに切り替え」を足す
    const stopWatching = watchContextMenu(document.body, (menu) => {
      const elements = api.getSceneElementsIncludingDeleted() as unknown as SceneElement[];
      const count = findMemoStickies(elements, api.getAppState().selectedElementIds).length;
      if (!count) return;
      injectMenuItem(menu, count > 1 ? `タスクに切り替え（${count} 枚）` : 'タスクに切り替え', () => {
        if (convertSelectedMemos(api, config, true)) notify(CONVERTED_MESSAGE);
      });
    });

    window.addEventListener('pointermove', handlePointerMove, true);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      stopWatching();
      window.removeEventListener('pointermove', handlePointerMove, true);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [excalidrawAPI, config, notify]);
};
