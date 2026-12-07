/**
 * Excalidraw の要素を作る小さな道具（WIP ボードの中だけで使う）
 *
 * アプリの既存コード（utils/stickyNoteUtils.ts など）に頼らず、このフォルダで完結させる。
 */
import type { SceneElement } from './types';

export const FONT_FAMILY = 1;
/**
 * タスク付箋の字（Excalidraw の「Normal」= Nunito。日本語は OS の字になる）。手書き風（1）は縮小すると
 * #7 と #1 の見分けがつかないので、番号を読む付箋だけ読みやすい字にする（枠・見出し・メモは手書き風のまま）
 */
export const TASK_FONT_FAMILY = 6;
/** Excalidraw が Nunito に使う行の高さ */
export const TASK_LINE_HEIGHT = 1.35;
export const TEXT_COLOR = '#1e1e1e';

const randomInt = () => Math.floor(Math.random() * 2 ** 31);
export const randomId = () => `wip-${Date.now().toString(36)}-${randomInt().toString(36)}`;

const base = (fields: Partial<SceneElement> & Pick<SceneElement, 'id' | 'type' | 'x' | 'y' | 'width' | 'height'>): SceneElement => ({
  angle: 0,
  strokeColor: TEXT_COLOR,
  backgroundColor: 'transparent',
  fillStyle: 'solid',
  strokeWidth: 1,
  strokeStyle: 'solid',
  roughness: 0,
  opacity: 100,
  groupIds: [],
  frameId: null,
  index: null,
  roundness: null,
  seed: randomInt(),
  version: 1,
  versionNonce: randomInt(),
  isDeleted: false,
  boundElements: null,
  updated: Date.now(),
  link: null,
  locked: false,
  customData: null,
  ...fields,
});

export const rectangle = (fields: Partial<SceneElement> & Pick<SceneElement, 'id' | 'x' | 'y' | 'width' | 'height'>) =>
  base({ type: 'rectangle', ...fields });

export const text = (
  fields: Partial<SceneElement> & Pick<SceneElement, 'id' | 'x' | 'y' | 'width' | 'height'> & { text: string },
) =>
  base({
    type: 'text',
    strokeColor: TEXT_COLOR,
    fontSize: 20,
    fontFamily: FONT_FAMILY,
    textAlign: 'left',
    verticalAlign: 'top',
    containerId: null,
    originalText: fields.text,
    autoResize: true,
    lineHeight: 1.25,
    ...fields,
  });

/** 要素を書き換えたときに版を上げる（同時編集のマージで、この変更が勝つようにする） */
export const bump = <T extends SceneElement>(element: T, changes: Partial<T>): T => ({
  ...element,
  ...changes,
  version: element.version + 1,
  versionNonce: randomInt(),
  updated: Date.now(),
});
