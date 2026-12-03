/**
 * 置換で文字が変わった要素の大きさを整える（本番用。Excalidraw に依存するのでこのファイルに分けている）
 *
 * Excalidraw の restoreElements（refreshDimensions）で、折り返した文字と寸法を求め直す。
 * 付箋（入れ物のある文字）は、文字が入りきらなければ入れ物の四角の高さを伸ばす（縮めはしない）。
 */
import { restoreElements } from '@excalidraw/excalidraw';

import type { SceneElementLike } from './searchCore';

const PADDING = 5;

export const refitChangedTexts = (elements: SceneElementLike[], changedTextIds: readonly string[]): SceneElementLike[] => {
  const result = [...elements];
  const indexOf = new Map(result.map((el, i) => [el.id, i]));
  for (const textId of changedTextIds) {
    const textIndex = indexOf.get(textId);
    if (textIndex === undefined) continue;
    const text = result[textIndex];
    const containerIndex = text.containerId ? indexOf.get(text.containerId) : undefined;
    const container = containerIndex !== undefined ? result[containerIndex] : undefined;
    const source = { ...text, text: text.originalText ?? text.text };
    const restored = restoreElements((container ? [container, source] : [source]) as any, null, {
      refreshDimensions: true,
      repairBindings: true,
    }) as unknown as SceneElementLike[];
    const measured = restored.find((el) => el.id === textId);
    if (!measured) continue;
    result[textIndex] = { ...text, text: measured.text, width: measured.width, height: measured.height };
    if (container && containerIndex !== undefined && measured.height + PADDING * 2 > container.height) {
      result[containerIndex] = {
        ...container,
        height: Math.ceil(measured.height + PADDING * 2),
        version: container.version + 1,
        versionNonce: Math.floor(Math.random() * 2 ** 31),
        updated: Date.now(),
      };
    }
  }
  return result;
};
