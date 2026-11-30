/**
 * 自作ガントチャートの「元に戻す / やり直し」。
 *
 * 操作ごとに、元に戻す処理（undo）とやり直す処理（redo）の組を記録する（コマンド方式）。
 * どちらも保存APIを呼ぶ非同期の処理で、成功したら true を返す。失敗したら履歴を動かさない。
 * やり直しで新しいIDのもの（リンク・オカレンスなど）が作られる操作は、コマンドの中でIDを持ち替える。
 * 10手まで覚える（UNDO_LIMIT）。新しい操作を記録すると、やり直しの履歴は消える。
 */
import { useCallback, useRef } from 'react';

export const UNDO_LIMIT = 10;

export interface UndoCommand {
  /** 何の操作か（確認やエラーの表示用） */
  label: string;
  undo: () => Promise<boolean>;
  redo: () => Promise<boolean>;
}

export interface UndoStack {
  record: (command: UndoCommand) => void;
  undo: () => Promise<boolean>;
  redo: () => Promise<boolean>;
  /** 元に戻せない操作（削除など）のあとに呼ぶ。消えたものを指すコマンドが残らないようにする */
  clear: () => void;
  /** 次に元に戻す / やり直す操作の名前（なければ null）。お知らせに出す */
  undoLabel: () => string | null;
  redoLabel: () => string | null;
}

export function useUndoStack(): UndoStack {
  const doneRef = useRef<UndoCommand[]>([]);
  const undoneRef = useRef<UndoCommand[]>([]);
  const busyRef = useRef(false);

  const record = useCallback(
    (command: UndoCommand) => {
      doneRef.current = [...doneRef.current, command].slice(-UNDO_LIMIT);
      undoneRef.current = [];
    },
    [],
  );

  /** from の最後のコマンドを run で動かし、成功したら to へ移す。動かしている間は次を受け付けない */
  const step = useCallback(
    async (from: typeof doneRef, to: typeof doneRef, run: (command: UndoCommand) => Promise<boolean>) => {
      const command = from.current[from.current.length - 1];
      if (!command || busyRef.current) return false;
      busyRef.current = true;
      try {
        const ok = await run(command);
        if (ok) {
          from.current = from.current.slice(0, -1);
          to.current = [...to.current, command].slice(-UNDO_LIMIT);
        }
        return ok;
      } finally {
        busyRef.current = false;
      }
    },
    [],
  );

  const undo = useCallback(() => step(doneRef, undoneRef, (command) => command.undo()), [step]);
  const redo = useCallback(() => step(undoneRef, doneRef, (command) => command.redo()), [step]);

  const clear = useCallback(() => {
    doneRef.current = [];
    undoneRef.current = [];
  }, []);

  const undoLabel = useCallback(() => doneRef.current[doneRef.current.length - 1]?.label ?? null, []);
  const redoLabel = useCallback(() => undoneRef.current[undoneRef.current.length - 1]?.label ?? null, []);

  return { record, undo, redo, clear, undoLabel, redoLabel };
}
