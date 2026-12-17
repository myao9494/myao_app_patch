/**
 * 自分のチケットの取り込み（ツールバーの「自分のチケット」から開く）。
 *
 * API キーの本人が担当のチケットを一覧にし（既定は未完了だけ。「終了したものも出す」で終了したものも）、
 * 選んだものをタスクにしてつなぐ。タスクはプロジェクト「Redmine の自分のチケット」の下に置かれ、
 * そのあとは登録したタスクと同じく「Redmine 同期」で取り込む・送るを選ぶ。
 * 取り込み済み（どれかのタスクとつながっている）チケットは選べない。まだのものは最初から選んである。
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import * as api from '../../services/api';
import type { RedmineMyIssue, RedmineMyIssues } from '../../types/gantt';
import { notify } from '../../utils/dialogs';
import { openRedmineIssue, upsertRedmineIssues } from '../../utils/redmineStore';
import { useModal } from '../../hooks/useModal';
import '../Header/Header.css';
import './Redmine.css';

interface RedmineImportModalProps {
  onClose: () => void;
  /** 取り込んだあと（アプリのデータを取り直す） */
  onImported: () => void;
}

function period(issue: RedmineMyIssue): string {
  if (!issue.start_date && !issue.due_date) return '（日付なし）';
  return `${issue.start_date ?? ''} 〜 ${issue.due_date ?? ''}`;
}

export function RedmineImportModal({ onClose, onImported }: RedmineImportModalProps) {
  const [includeClosed, setIncludeClosed] = useState(false);
  const [data, setData] = useState<RedmineMyIssues | null>(null);
  const [selected, setSelected] = useState<Set<number>>(new Set());
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const modal = useModal(onClose, { label: '自分のチケットを取り込む' });

  const applyList = useCallback((result: Awaited<ReturnType<typeof api.getRedmineMyIssues>>) => {
    if (!result.success || !result.data) {
      setError(result.error || 'Redmine からチケットを読めませんでした');
      return;
    }
    setError(null);
    setData(result.data);
    setSelected(new Set(result.data.issues.filter((issue) => issue.task_id === null).map((issue) => issue.issue_id)));
  }, []);

  useEffect(() => {
    let cancelled = false;
    void api.getRedmineMyIssues(includeClosed).then((result) => {
      if (!cancelled) applyList(result);
    });
    return () => {
      cancelled = true;
    };
  }, [includeClosed, applyList]);

  const importable = useMemo(() => data?.issues.filter((issue) => issue.task_id === null) ?? [], [data]);
  const chosen = importable.filter((issue) => selected.has(issue.issue_id));

  const toggle = (issueId: number) => {
    setSelected((current) => {
      const next = new Set(current);
      if (next.has(issueId)) next.delete(issueId);
      else next.add(issueId);
      return next;
    });
  };

  const setAll = (on: boolean) => setSelected(new Set(on ? importable.map((issue) => issue.issue_id) : []));

  const handleImport = async () => {
    if (chosen.length === 0) return;
    setBusy(true);
    const result = await api.importRedmineMyIssues(chosen.map((issue) => issue.issue_id));
    setBusy(false);
    if (!result.success || !result.data) {
      setError(result.error || '取り込めませんでした');
      return;
    }
    const { imported, skipped } = result.data;
    upsertRedmineIssues(imported);
    notify(
      `Redmine のチケットを ${imported.length}件取り込みました${skipped ? `（${skipped}件は取り込み済みか見つからないので飛ばしました）` : ''}`,
      'success',
    );
    onImported();
    onClose();
  };

  return (
    <div className="settings-modal-overlay" {...modal.overlayProps}>
      <div className="settings-modal redmine-import" {...modal.dialogProps}>
        <div className="settings-modal-header">
          <h2>自分のチケットを取り込む</h2>
          <button className="close-btn" aria-label="閉じる" onClick={() => onClose()}>✕</button>
        </div>
        <div className="settings-modal-body">
          <div className="redmine-row">
            <label>
              <input
                type="checkbox"
                checked={includeClosed}
                onChange={(event) => {
                  setData(null); // 読み直すあいだは、前の一覧を出さない
                  setIncludeClosed(event.target.checked);
                }}
              />
              終了したものも出す
            </label>
            {data && importable.length > 0 && (
              <>
                <button className="btn btn-small" onClick={() => setAll(true)}>すべて選ぶ</button>
                <button className="btn btn-small" onClick={() => setAll(false)}>すべて外す</button>
              </>
            )}
          </div>
          {!data && !error && <div>Redmine からチケットを読んでいます…</div>}
          {data && (
            <div className="settings-note">
              {data.user_name} さんが担当のチケット {data.issues.length}件（取り込み済み {data.issues.length - importable.length}件）。
              取り込んだタスクは「Redmine の自分のチケット」の下に置き、そのあとは「Redmine 同期」でそろえます。
            </div>
          )}
          {data && data.issues.length === 0 && <div className="settings-note">担当のチケットはありません。</div>}
          {data && data.issues.length > 0 && (
            <table className="redmine-import-table">
              <thead>
                <tr>
                  <th aria-label="選ぶ" />
                  <th>チケット</th>
                  <th>プロジェクト</th>
                  <th>ステータス</th>
                  <th>期間</th>
                  <th>進捗</th>
                </tr>
              </thead>
              <tbody>
                {data.issues.map((issue) => {
                  const imported = issue.task_id !== null;
                  return (
                    <tr key={issue.issue_id} className={imported ? 'is-imported' : undefined}>
                      <td>
                        <input
                          type="checkbox"
                          aria-label={`#${issue.issue_id} ${issue.subject} を取り込む`}
                          disabled={imported}
                          checked={!imported && selected.has(issue.issue_id)}
                          onChange={() => toggle(issue.issue_id)}
                        />
                      </td>
                      <td>
                        <a
                          href={issue.url}
                          onClick={(event) => {
                            event.preventDefault();
                            openRedmineIssue(issue.issue_id);
                          }}
                        >
                          #{issue.issue_id}
                        </a>{' '}
                        {issue.tracker_name && <span className="redmine-muted">[{issue.tracker_name}] </span>}
                        {issue.subject}
                        {imported && <span className="redmine-muted">（取り込み済み [{issue.task_id}]）</span>}
                      </td>
                      <td>{issue.project_name}</td>
                      <td className="redmine-import-nowrap">{issue.status_name}</td>
                      <td className="redmine-import-nowrap">{period(issue)}</td>
                      <td className="redmine-import-nowrap">{issue.is_closed ? 100 : issue.done_ratio}%</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
          {error && <div className="settings-error redmine-pre">{error}</div>}
        </div>
        <div className="settings-modal-footer">
          <button className="btn" onClick={() => onClose()}>閉じる</button>
          <button className="btn primary" disabled={busy || chosen.length === 0} onClick={() => void handleImport()}>
            {chosen.length > 0 ? `${chosen.length}件を取り込む` : '取り込む'}
          </button>
        </div>
      </div>
    </div>
  );
}
