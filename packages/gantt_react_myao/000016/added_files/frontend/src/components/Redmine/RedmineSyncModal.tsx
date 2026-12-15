/**
 * Redmine 同期の画面（ツールバーの「Redmine 同期」から開く）。
 *
 * つながっているチケットと項目ごとに比べ、前回そろえてから変わったものを出す。
 * 項目ごとに「取り込む（Redmine → アプリ）」「送る（アプリ → Redmine）」「このままにする（差を残したまま、
 * 次に変わるまで出さない）」「今回は何もしない」を選んで適用する。
 * 既定: 開始日・期日・進捗 → このままにする。それ以外は Redmine だけが変わった → 取り込む / アプリだけが変わった → 送る /
 * 両方 → 選ぶまで何もしない。
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import * as api from '../../services/api';
import type { RedmineComment, RedmineDiff, RedmineDiffItem, RedmineSyncAction } from '../../types/gantt';
import { choicesFor, defaultChoice, itemKey, type SyncChoice as Choice } from '../../utils/redmineSync';
import { notify } from '../../utils/dialogs';
import { useModal } from '../../hooks/useModal';
import '../Header/Header.css';
import './Redmine.css';

const STATE_LABELS: Record<RedmineDiffItem['state'], string> = {
  redmine: 'Redmine で変更',
  app: 'アプリで変更',
  conflict: '両方で変更',
  missing: '見つからない',
};

const CHOICE_LABELS: Record<Choice, string> = {
  pull: '← 取り込む',
  push: '送る →',
  accept: 'このままにする',
  unlink: 'つながりを外す',
  skip: '今回は何もしない',
};

interface RedmineSyncModalProps {
  onClose: () => void;
  /** 適用したあと（アプリのデータを取り直す・件数を数え直す） */
  onApplied: () => void;
}

export function RedmineSyncModal({ onClose, onApplied }: RedmineSyncModalProps) {
  const [diff, setDiff] = useState<RedmineDiff | null>(null);
  const [choices, setChoices] = useState<Record<string, Choice>>({});
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // 適用中はボタンが押せなくなり、フォーカスが画面から外れる。Esc で閉じられるよう、画面に戻す
  const modal = useModal(onClose, { label: 'Redmine 同期' });

  const applyDiff = useCallback((result: Awaited<ReturnType<typeof api.getRedmineDiff>>) => {
    if (!result.success || !result.data) {
      setError(result.error || 'Redmine と比べられませんでした');
      return;
    }
    setError(null);
    setDiff(result.data);
    setChoices(Object.fromEntries(result.data.items.map((item) => [itemKey(item), defaultChoice(item)])));
  }, []);

  const load = useCallback(async () => applyDiff(await api.getRedmineDiff(true)), [applyDiff]);

  useEffect(() => {
    let cancelled = false;
    void api.getRedmineDiff(true).then((result) => {
      if (!cancelled) applyDiff(result);
    });
    return () => {
      cancelled = true;
    };
  }, [applyDiff]);

  const groups = useMemo(() => {
    const byTask = new Map<number, RedmineDiffItem[]>();
    diff?.items.forEach((item) => byTask.set(item.task_id, [...(byTask.get(item.task_id) ?? []), item]));
    return [...byTask.values()];
  }, [diff]);

  const setAll = (state: RedmineDiffItem['state'], choice: Choice) => {
    setChoices((current) => {
      const next = { ...current };
      diff?.items.forEach((item) => {
        if (item.state === state && choicesFor(item).includes(choice)) next[itemKey(item)] = choice;
      });
      return next;
    });
  };

  /** 1件のチケットの項目を、選べるものだけまとめて同じ操作にする */
  const setTask = (items: RedmineDiffItem[], choice: Choice) => {
    setChoices((current) => {
      const next = { ...current };
      items.forEach((item) => {
        if (choicesFor(item).includes(choice)) next[itemKey(item)] = choice;
      });
      return next;
    });
  };

  const selected = (diff?.items ?? [])
    .map((item) => ({ item, choice: choices[itemKey(item)] ?? 'skip' }))
    .filter((entry): entry is { item: RedmineDiffItem; choice: RedmineSyncAction } => entry.choice !== 'skip');

  const handleApply = async () => {
    if (selected.length === 0) return;
    setBusy(true);
    const result = await api.applyRedmineSync(
      selected.map(({ item, choice }) => ({ task_id: item.task_id, field: item.field, action: choice })),
    );
    setBusy(false);
    if (!result.success || !result.data) {
      setError(result.error || '適用できませんでした');
      return;
    }
    const { pulled, pushed, accepted, unlinked, errors } = result.data;
    const parts = [
      pulled && `取り込み ${pulled}件`,
      pushed && `送信 ${pushed}件`,
      accepted && `このまま ${accepted}件`,
      unlinked && `つながりを外す ${unlinked}件`,
    ].filter(Boolean);
    if (errors.length > 0) {
      setError(errors.join('\n'));
      notify(`一部を適用できませんでした（${parts.join('・') || '0件'}）`, 'error');
    } else {
      notify(`Redmine と同期しました（${parts.join('・')}）`, 'success');
    }
    onApplied();
    await load();
    modal.focusDialog();
  };

  const countOf = (state: RedmineDiffItem['state']) => diff?.items.filter((item) => item.state === state).length ?? 0;

  return (
    <div className="settings-modal-overlay" {...modal.overlayProps}>
      <div className="settings-modal redmine-sync" {...modal.dialogProps}>
        <div className="settings-modal-header">
          <h2>Redmine 同期</h2>
          <button className="close-btn" aria-label="閉じる" onClick={() => onClose()}>✕</button>
        </div>
        <div className="settings-modal-body">
          {!diff && !error && <div>Redmine と比べています…</div>}
          {diff && (
            <div className="redmine-row">
              <span className="redmine-muted">
                {diff.linked_count}件のチケットと比べました（{diff.checked_at.slice(11, 16)}）
              </span>
              {countOf('redmine') > 0 && (
                <button className="btn" onClick={() => setAll('redmine', 'pull')}>Redmine の変更をすべて取り込む</button>
              )}
              {countOf('app') > 0 && (
                <button className="btn" onClick={() => setAll('app', 'push')}>アプリの変更をすべて送る</button>
              )}
              <button className="btn" disabled={busy} onClick={() => void load()}>比べ直す</button>
            </div>
          )}
          {diff && diff.items.length === 0 && <div className="settings-note">違いはありません。</div>}
          {groups.map((items) => {
            const head = items[0];
            // どの項目にも同じ説明（つないだばかり など）があるときは、チケットの見出しの下に1回だけ出す
            const sharedNote = items.length > 1 && items.every((item) => item.note === head.note) ? head.note : null;
            return (
              <section key={head.task_id} className="redmine-sync-task">
                <div className="redmine-sync-task-head">
                  <span>[{head.task_id}] {head.task_text}</span>
                  <a href={head.issue_url} target="_blank" rel="noreferrer">#{head.issue_id}</a>
                  {items.length > 1 && items.some((item) => item.can_pull) && (
                    <button className="btn btn-small" onClick={() => setTask(items, 'pull')}>このチケットはすべて取り込む</button>
                  )}
                  {items.length > 1 && items.some((item) => item.can_push) && (
                    <button className="btn btn-small" onClick={() => setTask(items, 'push')}>すべて送る</button>
                  )}
                </div>
                {sharedNote && <div className="redmine-note">{sharedNote}</div>}
                <RedmineComments comments={(diff?.comments ?? []).filter((comment) => comment.task_id === head.task_id)} />
                <table className="redmine-sync-table">
                  <thead>
                    <tr>
                      <th>項目</th>
                      <th>アプリ</th>
                      <th>Redmine</th>
                      <th>どうする</th>
                    </tr>
                  </thead>
                  <tbody>
                    {items.map((item) => (
                      <tr key={itemKey(item)} className={`state-${item.state}`}>
                        <td>
                          <div>{item.label}</div>
                          <span className={`redmine-state state-${item.state}`}>{STATE_LABELS[item.state]}</span>
                          {item.note && item.note !== sharedNote && <div className="redmine-note">{item.note}</div>}
                        </td>
                        <td className="redmine-value">{item.app_display}</td>
                        <td className="redmine-value">{item.redmine_display}</td>
                        <td>
                          <select
                            aria-label={`[${item.task_id}] ${item.label} をどうする`}
                            value={choices[itemKey(item)] ?? 'skip'}
                            onChange={(event) =>
                              setChoices((current) => ({ ...current, [itemKey(item)]: event.target.value as Choice }))
                            }
                          >
                            {choicesFor(item).map((choice) => (
                              <option key={choice} value={choice}>{CHOICE_LABELS[choice]}</option>
                            ))}
                          </select>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </section>
            );
          })}
          {error && <div className="settings-error redmine-pre">{error}</div>}
        </div>
        <div className="settings-modal-footer">
          <button className="btn" onClick={() => onClose()}>閉じる</button>
          <button className="btn primary" disabled={busy || selected.length === 0} onClick={() => void handleApply()}>
            {selected.length > 0 ? `${selected.length}件を適用` : '適用'}
          </button>
        </div>
      </div>
    </div>
  );
}

/** 前回そろえてから Redmine に付いたコメント（取り込むかどうかを決める手がかり） */
function RedmineComments({ comments }: { comments: RedmineComment[] }) {
  if (comments.length === 0) return null;
  return (
    <div className="redmine-comments" aria-label="Redmine の新しいコメント">
      <div className="redmine-comments-title">Redmine の新しいコメント</div>
      {comments.map((comment) => (
        <div key={`${comment.created_on}-${comment.author}`} className="redmine-comment">
          <div className="redmine-muted">
            {comment.author || '（名前なし）'}・{comment.created_on.slice(5, 16).replace('-', '/')}
          </div>
          <div className="redmine-pre">{comment.notes}</div>
        </div>
      ))}
    </div>
  );
}
