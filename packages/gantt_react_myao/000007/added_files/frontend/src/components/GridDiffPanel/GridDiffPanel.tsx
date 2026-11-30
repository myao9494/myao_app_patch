/**
 * GridDiffPanel コンポーネント
 * グリッド編集時にDBとの差分を左側パネルに表示する。
 * - 差分一覧（ID / フィールド / 旧値 / 新値）
 * - アップロードボタン（一括DB反映）
 * - 三角マーク（◀/▶）による折りたたみ
 */
import { useState, useEffect, useCallback } from 'react';
import type { GridDiffItem } from '../../types/gantt';
import './GridDiffPanel.css';

/** GridDiffPanel のプロパティ */
interface GridDiffPanelProps {
  /** 差分一覧 */
  diffs: GridDiffItem[];
  /** 選択中の差分（セル選択で通知されたもの） */
  selectedDiff: GridDiffItem | null;
  /** アップロード（コミット）ハンドラ */
  onCommit: () => void;
  /** コミット中かどうか */
  committing: boolean;
  /** パネルの表示/非表示 */
  collapsed: boolean;
  /** パネルの開閉トグル */
  onToggle: () => void;
  /** 差分を元に戻すハンドラ */
  onRevert: (item: GridDiffItem) => void;
}

/**
 * フィールド名を日本語に変換する
 */
function fieldLabel(field: string): string {
  const labels: Record<string, string> = {
    text: 'タスク名',
    start_date: '開始日',
    end_date: '終了日',
    duration: '期間',
    progress: '進捗率',
    parent: '親',
    kind_task: '種類',
    owner_id: 'オーナー',
    sortorder: '並び順',
    color: '色',
    textColor: '文字色',
    source: 'ソース',
    target: 'ターゲット',
    type: 'タイプ',
    find_no: '番号',
    note: '場所のメモ',
  };
  return labels[field] || field;
}

export function GridDiffPanel({
  diffs,
  selectedDiff,
  onCommit,
  committing,
  collapsed,
  onToggle,
  onRevert,
}: GridDiffPanelProps) {
  // タブ: tasks / links / occurrences（親子の関係の番号とメモ）
  const [activeTab, setActiveTab] = useState<GridDiffItem['table']>('tasks');

  // コンテキストメニューのステート
  const [contextMenu, setContextMenu] = useState<{
    x: number;
    y: number;
    item: GridDiffItem;
  } | null>(null);

  // コンテキストメニューを閉じる
  const handleCloseContextMenu = useCallback(() => {
    setContextMenu(null);
  }, []);

  // 画面クリックでコンテキストメニューを閉じる
  useEffect(() => {
    if (contextMenu) {
      document.addEventListener('click', handleCloseContextMenu);
      return () => document.removeEventListener('click', handleCloseContextMenu);
    }
  }, [contextMenu, handleCloseContextMenu]);

  const handleContextMenu = (e: React.MouseEvent, item: GridDiffItem) => {
    e.preventDefault();
    setContextMenu({ x: e.clientX, y: e.clientY, item });
  };

  const handleRevertClick = () => {
    if (contextMenu) {
      onRevert(contextMenu.item);
    }
    setContextMenu(null);
  };

  const filteredDiffs = diffs.filter((d) => d.table === activeTab);

  // 差分アイテムをID単位でグルーピング
  const groupedDiffs = new Map<number, GridDiffItem[]>();
  for (const diff of filteredDiffs) {
    const existing = groupedDiffs.get(diff.id) || [];
    existing.push(diff);
    groupedDiffs.set(diff.id, existing);
  }

  const taskDiffCount = diffs.filter((d) => d.table === 'tasks').length;
  const linkDiffCount = diffs.filter((d) => d.table === 'links').length;
  const occurrenceDiffCount = diffs.filter((d) => d.table === 'occurrences').length;
  const totalDiffCount = diffs.length;

  return (
    <>
      {/* 折りたたみトグルボタン */}
      <button
        className={`diff-panel-toggle ${collapsed ? 'collapsed' : ''}`}
        onClick={onToggle}
        title="差分パネル 表示/非表示"
      >
        {collapsed ? '▶' : '◀'}
      </button>

      {/* 差分パネル本体 */}
      {!collapsed && (
        <div className="grid-diff-panel">
          {/* ヘッダー */}
          <div className="diff-panel-header">
            <h3>📋 差分確認</h3>
            <span className="diff-count">
              {totalDiffCount > 0 ? `${totalDiffCount}件の変更` : '変更なし'}
            </span>
          </div>

          {/* タブ切り替え */}
          <div className="diff-panel-tabs">
            <button
              className={`diff-tab ${activeTab === 'tasks' ? 'active' : ''}`}
              onClick={() => setActiveTab('tasks')}
            >
              Tasks ({taskDiffCount})
            </button>
            <button
              className={`diff-tab ${activeTab === 'links' ? 'active' : ''}`}
              onClick={() => setActiveTab('links')}
            >
              Links ({linkDiffCount})
            </button>
            <button
              className={`diff-tab ${activeTab === 'occurrences' ? 'active' : ''}`}
              onClick={() => setActiveTab('occurrences')}
              title="親子の関係（場所ごとの番号とメモ）"
            >
              親子 ({occurrenceDiffCount})
            </button>
          </div>

          {/* 差分一覧 */}
          <div className="diff-panel-body">
            {groupedDiffs.size === 0 ? (
              <div className="diff-empty">変更はありません</div>
            ) : (
              Array.from(groupedDiffs.entries()).map(([id, items]) => (
                <div
                  key={id}
                  className={`diff-group ${selectedDiff && selectedDiff.id === id ? 'selected' : ''
                    }`}
                >
                  <div className="diff-group-header">
                    {activeTab === 'occurrences' ? '親子の関係 ID' : 'ID'}: {id}
                  </div>
                  {items.map((item, idx) => (
                    <div
                      key={idx}
                      className={`diff-item ${selectedDiff &&
                          selectedDiff.id === item.id &&
                          selectedDiff.field === item.field
                          ? 'highlight'
                          : ''
                        }`}
                      onContextMenu={(e) => handleContextMenu(e, item)}
                    >
                      <span className="diff-field">{fieldLabel(item.field)}</span>
                      <div className="diff-values">
                        <span className="diff-original">{item.original ?? '(なし)'}</span>
                        <span className="diff-arrow">→</span>
                        <span className="diff-current">{item.current ?? '(なし)'}</span>
                      </div>
                    </div>
                  ))}
                </div>
              ))
            )}
          </div>

          {/* アップロードボタン */}
          <div className="diff-panel-footer">
            <button
              className="diff-commit-btn"
              onClick={onCommit}
              disabled={committing || totalDiffCount === 0}
            >
              {committing ? '⏳ アップロード中...' : `⬆ DBにアップロード (${totalDiffCount}件)`}
            </button>
          </div>
        </div>
      )}

      {/* コンテキストメニュー */}
      {contextMenu && (
        <div
          className="diff-context-menu"
          style={{ left: contextMenu.x, top: contextMenu.y }}
        >
          <button className="diff-context-menu-item" onClick={handleRevertClick}>
            元に戻す (Undo)
          </button>
        </div>
      )}
    </>
  );
}
