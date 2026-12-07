/**
 * タスクを Redmine のチケットに登録する部品（編集画面の中と、右クリックメニューから開くモーダルで使う）。
 *
 * - 登録済みの祖先（主の親をたどる）があれば、そのチケットの子として、同じプロジェクトに登録する（プロジェクトは選ばない）。
 * - 無ければ、設定で選んだプロジェクトから選ぶ（前回選んだものを覚えておく）。
 * - 「子孫もまとめて登録」で、子孫（工程は除く）も親から順に登録する。工程は工程行のチケットの説明に入る。
 */
import { useEffect, useState } from 'react';
import * as api from '../../services/api';
import type { RedmineIssueRef, RedmineTarget, Task } from '../../types/gantt';
import { notify } from '../../utils/dialogs';
import { isRedmineConfigured, upsertRedmineIssues, useRedmineSettings } from '../../utils/redmineStore';
import { useModal } from '../../hooks/useModal';
import '../Header/Header.css';
import './Redmine.css';

const LAST_PROJECT_KEY = 'redmine_lastProjectId';

function readLastProject(): number | null {
  try {
    const value = Number(window.localStorage.getItem(LAST_PROJECT_KEY));
    return Number.isInteger(value) && value > 0 ? value : null;
  } catch {
    return null;
  }
}

function writeLastProject(projectId: number): void {
  try {
    window.localStorage.setItem(LAST_PROJECT_KEY, String(projectId));
  } catch {
    // 覚えられなくても登録はできる
  }
}

interface RedmineRegisterPanelProps {
  task: Task;
  /** 「子孫もまとめて登録」の最初の状態 */
  defaultWithChildren?: boolean;
  /** 登録できたら呼ぶ（registered の先頭がこのタスク。登録済みで飛ばしたときは入らない） */
  onRegistered: (registered: RedmineIssueRef[]) => void;
  onCancel?: () => void;
}

export function RedmineRegisterPanel({ task, defaultWithChildren = false, onRegistered, onCancel }: RedmineRegisterPanelProps) {
  const settings = useRedmineSettings();
  const configured = isRedmineConfigured(settings);
  const projects = settings?.projects ?? [];
  const [target, setTarget] = useState<RedmineTarget | null>(null);
  const [targetError, setTargetError] = useState<string | null>(null);
  const [chosenProjectId, setProjectId] = useState<number | null>(readLastProject);
  // 選んだもの（前回選んだもの）が今の一覧に無ければ、一覧の先頭
  const projectId = projects.some((project) => project.id === chosenProjectId) ? chosenProjectId : projects[0]?.id ?? null;
  const [withChildren, setWithChildren] = useState(defaultWithChildren);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    if (!configured) return;
    let cancelled = false;
    void api.getRedmineTarget(task.id).then((result) => {
      if (cancelled) return;
      if (result.success && result.data) setTarget(result.data);
      else setTargetError(result.error || '登録先を調べられませんでした');
    });
    return () => {
      cancelled = true;
    };
  }, [configured, task.id]);

  if (!configured) {
    return (
      <div className="redmine-register">
        <div className="settings-note">ハンバーガーメニューの「Redmine の設定」で、URL と API キーを設定してください。</div>
        {onCancel && <div className="redmine-register-actions"><button className="btn" onClick={onCancel}>閉じる</button></div>}
      </div>
    );
  }

  const underParent = !!target?.parent_issue_id;
  const needsProject = !!target && !underParent && !target.is_step;
  const canRegister = !!target && !target.is_step && !busy && (underParent || projectId !== null);

  const handleRegister = async () => {
    if (!canRegister) return;
    setBusy(true);
    const result = await api.registerRedmine(task.id, needsProject ? projectId : null, withChildren);
    setBusy(false);
    if (!result.success || !result.data) {
      notify(result.error || 'Redmine に登録できませんでした', 'error');
      return;
    }
    if (needsProject && projectId !== null) writeLastProject(projectId);
    const { registered, skipped, error } = result.data;
    upsertRedmineIssues(registered);
    const first = registered.find((ref) => ref.task_id === task.id);
    const summary = registered.length > 1 || skipped > 0
      ? `${registered.length}件を Redmine に登録しました${skipped > 0 ? `（登録済みの${skipped}件は飛ばしました）` : ''}`
      : first
        ? `Redmine のチケット #${first.issue_id} に登録しました`
        : '登録するものはありませんでした';
    if (error) notify(`${summary}。途中で止まりました: ${error}`, 'error');
    else notify(summary, 'success');
    onRegistered(registered);
  };

  return (
    <div className="redmine-register">
      {!target && !targetError && <div className="settings-note">登録先を調べています…</div>}
      {targetError && <div className="settings-error">{targetError}</div>}
      {target?.is_step && (
        <div className="settings-note">工程は登録しません。工程行のチケットの説明に、チェックボックスの一覧として入ります。</div>
      )}
      {underParent && (
        <div className="settings-note">
          [{target!.parent_task_id}] のチケット #{target!.parent_issue_id} の子として、同じプロジェクトに登録します。
        </div>
      )}
      {needsProject && (
        projects.length === 0 ? (
          <div className="settings-note">「Redmine の設定」で、登録に使うプロジェクトを選んでください。</div>
        ) : (
          <label className="settings-field">
            <span>プロジェクト</span>
            <select
              className="settings-input"
              value={projectId ?? ''}
              onChange={(event) => setProjectId(Number(event.target.value) || null)}
            >
              {projects.map((project) => (
                <option key={project.id} value={project.id}>{project.name}</option>
              ))}
            </select>
          </label>
        )
      )}
      {target && !target.is_step && (
        <label className="redmine-check">
          <input type="checkbox" checked={withChildren} onChange={(event) => setWithChildren(event.target.checked)} />
          <span>
            子孫もまとめて登録する
            {target.subtree_count > 0 && `（${target.subtree_count}件）`}
            。工程は工程行のチケットの説明に入ります
          </span>
        </label>
      )}
      <div className="redmine-register-actions">
        {onCancel && <button className="btn" onClick={onCancel}>キャンセル</button>}
        <button className="btn primary" disabled={!canRegister} onClick={() => void handleRegister()}>
          {busy ? '登録中…' : '登録'}
        </button>
      </div>
    </div>
  );
}

interface RedmineRegisterModalProps {
  task: Task;
  onClose: () => void;
}

/** 右クリックメニューの「Redmine に登録」から開くモーダル */
export function RedmineRegisterModal({ task, onClose }: RedmineRegisterModalProps) {
  const modal = useModal(onClose, { label: 'Redmine に登録' });
  return (
    <div className="settings-modal-overlay" {...modal.overlayProps}>
      <div className="settings-modal" {...modal.dialogProps}>
        <div className="settings-modal-header">
          <h3>Redmine に登録</h3>
          <button className="close-btn" aria-label="閉じる" onClick={() => onClose()}>✕</button>
        </div>
        <div className="settings-modal-body">
          <div className="hierarchy-path">[{task.id}] {task.text}</div>
          <RedmineRegisterPanel task={task} defaultWithChildren onRegistered={() => onClose()} onCancel={onClose} />
        </div>
      </div>
    </div>
  );
}
