/**
 * 「タスクの編集」画面（付箋の右クリック → タスクの編集）
 *
 * - 開くと Redmine からチケットを読み直して欄に入れる（付箋の文字ではなく、Redmine の今の値を正にする）
 * - 欄: 題名・開始日・ずらす日数・期間（日）・終了日（表示だけ）・担当者・ステータス・進捗率・説明
 *   開始日・ずらす日数・期間は gantt_react_myao の編集画面と同じ（taskPeriod.ts。期間は暦の日数で土日も数え、
 *   終了日 = 開始日 + 期間 - 1 を Redmine の期日にする）
 * - 「保存」で変えた項目だけをその場で Redmine に書き、読み直したチケットを onSaved に渡す（付箋はパネルがそろえる。taskEdit.ts）。
 *   開いた後にほかの人が Redmine で変えていたら、上書きせずに知らせる
 * - その付箋にボードで変えてまだ同期していない変更があれば、保存すると Redmine の値にそろえ直すことを先に知らせる
 * 通信はバックエンド（/api/wip/issue）だけが行う（Windows 認証（NTLM）もバックエンドが扱う）。
 */
import React, { useEffect, useMemo, useState } from 'react';

import { fetchIssue, updateIssue, type IssueEditData, type WipIssueDetail } from './api';
import { localDateString } from './dueDate';
import { assigneeOptions, doneRatioOptions, initialEditForm, readEditForm, type EditForm } from './taskEditForm';
import {
  describeShift,
  formatDayWithWeekday,
  resolveStartInput,
  SHIFT_INPUT_ERROR,
  shiftDaysOf,
  shiftTextFor,
  START_INPUT_ERROR,
  startFromShift,
} from './taskPeriod';
import type { WipConfig } from './types';

interface Props {
  filepath: string;
  config: WipConfig;
  redmineId: number;
  /** その付箋の、ボードで変えてまだ同期していない変更（なければ空） */
  pendingChanges: string[];
  onSaved: (issue: WipIssueDetail, warning: string | null) => void;
  onClose: () => void;
}

const isImeEnter = (event: React.KeyboardEvent) => event.nativeEvent.isComposing || event.keyCode === 229;

export const TaskEditDialog: React.FC<Props> = ({ filepath, config, redmineId, pendingChanges, onSaved, onClose }) => {
  const [data, setData] = useState<IssueEditData | null>(null);
  const [form, setForm] = useState<EditForm | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const today = useMemo(() => localDateString(), []);

  useEffect(() => {
    let cancelled = false;
    fetchIssue(filepath, redmineId)
      .then((result) => {
        if (cancelled) return;
        setData(result);
        setForm(initialEditForm(result.issue));
      })
      .catch((e: Error) => !cancelled && setLoadError(e.message));
    return () => {
      cancelled = true;
    };
  }, [filepath, redmineId]);

  const issue = data?.issue ?? null;
  // ずらす日数の起点: 開いたときの開始日（なければ今日）
  const base = issue?.startDate ?? today;
  const read = issue && form ? readEditForm(issue, form, today) : null;
  const dirty = !!read && (!read.ok || Object.keys(read.changes).length > 0);

  const update = (patch: Partial<EditForm>) => setForm((current) => (current ? { ...current, ...patch } : current));
  const setStartText = (startText: string) => {
    const shiftText = shiftTextFor(base, startText);
    update(shiftText === null ? { startText } : { startText, shiftText });
  };
  const setShiftText = (shiftText: string) => {
    const startText = startFromShift(base, shiftText);
    update(startText === null ? { shiftText } : { shiftText, startText });
  };

  const close = () => {
    if (saving) return;
    if (dirty && !window.confirm('編集中の内容は保存されていません。保存せずに閉じますか？')) return;
    onClose();
  };

  const save = async () => {
    if (!issue || !read || saving) return;
    if (read.ok === false) {
      setError(read.message);
      return;
    }
    if (!Object.keys(read.changes).length) {
      onClose();
      return;
    }
    setError(null);
    setSaving(true);
    try {
      const result = await updateIssue(filepath, issue.id, issue.updatedOn, read.changes);
      onSaved(result.issue, result.warning);
    } catch (e) {
      setError((e as Error).message);
      setSaving(false);
    }
  };

  const handleKeyDown = (event: React.KeyboardEvent) => {
    // 図面のショートカット（Excalidraw・WIP の Shift+N など）に渡さない
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      close();
    } else if (event.key === 'Enter' && !isImeEnter(event) && !(event.target instanceof HTMLTextAreaElement)) {
      event.preventDefault();
      void save();
    }
  };

  const resolvedStart = form && form.startText.trim() ? resolveStartInput(form.startText, base) : null;
  const shiftDays = form ? (form.shiftText.trim() === '' ? 0 : shiftDaysOf(form.shiftText)) : 0;

  return (
    <div className="wip-dialog-backdrop wip-dialog-backdrop--top" onKeyDown={handleKeyDown}>
      <div className="wip-dialog wip-task-edit" role="dialog" aria-modal="true" aria-label="タスクの編集">
        <h2>
          タスクの編集{' '}
          {issue && (
            <a href={issue.url} target="_blank" rel="noreferrer">
              #{issue.id}
            </a>
          )}
        </h2>
        {loadError && (
          <p className="wip-dialog__warning" role="alert">
            Redmine から読めませんでした: {loadError}
          </p>
        )}
        {!loadError && (!issue || !form) && <p className="wip-dialog__note">Redmine から読んでいます…</p>}
        {issue && form && data && (
          <>
            {pendingChanges.length > 0 && (
              <p className="wip-dialog__warning" aria-label="未同期の変更">
                この付箋には、ボードで変えてまだ同期していない変更があります（{pendingChanges.join('、')}）。
                保存すると、付箋を Redmine の値にそろえ直すため、この変更は消えます。残したいときは、先に「Redmine と同期」をしてください
              </p>
            )}
            <label className="wip-task-edit__field wip-task-edit__wide">
              題名
              <input aria-label="題名" value={form.subject} onChange={(e) => update({ subject: e.target.value })} autoFocus />
            </label>
            <div className="wip-task-edit__period">
              <label className="wip-task-edit__field">
                開始日
                <input
                  aria-label="開始日"
                  value={form.startText}
                  placeholder="例: 2027-01-05、1/5（空なら開始日なし）"
                  onChange={(e) => setStartText(e.target.value)}
                  onFocus={(e) => e.target.select()}
                  onBlur={() => resolvedStart && update({ startText: resolvedStart })}
                />
                <span className={`wip-task-edit__hint${form.startText.trim() && !resolvedStart ? ' is-error' : ''}`}>
                  {!form.startText.trim() ? '開始日なし' : resolvedStart ? formatDayWithWeekday(resolvedStart) : START_INPUT_ERROR}
                </span>
              </label>
              <label className="wip-task-edit__field">
                ずらす日数
                <input
                  aria-label="ずらす日数"
                  value={form.shiftText}
                  inputMode="numeric"
                  placeholder="例: 365、-7"
                  onChange={(e) => setShiftText(e.target.value)}
                  onFocus={(e) => e.target.select()}
                />
                <span className={`wip-task-edit__hint${shiftDays === null ? ' is-error' : ''}`}>
                  {shiftDays === null ? SHIFT_INPUT_ERROR : shiftDays === 0 ? '今の開始日から動かす日数' : describeShift(shiftDays)}
                </span>
              </label>
              <label className="wip-task-edit__field">
                期間（日）
                <input
                  aria-label="期間（日）"
                  value={form.durationText}
                  inputMode="numeric"
                  placeholder="空なら期日なし"
                  onChange={(e) => update({ durationText: e.target.value })}
                  onFocus={(e) => e.target.select()}
                />
                <span className="wip-task-edit__hint">土日も数えます</span>
              </label>
              <div className="wip-task-edit__field">
                終了日
                <output aria-label="終了日" className="wip-task-edit__end">
                  {read && read.ok ? (read.due ? formatDayWithWeekday(read.due) : 'なし（期日なし）') : '—'}
                </output>
                <span className="wip-task-edit__hint">Redmine の期日になります</span>
              </div>
            </div>
            <p className="wip-dialog__note">
              「ずらす日数」に日数（365 → 365日後、-7 → 7日前）を入れると、開始日がその日になります（期間は保ちます）。
              {!issue.startDate && issue.dueDate && `今の期日 ${formatDayWithWeekday(issue.dueDate)} は、開始日と期間を入れるまで変えません。`}
            </p>
            <div className="wip-task-edit__row">
              <label className="wip-task-edit__field">
                担当者
                <select
                  aria-label="担当者"
                  value={form.assigneeId === null ? '' : String(form.assigneeId)}
                  onChange={(e) => update({ assigneeId: e.target.value === '' ? null : Number(e.target.value) })}
                >
                  {assigneeOptions(config, issue).map((option) => (
                    <option key={option.id ?? 'none'} value={option.id === null ? '' : String(option.id)}>
                      {option.label}
                    </option>
                  ))}
                </select>
              </label>
              <label className="wip-task-edit__field">
                ステータス
                <select
                  aria-label="ステータス"
                  value={form.statusId === null ? '' : String(form.statusId)}
                  onChange={(e) => update({ statusId: Number(e.target.value) })}
                >
                  {data.statuses.map((status) => (
                    <option key={status.id} value={String(status.id)}>
                      {status.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="wip-task-edit__field">
                進捗率
                <select aria-label="進捗率" value={String(form.doneRatio)} onChange={(e) => update({ doneRatio: Number(e.target.value) })}>
                  {doneRatioOptions(issue.doneRatio).map((ratio) => (
                    <option key={ratio} value={String(ratio)}>
                      {ratio} %
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className="wip-task-edit__field wip-task-edit__wide">
              説明
              <textarea aria-label="説明" rows={6} value={form.description} onChange={(e) => update({ description: e.target.value })} />
            </label>
          </>
        )}
        {error && (
          <p className="wip-dialog__warning" role="alert">
            {error}
          </p>
        )}
        <div className="wip-dialog__buttons">
          <button type="button" onClick={close} disabled={saving}>
            キャンセル
          </button>
          <button type="button" onClick={() => void save()} disabled={!issue || saving}>
            {saving ? 'Redmine に保存しています…' : '保存'}
          </button>
        </div>
      </div>
    </div>
  );
};
