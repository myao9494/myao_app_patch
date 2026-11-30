/**
 * 行の開け閉め（場所ごと）。全展開・全折りたたみのボタンと、ブラウザーに覚えておく処理もここ。
 * - overrides: 行キー → 開いているか。指定がない行は defaultExpanded（全展開・全折りたたみで決まる）か、タスクの既定
 * - localStorage（storageKey）に覚えておき、再読み込みしても同じ開き方で出す（最後に触った MAX_STORED_OPEN_ROWS か所まで）
 */
import { useCallback, useEffect, useState } from 'react';
import type { GanttRow } from './rowModel';

export interface OpenState {
  overrides: Map<string, boolean>;
  defaultExpanded: boolean | null;
  expandSeen: number;
  collapseSeen: number;
}

/** 覚えておく行の開け閉めの数（古いものから捨てる） */
const MAX_STORED_OPEN_ROWS = 2000;

/** 覚えておいた開け閉めを読む（なければ・読めなければ何も覚えていない状態） */
function readStoredOpenState(key: string): Pick<OpenState, 'overrides' | 'defaultExpanded'> {
  const empty = { overrides: new Map<string, boolean>(), defaultExpanded: null };
  try {
    const stored = JSON.parse(window.localStorage.getItem(key) ?? 'null') as {
      overrides?: unknown;
      defaultExpanded?: unknown;
    } | null;
    if (!stored) return empty;
    const entries = Array.isArray(stored.overrides)
      ? stored.overrides.filter(
        (entry): entry is [string, boolean] => Array.isArray(entry) && typeof entry[0] === 'string' && typeof entry[1] === 'boolean',
      )
      : [];
    return {
      overrides: new Map(entries),
      defaultExpanded: typeof stored.defaultExpanded === 'boolean' ? stored.defaultExpanded : null,
    };
  } catch {
    return empty;
  }
}

function writeStoredOpenState(key: string, overrides: Map<string, boolean>, defaultExpanded: boolean | null) {
  try {
    const entries = [...overrides].slice(-MAX_STORED_OPEN_ROWS);
    window.localStorage.setItem(key, JSON.stringify({ defaultExpanded, overrides: entries }));
  } catch {
    // 覚えられなくても、表示はそのまま使える
  }
}

export function useOpenState(storageKey: string, expandAllTrigger: number, collapseAllTrigger: number) {
  const [openState, setOpenState] = useState<OpenState>(() => ({
    ...readStoredOpenState(storageKey),
    expandSeen: expandAllTrigger,
    collapseSeen: collapseAllTrigger,
  }));
  // 開け閉めを覚えておく（再読み込みしても同じ開き方で出す）
  useEffect(() => {
    writeStoredOpenState(storageKey, openState.overrides, openState.defaultExpanded);
  }, [storageKey, openState.overrides, openState.defaultExpanded]);
  // 全展開/全折りたたみのボタン（カウンタが増えたら、その場所ごとの開閉を捨てて既定を変える）
  if (expandAllTrigger !== openState.expandSeen || collapseAllTrigger !== openState.collapseSeen) {
    const expand = expandAllTrigger !== openState.expandSeen;
    setOpenState({
      overrides: new Map(),
      defaultExpanded: expand,
      expandSeen: expandAllTrigger,
      collapseSeen: collapseAllTrigger,
    });
  }

  /** 行の ▸ / ▾ */
  const toggleRow = useCallback((row: GanttRow) => {
    setOpenState((prev) => {
      const overrides = new Map(prev.overrides);
      overrides.delete(row.key); // 覚えておく数を超えたら古いものから捨てるので、最後に触ったものを後ろへ
      overrides.set(row.key, !row.expanded);
      return { ...prev, overrides };
    });
  }, []);

  /** 行キーの行を開く（すでに開いていれば何もしない） */
  const openRows = useCallback((keys: readonly string[]) => {
    setOpenState((prev) => {
      if (keys.every((key) => prev.overrides.get(key) === true)) return prev;
      const overrides = new Map(prev.overrides);
      for (const key of keys) overrides.set(key, true);
      return { ...prev, overrides };
    });
  }, []);

  /** 場所（最上位からのタスク ID の道筋）の先祖をすべて開く */
  const openAncestors = useCallback(
    (path: readonly number[]) =>
      openRows(path.slice(0, -1).map((_, index) => path.slice(0, index + 1).join('/'))),
    [openRows],
  );

  return { openState, toggleRow, openRows, openAncestors };
}
