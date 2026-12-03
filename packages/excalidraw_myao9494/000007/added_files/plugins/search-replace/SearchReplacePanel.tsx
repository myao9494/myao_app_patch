/**
 * 検索・置換のパネル（VS Code のエディターの検索・置換にならう）
 *
 * - Cmd/Ctrl + Shift + F で開く（ブラウザと Excalidraw の標準の検索 Cmd/Ctrl + F はそのまま）。Esc で閉じる
 * - 切り替え: 大文字と小文字を区別（Aa）・単語単位（ab）・正規表現（.*）。正規表現が正しくなければその場で知らせる
 * - フィルター: すべて / タスク / その他の文字
 * - 結果: クリックでその付箋を画面の真ん中に出して選ぶ。ダブルクリックで付箋のリンクを開く（リンクがなければ移動だけ）。
 *   Enter で次、Shift + Enter で前
 * - 置換: 「置換」は選んでいる結果、「すべて置換」は絞り込んだ結果すべて。正規表現では $1 などが使える。
 *   タスクの見出し（#ID）は書き換えない。元に戻す（図面をクリックしてから Cmd/Ctrl + Z）で 1 回分戻せる
 * 本体から受け取るのは、図面の操作（excalidrawAPI）とリンクの開き方（openLink）だけ。
 */
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';

import { refitChangedTexts } from './measureText';
import {
  applyReplacement,
  buildRegex,
  collectTargets,
  findMatches,
  type SceneElementLike,
  type SearchFilter,
  type SearchOptions,
  type SearchResult,
} from './searchCore';

import './searchReplace.scss';

interface Props {
  excalidrawAPI: ExcalidrawImperativeAPI | null;
  openLink: (link: string) => void;
}

const FILTERS: { key: SearchFilter; label: string }[] = [
  { key: 'all', label: 'すべて' },
  { key: 'task', label: 'タスク' },
  { key: 'text', label: 'その他の文字' },
];

const SNIPPET = 90;

/** 一覧に出す 1 行（改行は空白に。長ければ最初の当たりの周りだけ） */
const snippetOf = (result: SearchResult) => {
  const flat = result.text.replace(/\n/g, ' ');
  if (flat.length <= SNIPPET) return { text: flat, ranges: result.ranges, cut: false };
  const start = Math.max(0, result.ranges[0][0] - 30);
  const end = Math.min(flat.length, start + SNIPPET);
  return {
    text: flat.slice(start, end),
    ranges: result.ranges
      .filter(([s, e]) => s >= start && e <= end)
      .map(([s, e]) => [s - start, e - start] as [number, number]),
    cut: start > 0,
  };
};

const Highlighted: React.FC<{ result: SearchResult }> = ({ result }) => {
  const { text, ranges, cut } = snippetOf(result);
  const parts: React.ReactNode[] = [];
  let at = 0;
  ranges.forEach(([start, end], i) => {
    if (start > at) parts.push(text.slice(at, start));
    parts.push(<mark key={i}>{text.slice(start, end)}</mark>);
    at = end;
  });
  if (at < text.length) parts.push(text.slice(at));
  return (
    <span className="sr-panel__text">
      {cut && '…'}
      {parts}
    </span>
  );
};

const isOpenShortcut = (event: KeyboardEvent) =>
  event.code === 'KeyF' && event.shiftKey && (event.metaKey || event.ctrlKey) && !event.altKey;

export const SearchReplacePanel: React.FC<Props> = ({ excalidrawAPI, openLink }) => {
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState('');
  const [replacement, setReplacement] = useState('');
  const [showReplace, setShowReplace] = useState(false);
  const [options, setOptions] = useState<SearchOptions>({ caseSensitive: false, wholeWord: false, regex: false });
  const [filter, setFilter] = useState<SearchFilter>('all');
  const [selected, setSelected] = useState(0);
  const [sceneVersion, setSceneVersion] = useState(0);
  const [message, setMessage] = useState<string | null>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  // Cmd/Ctrl + Shift + F で開く（Excalidraw より先に受け取る）
  useEffect(() => {
    const handleKeyDown = (event: KeyboardEvent) => {
      if (!isOpenShortcut(event)) return;
      event.preventDefault();
      event.stopImmediatePropagation();
      setOpen(true);
      window.setTimeout(() => {
        inputRef.current?.focus();
        inputRef.current?.select();
      }, 0);
    };
    window.addEventListener('keydown', handleKeyDown, true);
    return () => window.removeEventListener('keydown', handleKeyDown, true);
  }, []);

  // 開いている間は、図面が変わるたびに結果を作り直す（間引いて 200 ms ごと）
  useEffect(() => {
    if (!excalidrawAPI || !open) return undefined;
    let timer: number | undefined;
    const unsubscribe = excalidrawAPI.onChange(() => {
      timer ??= window.setTimeout(() => {
        timer = undefined;
        setSceneVersion((v) => v + 1);
      }, 200);
    });
    return () => {
      unsubscribe();
      if (timer !== undefined) window.clearTimeout(timer);
    };
  }, [excalidrawAPI, open]);

  const { regex, error } = useMemo(() => buildRegex(query, options), [query, options]);
  const results = useMemo(() => {
    if (!excalidrawAPI || !open || !regex) return [];
    const elements = excalidrawAPI.getSceneElements() as unknown as SceneElementLike[];
    return findMatches(collectTargets(elements), regex, filter);
    // sceneVersion: 図面が変わったら作り直す
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [excalidrawAPI, open, regex, filter, sceneVersion]);
  const matchCount = results.reduce((sum, r) => sum + r.ranges.length, 0);
  const current = results.length ? Math.min(selected, results.length - 1) : -1;

  const reveal = useCallback(
    (result: SearchResult) => {
      if (!excalidrawAPI) return;
      const rect = excalidrawAPI.getSceneElements().find((el) => el.id === result.rectId);
      if (!rect) return;
      excalidrawAPI.updateScene({ appState: { selectedElementIds: { [rect.id]: true } } as any });
      excalidrawAPI.scrollToContent(rect, { fitToViewport: true, viewportZoomFactor: 0.35, maxZoom: 1, animate: true });
    },
    [excalidrawAPI],
  );

  const choose = useCallback(
    (index: number) => {
      if (!results.length) return;
      const next = (index + results.length) % results.length;
      setSelected(next);
      reveal(results[next]);
    },
    [results, reveal],
  );

  const replace = useCallback(
    (targets: SearchResult[]) => {
      if (!excalidrawAPI || !regex || !targets.length) return;
      const elements = excalidrawAPI.getSceneElementsIncludingDeleted() as unknown as SceneElementLike[];
      const { elements: next, changedTextIds } = applyReplacement(elements, targets, regex, replacement, options.regex);
      if (!changedTextIds.length) return;
      excalidrawAPI.updateScene({ elements: refitChangedTexts(next, changedTextIds) as any, captureUpdate: 'IMMEDIATELY' });
      const tasks = targets.filter((t) => t.kind === 'task' && t.heading?.startsWith('#') && changedTextIds.includes(t.textId)).length;
      setMessage(
        `${changedTextIds.length} 件を置き換えました（図面をクリックしてから元に戻すで戻せます）` +
          (tasks ? `。登録済みのタスク ${tasks} 件は、次の同期で Redmine の題名も変わります` : ''),
      );
    },
    [excalidrawAPI, regex, replacement, options.regex],
  );

  const close = useCallback(() => {
    setOpen(false);
    setMessage(null);
    (document.querySelector('.excalidraw-container') as HTMLElement | null)?.focus();
  }, []);

  const onSearchKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.key === 'Enter') {
      event.preventDefault();
      choose(current + (event.shiftKey ? -1 : 1));
    } else if (event.key === 'Escape') {
      event.preventDefault();
      close();
    }
  };

  if (!open) return null;

  const toggle = (key: keyof SearchOptions, label: string, title: string) => (
    <button
      type="button"
      className={options[key] ? 'sr-panel__toggle sr-panel__toggle--on' : 'sr-panel__toggle'}
      aria-pressed={options[key]}
      aria-label={title}
      title={title}
      onClick={() => setOptions((o) => ({ ...o, [key]: !o[key] }))}
    >
      {label}
    </button>
  );

  return (
    <div className="sr-panel" role="search" aria-label="検索と置換" onKeyDown={(e) => e.key === 'Escape' && close()}>
      <div className="sr-panel__row">
        <button
          type="button"
          className="sr-panel__icon"
          aria-label={showReplace ? '置換を閉じる' : '置換を開く'}
          aria-expanded={showReplace}
          onClick={() => setShowReplace((v) => !v)}
        >
          {showReplace ? '▾' : '▸'}
        </button>
        <div className="sr-panel__field">
          <input
            ref={inputRef}
            aria-label="検索"
            placeholder="検索"
            value={query}
            onChange={(e) => {
              setQuery(e.target.value);
              setSelected(0);
              setMessage(null);
            }}
            onKeyDown={onSearchKeyDown}
          />
          {toggle('caseSensitive', 'Aa', '大文字と小文字を区別')}
          {toggle('wholeWord', 'ab', '単語単位')}
          {toggle('regex', '.*', '正規表現')}
        </div>
        <span className="sr-panel__count" aria-live="polite">
          {error ? '' : query ? (results.length ? `${current + 1} / ${results.length} 件（${matchCount} か所）` : '結果なし') : ''}
        </span>
        <button type="button" className="sr-panel__icon" aria-label="前の結果" onClick={() => choose(current - 1)}>
          ↑
        </button>
        <button type="button" className="sr-panel__icon" aria-label="次の結果" onClick={() => choose(current + 1)}>
          ↓
        </button>
        <button type="button" className="sr-panel__icon" aria-label="検索を閉じる" onClick={close}>
          ×
        </button>
      </div>
      {error && <p className="sr-panel__error" role="alert">{error}</p>}
      {showReplace && (
        <div className="sr-panel__row sr-panel__row--replace">
          <div className="sr-panel__field">
            <input
              aria-label="置換"
              placeholder={options.regex ? '置換（$1 などが使えます）' : '置換'}
              value={replacement}
              onChange={(e) => setReplacement(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && (e.preventDefault(), current >= 0 && replace([results[current]]))}
            />
          </div>
          <button type="button" onClick={() => current >= 0 && replace([results[current]])}>
            置換
          </button>
          <button type="button" onClick={() => replace(results)}>
            すべて置換
          </button>
        </div>
      )}
      <div className="sr-panel__filters" role="group" aria-label="絞り込み">
        {FILTERS.map((f) => (
          <button
            key={f.key}
            type="button"
            className={filter === f.key ? 'sr-panel__chip sr-panel__chip--on' : 'sr-panel__chip'}
            aria-pressed={filter === f.key}
            onClick={() => {
              setFilter(f.key);
              setSelected(0);
            }}
          >
            {f.label}
          </button>
        ))}
      </div>
      {message && <p className="sr-panel__message">{message}</p>}
      {results.length > 0 && (
        <ul className="sr-panel__results" aria-label="検索結果">
          {results.map((result, i) => (
            <li
              key={result.textId}
              className={i === current ? 'sr-panel__result sr-panel__result--selected' : 'sr-panel__result'}
              aria-selected={i === current}
              onClick={() => {
                setSelected(i);
                reveal(result);
              }}
              onDoubleClick={() => (result.link ? openLink(result.link) : reveal(result))}
              title={result.link ? `ダブルクリックでリンクを開く: ${result.link}` : 'クリックでその場所へ'}
            >
              <span className={result.kind === 'task' ? 'sr-panel__badge sr-panel__badge--task' : 'sr-panel__badge'}>
                {result.kind === 'task' ? `タスク ${result.heading ?? ''}`.trim() : '文字'}
              </span>
              <Highlighted result={result} />
              {result.place && <span className="sr-panel__place">{result.place}</span>}
            </li>
          ))}
        </ul>
      )}
      <p className="sr-panel__hint">クリック: その場所へ / ダブルクリック: 付箋のリンクを開く / Enter: 次 / Shift+Enter: 前 / Esc: 閉じる</p>
    </div>
  );
};
