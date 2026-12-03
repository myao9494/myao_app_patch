/**
 * Shift + N: マウスの位置にタスク付箋を作る。メモの付箋を選んでいれば、文字を残したままタスクに変える
 *
 * 既存のショートカット（hooks/useKeyboardShortcuts.ts、document で受ける）には足さず、window で先に受け取る。
 * こうすると既存の N（ふつうの付箋）と二重にならず、WIP の機能を外せばこのキーも一緒に消える。
 * WIP ボードの図面（隣に .wip.json がある図面）を開いているときだけ有効。
 */
import { useEffect, useRef } from 'react';
import { viewportCoordsToSceneCoords } from '@excalidraw/excalidraw';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';

import { centerOf } from './boardLayout';
import { measureBoundText } from './measureText';
import {
  colorAt,
  convertMemoToTask,
  createTaskElements,
  findMemoSticky,
  isTaskShortcut,
  TASK_HEIGHT,
  TASK_WIDTH,
} from './taskSticky';
import type { SceneElement, WipConfig } from './types';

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

      const appState = api.getAppState();
      const elements = api.getSceneElementsIncludingDeleted() as unknown as SceneElement[];
      const memo = findMemoSticky(elements, appState.selectedElementIds);
      if (memo) {
        const { x, y } = centerOf(memo);
        api.updateScene({
          elements: convertMemoToTask(elements, memo.id, colorAt(elements, config, x, y), measureBoundText) as any,
          captureUpdate: 'IMMEDIATELY',
        });
        notify('メモをタスクに変えました（未登録。ToDo などに移して同期すると Redmine に登録します）');
        return;
      }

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

    window.addEventListener('pointermove', handlePointerMove, true);
    window.addEventListener('keydown', handleKeyDown, true);
    return () => {
      window.removeEventListener('pointermove', handlePointerMove, true);
      window.removeEventListener('keydown', handleKeyDown, true);
    };
  }, [excalidrawAPI, config, notify]);
};
