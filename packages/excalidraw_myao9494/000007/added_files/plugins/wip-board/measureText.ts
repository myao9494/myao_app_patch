/**
 * 付箋の文字を測る（本番用）
 *
 * Excalidraw の restoreElements（refreshDimensions）で、付箋の幅で折り返した文字と寸法を求める。
 * 付箋（四角）の高さは Excalidraw が直さないので、taskSticky.ts の fitTaskToText で合わせる。
 * Excalidraw 本体はテスト環境（jsdom）で読み込めないため、このファイルだけに分けている。
 */
import { restoreElements } from '@excalidraw/excalidraw';

import { sourceTextOf } from './taskText';
import type { SceneElement, TextMeasure } from './types';

export const measureBoundText: TextMeasure = (rect, text) => {
  const source = { ...text, text: sourceTextOf(text) };
  const restored = restoreElements([rect, source] as any, null, {
    refreshDimensions: true,
    repairBindings: true,
  }) as unknown as SceneElement[];
  const measured = restored.find((el) => el.id === text.id) ?? source;
  return { text: measured.text ?? source.text, width: measured.width, height: measured.height };
};
