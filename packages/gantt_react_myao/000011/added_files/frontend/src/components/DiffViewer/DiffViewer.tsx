/**
 * 差分ビューアコンポーネント
 * CSVファイルと現在のタスクを比較し、追加・削除・変更を視覚的に表示する
 */

import { useState, useCallback, useMemo } from 'react';
import type { Occurrence, Task } from '../../types/gantt';
import type { TaskDiff } from '../../types/diff';
import { compareTasks, parseFileToTasks } from '../../utils/diffUtils';
import { filterDiffsBySearch, planRevert } from '../../utils/diffActions';
import { compareOccurrences, OCCURRENCE_FIELD_LABELS, parseFileToOccurrences } from '../../utils/occurrenceDiff';
import { useModal } from '../../hooks/useModal';
import './DiffViewer.css';
import { notify, showConfirm } from '../../utils/dialogs';

interface DiffViewerProps {
    currentTasks: Task[];
    /** 今の親子の関係（エクスポートの ZIP の親子の関係とも比べる） */
    currentOccurrences: Occurrence[];
    onClose: () => void;
    onTaskUpdate: (id: number, taskData: Partial<Task>) => Promise<unknown>;
    onTaskCreate: (taskData: Partial<Task>) => Promise<Task | undefined>;
    onTaskDelete: (id: number) => Promise<unknown>;
    onRefreshData: () => Promise<void>;
}

type TabType = 'all' | 'added' | 'deleted' | 'modified';

export function DiffViewer({
    currentTasks,
    currentOccurrences,
    onClose,
    onTaskUpdate,
    onTaskCreate,
    onTaskDelete,
    onRefreshData
}: DiffViewerProps) {
    const [error, setError] = useState<string | null>(null);
    const [fileName, setFileName] = useState<string>('');
    const [activeTab, setActiveTab] = useState<TabType>('all');
    const [expandedIds, setExpandedIds] = useState<Set<number>>(new Set());
    const [fileTasks, setFileTasks] = useState<Task[] | null>(null); // CSVから読み込んだタスク
    // ZIPから読み込んだ親子の関係（CSVや、親子の関係のファイルがない古いZIPなら null）
    const [fileOccurrences, setFileOccurrences] = useState<Occurrence[] | null>(null);
    const [excludeDateFields, setExcludeDateFields] = useState<boolean>(true); // デフォルトで日付を除外
    const [searchText, setSearchText] = useState<string>(''); // 検索テキスト

    // コンテキストメニュー用ステート
    const [contextMenu, setContextMenu] = useState<{
        x: number;
        y: number;
        diff: TaskDiff;
        fieldKey?: keyof Task; // 個別フィールドの指定
    } | null>(null);

    const diffResult = useMemo(() => {
        if (!fileTasks) return null;
        return compareTasks(currentTasks, fileTasks, { excludeDateFields });
    }, [currentTasks, fileTasks, excludeDateFields]);

    const occurrenceDiffs = useMemo(() => {
        if (!fileOccurrences) return null;
        return compareOccurrences(currentOccurrences, fileOccurrences);
    }, [currentOccurrences, fileOccurrences]);

    /** 親子の関係の表示用のタスク名（今のタスク、なければファイルのタスク） */
    const occurrenceTaskLabel = useCallback((id: number) => {
        const task = currentTasks.find((candidate) => candidate.id === id) ?? fileTasks?.find((candidate) => candidate.id === id);
        return task ? `[${id}] ${task.text}` : `[${id}]`;
    }, [currentTasks, fileTasks]);

    // ファイル選択ハンドラ
    const handleFileSelect = useCallback(async (event: React.ChangeEvent<HTMLInputElement>) => {
        const file = event.target.files?.[0];
        if (!file) return;

        setFileName(file.name);
        setError(null);

        try {
            const parsed = await parseFileToTasks(file);

            if (parsed.length === 0) {
                setError('ファイルからタスクを読み込めませんでした。フォーマットを確認してください。');
                return;
            }

            setFileTasks(parsed); // 読み込んだタスクを保持 (diffResultは自動計算される)
            setFileOccurrences(await parseFileToOccurrences(file));
            setExpandedIds(new Set()); // リセット
        } catch (err) {
            setError(err instanceof Error ? err.message : 'ファイルの読み込みに失敗しました');
        }
    }, []);

    // タブに応じた表示データ（検索フィルタ適用）
    const displayTasks = useMemo(() => {
        if (!diffResult) return [];

        let tasks;
        switch (activeTab) {
            case 'added':
                tasks = diffResult.added;
                break;
            case 'deleted':
                tasks = diffResult.deleted;
                break;
            case 'modified':
                tasks = diffResult.modified;
                break;
            case 'all':
            default:
                tasks = [
                    ...diffResult.added,
                    ...diffResult.deleted,
                    ...diffResult.modified,
                ];
        }

        return filterDiffsBySearch(tasks, searchText);
    }, [diffResult, activeTab, searchText]);

    // 詳細展開トグル
    const toggleExpand = (id: number) => {
        setExpandedIds(prev => {
            const next = new Set(prev);
            if (next.has(id)) {
                next.delete(id);
            } else {
                next.add(id);
            }
            return next;
        });
    };

    // 差分アイコン
    const getDiffIcon = (type: string) => {
        switch (type) {
            case 'added':
                return '➕';
            case 'deleted':
                return '➖';
            case 'modified':
                return '✏️';
            default:
                return '';
        }
    };

    // 差分タイプのラベル
    const getDiffLabel = (type: string) => {
        switch (type) {
            case 'added':
                return '追加';
            case 'deleted':
                return '削除';
            case 'modified':
                return '変更';
            default:
                return '';
        }
    };

    // コンテキストメニュー関連
    const handleContextMenu = (e: React.MouseEvent, diff: TaskDiff, fieldKey?: keyof Task) => {
        e.preventDefault();
        e.stopPropagation(); // 親要素（タスク全体）への伝播を防ぐ
        setContextMenu({ x: e.clientX, y: e.clientY, diff, fieldKey });
    };

    const handleCloseContextMenu = useCallback(() => {
        setContextMenu(null);
    }, []);

    const executeRevert = async (diff: TaskDiff, fieldKey?: keyof Task) => {
        const confirmMsg = fieldKey 
            ? `この項目の変更をファイルの内容に戻しますか？` 
            : "タスク全体の変更を元に戻しますか？";

        if (!(await showConfirm(confirmMsg, { okLabel: '元に戻す' }))) {
            return;
        }

        try {
            const action = planRevert(diff, fieldKey);
            if (action?.kind === 'delete') {
                await onTaskDelete(action.id);
            } else if (action?.kind === 'create') {
                await onTaskCreate(action.data);
            } else if (action?.kind === 'update') {
                await onTaskUpdate(action.id, action.data);
            }

            // 更新後、親のリストを再取得し、現在のファイルをもう一度パースして差分を再計算する
            await onRefreshData();
            // onRefreshData が currentTasks を更新し、diffResult が自動で再定義されるため
            // 画面を開いたまま最新の差分状態が反映される。
            
            // alert("元に戻しました。"); // 連続操作の妨げになるためアラートを削除
        } catch (e) {
            notify(`元に戻す処理に失敗しました: ${e}`, 'error');
        }
    };

    const modal = useModal(() => { handleCloseContextMenu(); onClose(); }, { label: '差分比較' });

    return (
        <div className="diff-viewer-overlay" {...modal.overlayProps}>
            <div className="diff-viewer-modal" {...modal.dialogProps}>
                <div className="diff-viewer-header" onClick={handleCloseContextMenu}>
                    <h2>📊 差分比較</h2>
                    <button className="close-btn" aria-label="閉じる" onClick={onClose}>✕</button>
                </div>

                <div className="diff-viewer-content">
                    {/* ファイル選択 */}
                    <div className="file-selector">
                        <label className="file-input-label">
                            <input
                                type="file"
                                accept=".csv,.zip"
                                onChange={handleFileSelect}
                                className="file-input"
                            />
                            <span className="file-btn">📂 CSV/ZIPファイルを選択</span>
                        </label>
                        {fileName && <span className="file-name">{fileName}</span>}
                    </div>

                    {/* 比較オプション */}
                    <div className="compare-options">
                        <label className="option-checkbox">
                            <input
                                type="checkbox"
                                checked={excludeDateFields}
                                onChange={(e) => setExcludeDateFields(e.target.checked)}
                            />
                            <span>開始日・終了日を比較から除外</span>
                        </label>
                    </div>

                    {error && <div className="error-message">{error}</div>}

                    {/* 差分結果 */}
                    {diffResult && (
                        <>
                            {/* サマリー */}
                            <div className="diff-summary">
                                <div className="summary-item added">
                                    <span className="icon">➕</span>
                                    <span className="label">追加</span>
                                    <span className="count">{diffResult.summary.addedCount}</span>
                                </div>
                                <div className="summary-item deleted">
                                    <span className="icon">➖</span>
                                    <span className="label">削除</span>
                                    <span className="count">{diffResult.summary.deletedCount}</span>
                                </div>
                                <div className="summary-item modified">
                                    <span className="icon">✏️</span>
                                    <span className="label">変更</span>
                                    <span className="count">{diffResult.summary.modifiedCount}</span>
                                </div>
                                <div className="summary-item unchanged">
                                    <span className="icon">✓</span>
                                    <span className="label">変更なし</span>
                                    <span className="count">{diffResult.summary.unchangedCount}</span>
                                </div>
                            </div>

                            {/* タブ */}
                            <div className="diff-tabs">
                                <button
                                    className={`tab-btn ${activeTab === 'all' ? 'active' : ''}`}
                                    onClick={() => setActiveTab('all')}
                                >
                                    すべて ({diffResult.summary.addedCount + diffResult.summary.deletedCount + diffResult.summary.modifiedCount})
                                </button>
                                <button
                                    className={`tab-btn added ${activeTab === 'added' ? 'active' : ''}`}
                                    onClick={() => setActiveTab('added')}
                                >
                                    追加 ({diffResult.summary.addedCount})
                                </button>
                                <button
                                    className={`tab-btn deleted ${activeTab === 'deleted' ? 'active' : ''}`}
                                    onClick={() => setActiveTab('deleted')}
                                >
                                    削除 ({diffResult.summary.deletedCount})
                                </button>
                                <button
                                    className={`tab-btn modified ${activeTab === 'modified' ? 'active' : ''}`}
                                    onClick={() => setActiveTab('modified')}
                                >
                                    変更 ({diffResult.summary.modifiedCount})
                                </button>
                            </div>

                            {/* 検索ボックス */}
                            <div className="diff-search">
                                <span className="search-icon">🔍</span>
                                <input
                                    type="text"
                                    className="search-input"
                                    aria-label="差分の検索"
                                    placeholder="タスク名・ID・メモで検索（スペース区切りでAND検索）"
                                    value={searchText}
                                    onChange={(e) => setSearchText(e.target.value)}
                                />
                                {searchText && (
                                    <button
                                        className="search-clear"
                                        onClick={() => setSearchText('')}
                                        title="検索をクリア"
                                    >
                                        ✕
                                    </button>
                                )}
                            </div>
                            {searchText && (
                                <div className="search-result-info">
                                    {displayTasks.length} 件の結果
                                </div>
                            )}

                            {/* 差分リスト */}
                            <div className="diff-list">
                                {displayTasks.length === 0 ? (
                                    <div className="no-diffs">該当する差分がありません</div>
                                ) : (
                                    displayTasks.map((diff) => (
                                        <div
                                            key={`${diff.type}-${diff.task.id}`}
                                            className={`diff-item ${diff.type}`}
                                            onContextMenu={(e) => handleContextMenu(e, diff)}
                                        >
                                            <div
                                                className="diff-item-header"
                                                onClick={() => diff.type === 'modified' && toggleExpand(diff.task.id)}
                                            >
                                                <span className="diff-icon">{getDiffIcon(diff.type)}</span>
                                                <span className="diff-type-label">{getDiffLabel(diff.type)}</span>
                                                <span className="task-id">ID: {diff.task.id}</span>
                                                <span className="task-name">{diff.task.text}</span>
                                                {diff.type === 'modified' && (
                                                    <span className="expand-icon">
                                                        {expandedIds.has(diff.task.id) ? '▼' : '▶'}
                                                    </span>
                                                )}
                                            </div>

                                            {/* 変更詳細（modifiedのみ） */}
                                            {diff.type === 'modified' && expandedIds.has(diff.task.id) && diff.changes && (
                                                <div className="diff-item-details">
                                                    <table className="changes-table">
                                                        <thead>
                                                            <tr>
                                                                <th>フィールド</th>
                                                                <th>旧値（ファイル）</th>
                                                                <th>新値（現在）</th>
                                                            </tr>
                                                        </thead>
                                                        <tbody>
                                                            {diff.changes.map((change, idx) => (
                                                                <tr 
                                                                    key={idx}
                                                                    onContextMenu={(e) => handleContextMenu(e, diff, change.fieldKey)}
                                                                >
                                                                    <td className="field-name">{change.field}</td>
                                                                    <td className="old-value">{change.oldValue || '-'}</td>
                                                                    <td className="new-value">{change.newValue || '-'}</td>
                                                                </tr>
                                                            ))}
                                                        </tbody>
                                                    </table>
                                                </div>
                                            )}
                                        </div>
                                    ))
                                )}
                            </div>

                            {/* 親子の関係（エクスポートの ZIP に親子の関係のファイルがあるときだけ） */}
                            {occurrenceDiffs && (
                                <div className="occurrence-diff">
                                    <h3>親子の関係（{occurrenceDiffs.length === 0 ? '差分なし' : `${occurrenceDiffs.length}件`}）</h3>
                                    {occurrenceDiffs.map((diff) => (
                                        <div key={`${diff.type}-${diff.parentId}-${diff.childId}`} className={`diff-item ${diff.type}`}>
                                            <div className="diff-item-header">
                                                <span className="diff-type-label">{getDiffIcon(diff.type)} {getDiffLabel(diff.type)}</span>
                                                <span className="task-name">
                                                    {occurrenceTaskLabel(diff.parentId)} の下の {occurrenceTaskLabel(diff.childId)}
                                                </span>
                                            </div>
                                            {diff.type === 'modified' && diff.original && (
                                                <div className="diff-item-details">
                                                    {diff.changes.map((field) => (
                                                        <div key={field}>
                                                            {OCCURRENCE_FIELD_LABELS[field]}: {diff.original?.[field] || '-'} → {diff.current[field] || '-'}
                                                        </div>
                                                    ))}
                                                </div>
                                            )}
                                        </div>
                                    ))}
                                    <p className="occurrence-diff-note">
                                        親子の関係の差分は表示だけです（戻すときは、ガントチャートの「別の親にも追加」「この親から外す」と編集画面を使います）。
                                    </p>
                                </div>
                            )}
                        </>
                    )}

                    {!diffResult && !error && (
                        <div className="initial-message">
                            <p>📋 CSVまたはZIPファイルを選択すると、現在のタスクとの差分を比較できます。</p>
                            <ul>
                                <li><span className="icon-added">➕</span> <strong>追加:</strong> 現在存在するが、ファイルにはないタスク</li>
                                <li><span className="icon-deleted">➖</span> <strong>削除:</strong> ファイルにはあるが、現在は存在しないタスク</li>
                                <li><span className="icon-modified">✏️</span> <strong>変更:</strong> 同じIDで内容が変わったタスク</li>
                            </ul>
                        </div>
                    )}
                </div>

                <div className="diff-viewer-footer">
                    <button className="btn-close" onClick={onClose}>閉じる</button>
                </div>
            </div>

            {/* コンテキストメニュー */}
            {contextMenu && (
                <div
                    className="diff-context-menu"
                    style={{ left: contextMenu.x, top: contextMenu.y }}
                    onClick={(e) => e.stopPropagation()}
                >
                    <button
                        className="diff-context-menu-item"
                        onClick={() => {
                            executeRevert(contextMenu.diff, contextMenu.fieldKey);
                            handleCloseContextMenu();
                        }}
                    >
                        元に戻す (Undo)
                    </button>
                </div>
            )}
        </div>
    );
}
