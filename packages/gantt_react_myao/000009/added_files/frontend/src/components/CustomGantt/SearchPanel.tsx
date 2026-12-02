/**
 * 検索パネル（ガントチャートの右側。F キーで開く）。VS Code の検索と同じ見た目と操作にする。
 *
 * - 入力欄の右の切り替えで、大文字小文字の区別（Aa）・単語単位（ab）・正規表現（.*）を選ぶ。
 * - 結果は主の親ごとにまとめ、見出しのクリックで開け閉めする。一致した所は強調する。
 * - 結果をクリック（または Enter）すると、ガントチャートのその行へ移って選ぶ。Ctrl(Cmd)/Shift+クリックで複数選ぶ。
 * - 結果をダブルクリックすると、そのタスクの編集画面を開く。
 * - 見出しの右の数字はその親の下で見つかった件数、結果の右の数字はタスクの ID。
 * - 結果をガントチャートへドラッグすると、上の切り替え（コピー / リレーション）で置く（useSearchDrop.ts）。
 * - パネルの中のキーはガントチャートのショートカットに渡さない。
 */
import { Fragment, useDeferredValue, useEffect, useMemo, useRef, useState, type PointerEvent as ReactPointerEvent } from 'react';
import type { PlaceMode } from '../../services/api';
import type { Task } from '../../types/gantt';
import { useLocalStorage } from '../../hooks/useLocalStorage';
import { isImeComposing, isPlainEnter } from '../../utils/ime';
import type { OccurrenceTree } from './rowModel';
import { MAX_SEARCH_HITS, searchTasks, type MatchRange, type SearchOptions } from './taskSearch';

export const SEARCH_PANEL_MIN_WIDTH = 240;
export const SEARCH_PANEL_MAX_WIDTH = 720;

const DEFAULT_OPTIONS: SearchOptions = { matchCase: false, wholeWord: false, regex: false };

interface SearchPanelProps {
  tree: OccurrenceTree;
  mode: PlaceMode;
  onModeChange: (mode: PlaceMode) => void;
  width: number;
  onWidthChange: (width: number) => void;
  /** 値が変わるたびに入力欄にカーソルを入れる（F キー） */
  focusRequest: number;
  onClose: () => void;
  /** 結果のタスクの行へ移る */
  onReveal: (task: Task) => void;
  /** 結果のタスクの編集画面を開く（ダブルクリック） */
  onEdit: (task: Task) => void;
  /** 結果の項目を押したとき（ドラッグの始まり）。tasks は一緒に運ぶタスク */
  onResultPointerDown: (event: ReactPointerEvent, tasks: Task[]) => void;
  /** ドラッグの直後のクリックなら true */
  consumeClickAfterDrag: () => boolean;
}

/** 名前の一致した所を <mark> で囲む */
function Highlighted({ text, ranges }: { text: string; ranges: readonly MatchRange[] }) {
  const parts: React.ReactNode[] = [];
  let last = 0;
  ranges.forEach(([start, end], index) => {
    if (start > last) parts.push(text.slice(last, start));
    parts.push(<mark key={index}>{text.slice(start, end)}</mark>);
    last = end;
  });
  if (last < text.length) parts.push(text.slice(last));
  return <>{parts}</>;
}

export function SearchPanel({
  tree, mode, onModeChange, width, onWidthChange, focusRequest, onClose, onReveal, onEdit, onResultPointerDown,
  consumeClickAfterDrag,
}: SearchPanelProps) {
  const [query, setQuery] = useState('');
  const [options, setOptions] = useLocalStorage<SearchOptions>('gantt_searchOptions', DEFAULT_OPTIONS);
  const deferredQuery = useDeferredValue(query);
  const result = useMemo(() => searchTasks(tree, deferredQuery, options), [tree, deferredQuery, options]);
  const [collapsed, setCollapsed] = useState<ReadonlySet<number>>(new Set());
  const [selected, setSelected] = useState<ReadonlySet<number>>(new Set());
  const [activeId, setActiveId] = useState<number | null>(null);
  const anchorRef = useRef<number | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    inputRef.current?.focus();
    inputRef.current?.select();
  }, [focusRequest]);

  /** 開いているグループの結果（上から順） */
  const visibleHits = useMemo(
    () => result.groups.filter((group) => !collapsed.has(group.parentId)).flatMap((group) => group.hits.map((hit) => hit.task)),
    [result, collapsed],
  );

  const activate = (task: Task, reveal: boolean) => {
    setActiveId(task.id);
    setSelected(new Set([task.id]));
    anchorRef.current = task.id;
    listRef.current?.querySelector(`[data-search-task-id="${task.id}"]`)?.scrollIntoView?.({ block: 'nearest' });
    if (reveal) onReveal(task);
  };

  /** 入力欄の Enter / Shift+Enter: 次 / 前の結果へ移る（VS Code と同じ） */
  const step = (direction: 1 | -1, reveal: boolean) => {
    if (visibleHits.length === 0) return;
    const index = visibleHits.findIndex((task) => task.id === activeId);
    const next = index < 0
      ? (direction === 1 ? 0 : visibleHits.length - 1)
      : (index + direction + visibleHits.length) % visibleHits.length;
    activate(visibleHits[next], reveal);
  };

  const handleInputKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (isPlainEnter(event)) {
      event.preventDefault();
      step(event.shiftKey ? -1 : 1, true);
    } else if (event.key === 'ArrowDown' && visibleHits.length > 0) {
      event.preventDefault();
      listRef.current?.focus();
      if (activeId === null || !visibleHits.some((task) => task.id === activeId)) activate(visibleHits[0], false);
    }
  };

  const handleListKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      const index = visibleHits.findIndex((task) => task.id === activeId);
      if (event.key === 'ArrowUp' && index <= 0) {
        inputRef.current?.focus();
        return;
      }
      const next = visibleHits[Math.min(visibleHits.length - 1, index + (event.key === 'ArrowUp' ? -1 : 1))];
      if (!next) return;
      if (event.shiftKey && anchorRef.current !== null) {
        setActiveId(next.id);
        selectRange(next.id);
      } else {
        activate(next, false);
      }
    } else if (isPlainEnter(event)) {
      event.preventDefault();
      const task = visibleHits.find((item) => item.id === activeId);
      if (task) onReveal(task);
    } else if (event.key.toLowerCase() === 'f' && !event.ctrlKey && !event.metaKey) {
      event.preventDefault();
      inputRef.current?.focus();
      inputRef.current?.select();
    }
  };

  const selectRange = (toId: number) => {
    const from = visibleHits.findIndex((task) => task.id === anchorRef.current);
    const to = visibleHits.findIndex((task) => task.id === toId);
    if (from < 0 || to < 0) return;
    const [a, b] = from < to ? [from, to] : [to, from];
    setSelected(new Set(visibleHits.slice(a, b + 1).map((task) => task.id)));
  };

  const handleHitClick = (task: Task, event: React.MouseEvent) => {
    if (consumeClickAfterDrag()) return;
    listRef.current?.focus();
    if (event.shiftKey && anchorRef.current !== null) {
      setActiveId(task.id);
      selectRange(task.id);
      return;
    }
    if (event.ctrlKey || event.metaKey) {
      setActiveId(task.id);
      anchorRef.current = task.id;
      setSelected((prev) => {
        const next = new Set(prev);
        if (next.has(task.id)) next.delete(task.id);
        else next.add(task.id);
        return next;
      });
      return;
    }
    activate(task, true);
  };

  /** 押した項目が選んでいるものの中なら、選んでいるものをまとめて運ぶ（上から順） */
  const handleHitPointerDown = (task: Task, event: ReactPointerEvent) => {
    const tasks = selected.has(task.id) && selected.size > 1
      ? visibleHits.filter((item) => selected.has(item.id))
      : [task];
    onResultPointerDown(event, tasks);
  };

  const toggleGroup = (parentId: number) => {
    setCollapsed((prev) => {
      const next = new Set(prev);
      if (next.has(parentId)) next.delete(parentId);
      else next.add(parentId);
      return next;
    });
  };

  // --- 左端のドラッグで幅を変える ---
  const beginResize = (event: ReactPointerEvent) => {
    if (event.button !== 0) return;
    event.preventDefault();
    const originX = event.clientX;
    const originWidth = width;
    const handleMove = (moveEvent: PointerEvent) => {
      const next = originWidth + (originX - moveEvent.clientX);
      onWidthChange(Math.min(SEARCH_PANEL_MAX_WIDTH, Math.max(SEARCH_PANEL_MIN_WIDTH, Math.round(next))));
    };
    const handleUp = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
  };

  const toggles: { key: keyof SearchOptions; label: string; title: string }[] = [
    { key: 'matchCase', label: 'Aa', title: '大文字と小文字を区別する' },
    { key: 'wholeWord', label: 'ab', title: '単語単位で探す' },
    { key: 'regex', label: '.*', title: '正規表現を使う' },
  ];

  let status: string;
  if (result.error) status = `正規表現が正しくありません: ${result.error}`;
  else if (!deferredQuery.trim()) status = '名前（または ID）で探します';
  else if (result.count === 0) status = '見つかりません';
  else {
    status = `${result.count} 件（${result.groups.length} か所の親）`;
    if (result.count > MAX_SEARCH_HITS) status += ` ・先頭の ${MAX_SEARCH_HITS} 件だけ表示`;
  }

  return (
    <aside
      className="cg-search-panel"
      style={{ width }}
      aria-label="検索"
      // パネルの中のキー（↑↓・Enter・文字）を、ガントチャートのショートカットに渡さない
      onKeyDown={(event) => {
        if (event.key === 'Escape' && !isImeComposing(event)) {
          event.preventDefault();
          onClose();
        }
        event.stopPropagation();
      }}
    >
      <div
        className="cg-search-resizer"
        role="separator"
        aria-orientation="vertical"
        aria-label="検索パネルの幅"
        title="ドラッグで幅を変える"
        onPointerDown={beginResize}
      />
      <div className="cg-search-head">
        <span className="cg-search-title">検索</span>
        <button type="button" className="cg-search-close" aria-label="検索を閉じる" title="閉じる（Esc）" onClick={onClose}>
          ×
        </button>
      </div>
      <div className={`cg-search-box${result.error ? ' invalid' : ''}`}>
        <input
          ref={inputRef}
          type="text"
          value={query}
          placeholder="検索"
          aria-label="検索する語"
          spellCheck={false}
          onChange={(event) => setQuery(event.target.value)}
          onKeyDown={handleInputKeyDown}
        />
        {toggles.map((toggle) => (
          <button
            key={toggle.key}
            type="button"
            className={`cg-search-toggle${options[toggle.key] ? ' active' : ''}`}
            aria-pressed={options[toggle.key]}
            title={toggle.title}
            onClick={() => setOptions((prev) => ({ ...prev, [toggle.key]: !prev[toggle.key] }))}
          >
            {toggle.label}
          </button>
        ))}
      </div>
      <div className="cg-search-mode" role="radiogroup" aria-label="ドラッグで置くときの紐付け方">
        <span className="cg-search-mode-label">置き方</span>
        {([
          ['copy', 'コピー', '子孫ごと複製して置く（進捗は0）。タイムラインに落とすと、その日を開始日にする'],
          ['relation', 'リレーション', '同じタスクをその親の下にも置く（日付は共有。変えると両方の場所で変わる）'],
        ] as const).map(([value, label, title]) => (
          <button
            key={value}
            type="button"
            role="radio"
            aria-checked={mode === value}
            className={`cg-search-mode-option${mode === value ? ' active' : ''}`}
            title={title}
            onClick={() => onModeChange(value)}
          >
            {label}
          </button>
        ))}
      </div>
      <div className={`cg-search-status${result.error ? ' error' : ''}`}>{status}</div>
      <div
        className="cg-search-results"
        ref={listRef}
        tabIndex={0}
        role="tree"
        aria-label="検索結果"
        onKeyDown={handleListKeyDown}
      >
        {result.groups.map((group) => {
          const isCollapsed = collapsed.has(group.parentId);
          const pathLabel = group.path.length > 0 ? group.path.map((task) => `[${task.id}] ${task.text}`).join(' › ') : '（最上位）';
          return (
            <Fragment key={group.parentId}>
              <div
                className="cg-search-group"
                role="treeitem"
                aria-expanded={!isCollapsed}
                title={pathLabel}
                onClick={() => toggleGroup(group.parentId)}
              >
                <span className="cg-search-chevron">{isCollapsed ? '▸' : '▾'}</span>
                <span className="cg-search-group-path">{pathLabel}</span>
                <span className="cg-search-badge" title="この親の下で見つかった件数">{group.hits.length}</span>
              </div>
              {!isCollapsed &&
                group.hits.map((hit) => {
                  const classes = ['cg-search-hit'];
                  if (selected.has(hit.task.id)) classes.push('selected');
                  if (activeId === hit.task.id) classes.push('active');
                  if ((hit.task.progress ?? 0) >= 1) classes.push('done');
                  return (
                    <div
                      key={hit.task.id}
                      className={classes.join(' ')}
                      role="treeitem"
                      aria-selected={selected.has(hit.task.id)}
                      data-search-task-id={hit.task.id}
                      title={`[${hit.task.id}] ${hit.task.text}\nダブルクリックで編集 ・ ドラッグしてガントチャートに置く`}
                      onPointerDown={(event) => handleHitPointerDown(hit.task, event)}
                      onClick={(event) => handleHitClick(hit.task, event)}
                      onDoubleClick={(event) => {
                        if (event.shiftKey || event.ctrlKey || event.metaKey) return;
                        onEdit(hit.task);
                      }}
                    >
                      <span className="cg-search-hit-text">
                        <Highlighted text={hit.task.text ?? ''} ranges={hit.ranges} />
                      </span>
                      <span className="cg-search-hit-id" title="タスクの ID">{hit.task.id}</span>
                    </div>
                  );
                })}
            </Fragment>
          );
        })}
      </div>
    </aside>
  );
}
