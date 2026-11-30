/**
 * @vitest-environment jsdom
 * 元に戻す / やり直しの履歴のテスト
 **/
import { act, renderHook } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import { UNDO_LIMIT, useUndoStack, type UndoCommand } from '../useUndoStack';

function command(log: string[], name: string, ok = true): UndoCommand {
  return {
    label: name,
    undo: vi.fn(async () => {
      log.push(`undo ${name}`);
      return ok;
    }),
    redo: vi.fn(async () => {
      log.push(`redo ${name}`);
      return ok;
    }),
  };
}

describe('useUndoStack', () => {
  it('新しいものから元に戻し、戻したものをやり直すこと', async () => {
    const log: string[] = [];
    const { result } = renderHook(() => useUndoStack());

    act(() => {
      result.current.record(command(log, 'A'));
      result.current.record(command(log, 'B'));
    });
    await act(async () => {
      await result.current.undo();
      await result.current.undo();
      await result.current.redo();
    });

    expect(log).toEqual(['undo B', 'undo A', 'redo A']);
    expect(result.current.undoLabel()).toBe('A');
    expect(result.current.redoLabel()).toBe('B');
  });

  it('新しい操作を記録すると、やり直しの履歴は消えること', async () => {
    const log: string[] = [];
    const { result } = renderHook(() => useUndoStack());

    act(() => result.current.record(command(log, 'A')));
    await act(async () => {
      await result.current.undo();
    });
    act(() => result.current.record(command(log, 'B')));

    expect(result.current.redoLabel()).toBeNull();
    await act(async () => {
      expect(await result.current.redo()).toBe(false);
    });
  });

  it(`${UNDO_LIMIT}手より古いものは忘れること`, async () => {
    const log: string[] = [];
    const { result } = renderHook(() => useUndoStack());

    act(() => {
      for (let i = 0; i <= UNDO_LIMIT; i += 1) result.current.record(command(log, String(i)));
    });
    await act(async () => {
      for (let i = 0; i <= UNDO_LIMIT; i += 1) await result.current.undo();
    });

    expect(log).toHaveLength(UNDO_LIMIT);
    expect(log).not.toContain('undo 0');
  });

  it('元に戻すのに失敗したら、履歴を動かさないこと', async () => {
    const log: string[] = [];
    const { result } = renderHook(() => useUndoStack());

    act(() => result.current.record(command(log, 'A', false)));
    await act(async () => {
      expect(await result.current.undo()).toBe(false);
    });

    expect(result.current.undoLabel()).toBe('A');
    expect(result.current.redoLabel()).toBeNull();
  });

  it('動かしている間の次の元に戻すは受け付けないこと', async () => {
    let release: () => void = () => {};
    const slow: UndoCommand = {
      label: 'slow',
      undo: () => new Promise((resolve) => { release = () => resolve(true); }),
      redo: async () => true,
    };
    const { result } = renderHook(() => useUndoStack());
    act(() => {
      result.current.record(command([], 'A'));
      result.current.record(slow);
    });

    let first: Promise<boolean> = Promise.resolve(false);
    act(() => {
      first = result.current.undo();
    });
    await act(async () => {
      expect(await result.current.undo()).toBe(false);
      release();
      expect(await first).toBe(true);
    });
  });

  it('clear で履歴を消すこと', () => {
    const { result } = renderHook(() => useUndoStack());

    act(() => {
      result.current.record(command([], 'A'));
      result.current.clear();
    });

    expect(result.current.undoLabel()).toBeNull();
  });
});
