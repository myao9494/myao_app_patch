import { describe, expect, it } from 'vitest';

import { buildBoardElements, cellRectFor, COMMON_COLOR } from './boardLayout';
import { SAMPLE_CONFIG } from './testFixtures';
import { colorAt, isTaskShortcut } from './taskSticky';

describe('isTaskShortcut', () => {
  it('Shift + N だけ（N や Cmd + Shift + N は違う）', () => {
    expect(isTaskShortcut(new KeyboardEvent('keydown', { code: 'KeyN', shiftKey: true }))).toBe(true);
    expect(isTaskShortcut(new KeyboardEvent('keydown', { code: 'KeyN' }))).toBe(false);
    expect(isTaskShortcut(new KeyboardEvent('keydown', { code: 'KeyN', shiftKey: true, metaKey: true }))).toBe(false);
  });
});

describe('colorAt', () => {
  const board = buildBoardElements(SAMPLE_CONFIG);
  it('人の枠ではその人の色、それ以外は共通の色', () => {
    const cell = cellRectFor(board, 'sato', 'pool')!;
    expect(colorAt(board, SAMPLE_CONFIG, cell.x + 5, cell.y + 5)).toBe('#99e9f2');
    expect(colorAt(board, SAMPLE_CONFIG, -9999, -9999)).toBe(COMMON_COLOR);
  });
});
