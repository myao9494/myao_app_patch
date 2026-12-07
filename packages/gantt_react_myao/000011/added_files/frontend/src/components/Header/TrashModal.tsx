/**
 * ゴミ箱のモーダル。削除したタスク・工程を、新しい順に出し、戻す・完全に削除する・空にすることができる。
 * 戻すと、タスクは同じ ID で、子孫・親子の関係・リンクと一緒に元の場所へ戻る（親がもうなければ最上位へ）。
 */
import { useCallback, useEffect, useState } from 'react';
import * as api from '../../services/api';
import type { TrashEntry } from '../../types/gantt';
import { notify, showConfirm } from '../../utils/dialogs';
import { useModal } from '../../hooks/useModal';
import './Header.css';

interface TrashModalProps {
  /** 戻す（全データの取り直しまで行う）。成功したら true */
  onRestore: (trashId: number) => Promise<boolean>;
  onClose: () => void;
}

function describe(entry: TrashEntry): string {
  const name = `[${entry.root_id}] ${entry.text || '(名前なし)'}`;
  return entry.task_count > 1 ? `${name} ほか${entry.task_count - 1}件` : name;
}

export function TrashModal({ onRestore, onClose }: TrashModalProps) {
  const modal = useModal(onClose, { label: 'ゴミ箱' });
  const [entries, setEntries] = useState<TrashEntry[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const applyResult = useCallback((result: Awaited<ReturnType<typeof api.getTrash>>) => {
    if (result.success && result.data) {
      setEntries(result.data);
      setError(null);
    } else {
      setError(result.error || 'ゴミ箱の取得に失敗しました');
    }
  }, []);

  const reload = useCallback(async () => applyResult(await api.getTrash()), [applyResult]);

  useEffect(() => {
    let cancelled = false;
    void api.getTrash().then((result) => {
      if (!cancelled) applyResult(result);
    });
    return () => {
      cancelled = true;
    };
  }, [applyResult]);

  const run = async (action: () => Promise<void>) => {
    setBusy(true);
    try {
      await action();
    } finally {
      setBusy(false);
    }
  };

  const handleRestore = (entry: TrashEntry) =>
    run(async () => {
      if (await onRestore(entry.id)) notify(`「${describe(entry)}」を戻しました`, 'success');
      await reload();
    });

  const handleDelete = (entry: TrashEntry) =>
    run(async () => {
      if (!(await showConfirm(`「${describe(entry)}」を完全に削除しますか？\nもう戻せなくなります。`, { okLabel: '完全に削除', danger: true }))) return;
      const result = await api.deleteTrashEntry(entry.id);
      if (!result.success) setError(result.error || '削除に失敗しました');
      await reload();
    });

  const handleEmpty = () =>
    run(async () => {
      if (!(await showConfirm(`ゴミ箱の${entries?.length ?? 0}件をすべて完全に削除しますか？\nもう戻せなくなります。`, { okLabel: '空にする', danger: true }))) return;
      const result = await api.emptyTrash();
      if (!result.success) setError(result.error || 'ゴミ箱を空にできませんでした');
      await reload();
    });

  return (
    <div className="settings-modal-overlay" {...modal.overlayProps}>
      <div className="settings-modal" {...modal.dialogProps}>
        <div className="settings-modal-header">
          <h2>ゴミ箱</h2>
          <button className="close-btn" aria-label="閉じる" onClick={() => onClose()}>✕</button>
        </div>
        <div className="settings-modal-body">
          <div className="settings-note">
            削除したタスク・工程です（新しい順に200件まで）。戻すと、同じ ID で、子孫・親子の関係・リンクと一緒に元の場所へ戻ります。
            親がもうないときは最上位に戻ります。
          </div>
          {entries === null && !error && <div>読み込み中...</div>}
          {entries?.length === 0 && <div>ゴミ箱は空です。</div>}
          <ul className="template-list">
            {entries?.map((entry) => (
              <li key={entry.id} className="trash-row">
                <div className="trash-row-text">
                  <span className="trash-row-name">{describe(entry)}</span>
                  <span className="trash-row-date">{entry.deleted_at.slice(0, 16)} に削除</span>
                </div>
                <button className="btn" disabled={busy} onClick={() => void handleRestore(entry)}>戻す</button>
                <button className="btn danger" disabled={busy} onClick={() => void handleDelete(entry)}>完全に削除</button>
              </li>
            ))}
          </ul>
          {error && <div className="settings-error">{error}</div>}
        </div>
        <div className="settings-modal-footer">
          {!!entries?.length && (
            <button className="btn danger" disabled={busy} onClick={() => void handleEmpty()}>ゴミ箱を空にする</button>
          )}
          <button className="btn" onClick={() => onClose()}>閉じる</button>
        </div>
      </div>
    </div>
  );
}
