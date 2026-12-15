/**
 * 自作ガントチャートのモーダル。
 * - TaskEditModal: タスクの項目（階層パス・タスク名・開始日・期間・hyperlink・ToDo・memo・task_schedule・edit_date）と、
 *   開いた場所の番号・メモの編集。hyperlink の横の「開く」でリンク先を開く。スクロールせずに全部を編集できるよう、
 *   横長の2列にする。開始日は、隣の「ずらす日数」の欄に日数（"365" → 365日後）を入れても動かせる（StartDateField.tsx）
 * - ParentPickerModal: 「別の親にも追加」の親を選ぶ
 * - StepInsertModal: 工程の追加（工程名・担当・稼働日数）
 * - StepOrderModal: 工程の順番の変更（工程の一覧をドラッグか ↑↓ で並べ替える）
 * どれも開くたびに入力欄を初期状態から始めるため、閉じている間は呼び出し側でマウントしない。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Occurrence, Owner, Task } from '../../types/gantt';
import { normalizeNumberInput } from '../../utils/numberInput';
import { addDays, parseTaskDate, startOfDay } from '../../utils/dateUtils';
import { daysBetween, formatDayWithWeekday } from '../../utils/dayInput';
import { SHIFT_INPUT_ERROR, START_INPUT_ERROR, ShiftDaysField, StartDateField } from './StartDateField';
import { useStartShift } from './useStartShift';
import { formatDateString } from '../../constants/gantt';
import { formatHyperlink } from '../../utils/hyperlinks';
import * as api from '../../services/api';
import { notify, showConfirm } from '../../utils/dialogs';
import {
  openRedmineIssue,
  parseRedmineIssueInput,
  redmineIssueUrl,
  removeRedmineIssue,
  upsertRedmineIssues,
  useRedmineIssues,
} from '../../utils/redmineStore';
import { RedmineRegisterPanel } from '../Redmine/RedmineRegisterPanel';
import { useModal } from '../../hooks/useModal';
import '../Header/Header.css';
import { isPlainEnter } from '../../utils/ime';
import { getOwnerLabel } from '../../utils/ownerStore';
import { isTaskDone } from '../../utils/processRows';
import { getContinueStepInsert, setContinueStepInsert } from './stepInsertContinue';

interface ModalFrameProps {
  title: string;
  onClose: () => void;
  /** Enter（Shift なし・日本語入力の確定でない）で呼ぶ。標準の編集画面と同じ */
  onEnter?: () => void;
  footer: React.ReactNode;
  children: React.ReactNode;
  /** 横長の画面にする（編集画面。中身を2列に並べる） */
  wide?: boolean;
}

function ModalFrame({ title, onClose, onEnter, footer, children, wide }: ModalFrameProps) {
  const modal = useModal(onClose, {
    label: title,
    // Enter で実行する。Esc は共通の動き（閉じる）に任せる
    onKeyDown: (event) => {
      if (isPlainEnter(event) && !event.shiftKey && onEnter) {
        event.preventDefault();
        onEnter();
      }
    },
  });
  return (
    <div className="settings-modal-overlay" {...modal.overlayProps}>
      <div className={`settings-modal${wide ? ' cg-wide-modal' : ''}`} {...modal.dialogProps}>
        <div className="settings-modal-header">
          <h3>{title}</h3>
          <button className="close-btn" aria-label="閉じる" onClick={() => onClose()}>✕</button>
        </div>
        <div className={`settings-modal-body${wide ? ' cg-wide-modal-body' : ''}`}>{children}</div>
        <div className="settings-modal-footer">{footer}</div>
      </div>
    </div>
  );
}

// --- タスクの編集 ---

export interface TaskEditValues {
  task: Pick<Task, 'text' | 'hyperlink' | 'ToDo' | 'memo' | 'task_schedule' | 'edit_date'>;
  /** 開始日・終了日（変えたときだけ。終了日は開始日 + 期間。'YYYY-MM-DD HH:mm:ss'） */
  period?: { start_date: string; end_date: string };
  /** 開いた場所の番号・メモ（その場所にオカレンスがなければ undefined） */
  occurrence?: { find_no: string | null; note: string | null };
}

interface TaskEditModalProps {
  task: Task;
  occurrence: Occurrence | null;
  /** 開いた場所（親の名前。最上位なら null） */
  placeLabel: string | null;
  /** 最上位からの道筋（"[1]親 > [2]子"。表示だけ） */
  hierarchy: string;
  onClose: () => void;
  /** 保存に成功したら true（モーダルを閉じる） */
  onSave: (values: TaskEditValues) => Promise<boolean>;
  /**
   * 保存済みのリンクを開く（Obsidian ノートはタスク ID で探し直してから開く）。
   * 開いたリンクを返す（探し直してリンクが変わったら、その後のリンク）。
   */
  onOpenHyperlink: (hyperlink: string) => Promise<string | null>;
}

export function TaskEditModal({ task, occurrence, placeLabel, hierarchy, onClose, onSave, onOpenHyperlink }: TaskEditModalProps) {
  // 期間: 開始日と期間（暦の日数。終了日は開始日 + 期間。期間設定と同じ）。開始日は「ずらす日数」でも動かせる。
  // 工程行は期間が工程から決まるので、開始日だけ（工程をまとめて動かす）。マイルストーンも開始日だけ（期間の日数は保つ）
  const initialStart = startOfDay(parseTaskDate(task.start_date) ?? new Date());
  const initialEnd = startOfDay(parseTaskDate(task.end_date) ?? addDays(initialStart, 1));
  const initialDuration = Math.max(1, daysBetween(initialEnd, initialStart));
  const isProcessRowTask = Number(task.kind_task) === 4;
  const startOnly = isProcessRowTask || Number(task.kind_task) === 3;
  const { startText, setStartText, shiftText, setShiftText, startDate, shiftDays, startChanged } = useStartShift(initialStart);
  const [durationText, setDurationText] = useState(String(initialDuration));
  const durationValue = Number(normalizeNumberInput(durationText.trim()));
  const durationError = Number.isInteger(durationValue) && durationValue >= 1 ? null : '1以上の日数を入れてください';
  const [text, setText] = useState(task.text);
  const [hyperlink, setHyperlink] = useState(task.hyperlink ?? '');
  const [todo, setTodo] = useState(task.ToDo ?? '');
  const [memo, setMemo] = useState(task.memo ?? '');
  const [schedule, setSchedule] = useState(task.task_schedule ?? '');
  const [editDate, setEditDate] = useState(task.edit_date ?? '');
  const [note, setNote] = useState(occurrence?.note ?? '');
  const [saving, setSaving] = useState(false);
  // Redmine のチケット番号（つながっていれば、その番号）
  const linkedIssue = useRedmineIssues().get(task.id) ?? null;
  const [issueText, setIssueText] = useState(linkedIssue ? String(linkedIssue.issue_id) : '');
  const [showRegister, setShowRegister] = useState(false);
  const redmineInputRef = useRef<HTMLInputElement>(null);
  const parsedIssue = parseRedmineIssueInput(issueText);
  const typedIssueId = typeof parsedIssue === 'number' ? parsedIssue : null;

  // 入力を変えたまま閉じようとしたら（Esc・背景・✕・キャンセル）、捨ててよいか確かめる
  const dirty =
    startChanged ||
    shiftText.trim() !== '' ||
    (!startOnly && durationText !== String(initialDuration)) ||
    text !== task.text ||
    hyperlink !== (task.hyperlink ?? '') ||
    todo !== (task.ToDo ?? '') ||
    memo !== (task.memo ?? '') ||
    schedule !== (task.task_schedule ?? '') ||
    editDate !== (task.edit_date ?? '') ||
    note !== (occurrence?.note ?? '') ||
    issueText !== (linkedIssue ? String(linkedIssue.issue_id) : '');
  const requestClose = async () => {
    if (saving) return;
    if (dirty && !(await showConfirm('編集中の内容は保存されていません。保存せずに閉じますか？', { okLabel: '保存せずに閉じる', danger: true }))) return;
    onClose();
  };

  /** チケット番号を変えていたら、つなぎ直す・外す。失敗したら false（画面を閉じない） */
  const saveRedmineLink = async (): Promise<boolean> => {
    const current = linkedIssue?.issue_id ?? null;
    if (parsedIssue === 'empty') {
      if (current === null) return true;
      const result = await api.unlinkRedmine(task.id);
      if (!result.success) {
        notify(result.error || 'Redmine とのつながりを外せませんでした', 'error');
        return false;
      }
      removeRedmineIssue(task.id);
      return true;
    }
    if (typedIssueId === null) {
      notify('Redmine のチケット番号か、チケットの URL（設定した Redmine のもの）を入れてください', 'error');
      return false;
    }
    if (typedIssueId === current) return true;
    const result = await api.linkRedmine(task.id, typedIssueId);
    if (!result.success || !result.data) {
      notify(result.error || `チケット #${typedIssueId} とつなげませんでした`, 'error');
      return false;
    }
    upsertRedmineIssues([result.data]);
    return true;
  };

  /** 変えた期間（変えていなければ undefined）。読めない開始日・期間なら null */
  const changedPeriod = (): TaskEditValues['period'] | null => {
    if (!startDate || shiftDays === null || (!startOnly && durationError)) return null;
    // 工程行・マイルストーンは期間の日数を保ったまま、開始日だけを動かす
    const end = addDays(startDate, startOnly ? daysBetween(initialEnd, initialStart) : durationValue);
    if (startDate.getTime() === initialStart.getTime() && end.getTime() === initialEnd.getTime()) return undefined;
    return { start_date: formatDateString(startDate), end_date: formatDateString(end) };
  };

  const handleSave = async () => {
    const period = changedPeriod();
    if (period === null) {
      notify(
        shiftDays === null ? `ずらす日数: ${SHIFT_INPUT_ERROR}` : startDate ? `期間: ${durationError}` : `開始日: ${START_INPUT_ERROR}`,
        'error',
      );
      return;
    }
    setSaving(true);
    if (!(await saveRedmineLink())) {
      setSaving(false);
      return;
    }
    const saved = await onSave({
      period,
      task: { text: text.trim() || task.text, hyperlink, ToDo: todo, memo, task_schedule: schedule, edit_date: editDate },
      // 番号（find_no）は画面では入れない（データには残すので、今の値をそのまま渡す）
      occurrence: occurrence ? { find_no: occurrence.find_no ?? null, note: note.trim() || null } : undefined,
    });
    setSaving(false);
    if (saved) onClose();
  };

  /**
   * 入力欄のリンクを開く。保存済みのリンクのままなら、探し直してから開き（ノートが移動されていても開ける）、
   * 探し直して変わったリンクを入力欄にも入れる（保存で古いリンクに戻さないため）。書き換えた後なら、そのまま開く。
   */
  const handleOpenHyperlink = async () => {
    const link = hyperlink.trim();
    if (!link) return;
    if (link !== (task.hyperlink ?? '').trim()) {
      window.open(formatHyperlink(link), '_blank');
      return;
    }
    const opened = await onOpenHyperlink(link);
    if (opened && opened !== link) setHyperlink((current) => (current.trim() === link ? opened : current));
  };

  return (
    <ModalFrame
      title={`[${task.id}] の編集`}
      onClose={() => void requestClose()}
      onEnter={() => void handleSave()}
      wide
      footer={
        <>
          <button className="btn" onClick={() => void requestClose()}>キャンセル</button>
          <button className="btn primary" onClick={() => void handleSave()} disabled={saving}>保存</button>
        </>
      }
    >
      {hierarchy && <div className="hierarchy-path cg-hierarchy cg-wide-full">{hierarchy}</div>}
      <div className="cg-edit-column">
      <label className="settings-field">
        <span>タスク名</span>
        <input className="settings-input" value={text} onChange={(event) => setText(event.target.value)} autoFocus />
      </label>
      <div className="cg-period-fields">
        <div className="settings-field">
          <label htmlFor={`cg-edit-start-${task.id}`}>開始日</label>
          <StartDateField
            id={`cg-edit-start-${task.id}`}
            inputClassName="settings-input"
            value={startText}
            onChange={setStartText}
            base={initialStart}
          />
        </div>
        <div className="settings-field">
          <label htmlFor={`cg-edit-shift-${task.id}`}>ずらす日数</label>
          <ShiftDaysField
            id={`cg-edit-shift-${task.id}`}
            inputClassName="settings-input"
            value={shiftText}
            onChange={setShiftText}
            days={shiftDays}
          />
        </div>
        {!startOnly && (
          <div className="settings-field">
            <label htmlFor={`cg-edit-duration-${task.id}`}>期間（日）</label>
            <input
              id={`cg-edit-duration-${task.id}`}
              className="settings-input"
              inputMode="numeric"
              value={durationText}
              onChange={(event) => setDurationText(event.target.value)}
              onFocus={(event) => event.target.select()}
            />
            <span className={`cg-day-preview${durationError ? ' error' : ''}`}>
              {durationError ?? (startDate ? `最終日 ${formatDayWithWeekday(addDays(startDate, durationValue - 1))}` : '')}
            </span>
          </div>
        )}
      </div>
      <div className="settings-note">
        {isProcessRowTask
          ? '「ずらす日数」に日数（365 → 365日後、-7 → 7日前）を入れると、開始日がその日になります。工程行は、未完了の工程をまとめて動かします（期間は工程で決まります）。'
          : '「ずらす日数」に日数（365 → 365日後、-7 → 7日前）を入れると、開始日がその日になります（期間は保ちます）。'}
      </div>
      <div className="settings-field">
        <label htmlFor={`cg-edit-hyperlink-${task.id}`}>hyperlink</label>
        <div className="cg-hyperlink-field">
          <input
            id={`cg-edit-hyperlink-${task.id}`}
            className="settings-input"
            value={hyperlink}
            onChange={(event) => setHyperlink(event.target.value)}
          />
          <button
            type="button"
            className="btn"
            disabled={!hyperlink.trim()}
            title={hyperlink.trim() ? `リンク先を開く: ${hyperlink.trim()}` : 'リンクがありません'}
            onClick={() => void handleOpenHyperlink()}
          >
            開く
          </button>
        </div>
      </div>
      <div className="settings-field">
        <label htmlFor={`cg-edit-redmine-${task.id}`}>Redmine</label>
        <div className="cg-hyperlink-field">
          <input
            id={`cg-edit-redmine-${task.id}`}
            ref={redmineInputRef}
            className="settings-input"
            placeholder="チケット番号か URL（入れると既にあるチケットとつなぐ。空にすると外す）"
            value={issueText}
            onChange={(event) => setIssueText(event.target.value)}
          />
          <button
            type="button"
            className="btn"
            disabled={typedIssueId === null || !redmineIssueUrl(typedIssueId)}
            title={typedIssueId !== null ? `Redmine のチケット #${typedIssueId} を開く` : 'チケット番号がありません'}
            onClick={() => typedIssueId !== null && openRedmineIssue(typedIssueId)}
          >
            Redmine を開く
          </button>
          {!linkedIssue && (
            <button type="button" className="btn" onClick={() => setShowRegister((shown) => !shown)}>
              Redmine に登録
            </button>
          )}
        </div>
        {showRegister && !linkedIssue && (
          <RedmineRegisterPanel
            task={task}
            // プロジェクトは子孫もまとめて登録することが多いので、既定でオン
            defaultWithChildren={Number(task.kind_task) === 2}
            onRegistered={(registered) => {
              const own = registered.find((ref) => ref.task_id === task.id);
              if (own) setIssueText(String(own.issue_id));
              setShowRegister(false);
              // 登録の欄が消えてもフォーカスを画面の中に残す（Esc・Enter が効くように）
              redmineInputRef.current?.focus();
            }}
            onCancel={() => {
              setShowRegister(false);
              redmineInputRef.current?.focus();
            }}
          />
        )}
      </div>
      <label className="settings-field">
        <span>edit_date</span>
        <input className="settings-input" value={editDate} onChange={(event) => setEditDate(event.target.value)} />
      </label>
      </div>
      <div className="cg-edit-column">
      <label className="settings-field">
        <span>ToDo</span>
        <textarea className="settings-input" rows={4} value={todo} onChange={(event) => setTodo(event.target.value)} />
      </label>
      <label className="settings-field">
        <span>memo</span>
        <textarea className="settings-input" rows={4} value={memo} onChange={(event) => setMemo(event.target.value)} />
      </label>
      <label className="settings-field">
        <span>task_schedule</span>
        <textarea
          className="settings-input"
          rows={3}
          placeholder="YYYY-MM-DD テキスト（1行1件）"
          value={schedule}
          onChange={(event) => setSchedule(event.target.value)}
        />
      </label>
      {occurrence && (
        <>
          <div className="settings-note">{placeLabel ? `「${placeLabel}」の下でのメモ` : 'この場所でのメモ'}</div>
          <label className="settings-field">
            <span>メモ（この親から見た）</span>
            <input className="settings-input" value={note} onChange={(event) => setNote(event.target.value)} />
          </label>
        </>
      )}
      </div>
    </ModalFrame>
  );
}

// --- 別の親にも追加 ---

const MAX_PARENT_CANDIDATES = 50;

interface ParentPickerModalProps {
  task: Task;
  /** 最上位のタスクか（親を足すと、最上位からその親の下へ移る） */
  isTopLevel: boolean;
  tasks: readonly Task[];
  /** 選べないタスク（自分・子孫・今の親） */
  excludedIds: ReadonlySet<number>;
  onClose: () => void;
  /** 追加に成功したら true（モーダルを閉じる） */
  onSubmit: (parentId: number) => Promise<boolean>;
}

export function ParentPickerModal({ task, isTopLevel, tasks, excludedIds, onClose, onSubmit }: ParentPickerModalProps) {
  const [query, setQuery] = useState('');
  const [saving, setSaving] = useState(false);

  const candidates = useMemo(() => {
    const needle = query.trim().toLowerCase();
    return tasks
      .filter((candidate) => !excludedIds.has(candidate.id))
      .filter((candidate) => !needle || candidate.text.toLowerCase().includes(needle) || String(candidate.id).includes(needle))
      // プロジェクトを先に出す
      .sort((a, b) => Number(b.kind_task === 2) - Number(a.kind_task === 2) || a.id - b.id)
      .slice(0, MAX_PARENT_CANDIDATES);
  }, [tasks, excludedIds, query]);

  const choose = async (parentId: number) => {
    setSaving(true);
    const added = await onSubmit(parentId);
    setSaving(false);
    if (added) onClose();
  };

  return (
    <ModalFrame
      title={isTopLevel ? '親の下に入れる' : '別の親にも追加'}
      onClose={onClose}
      footer={<button className="btn" onClick={() => onClose()}>キャンセル</button>}
    >
      <div className="settings-note">
        「[{task.id}] {task.text}」を置く親を選んでください。
        {isTopLevel ? '最上位から、選んだ親の下へ移ります。' : '今の場所はそのまま残ります。'}
      </div>
      <input
        className="settings-input"
        placeholder="名前かIDで検索"
        value={query}
        onChange={(event) => setQuery(event.target.value)}
        autoFocus
      />
      <div className="cg-parent-list">
        {candidates.map((candidate) => (
          <button
            key={candidate.id}
            type="button"
            className="cg-parent-option"
            disabled={saving}
            onClick={() => void choose(candidate.id)}
          >
            [{candidate.id}] {candidate.text}
            {candidate.kind_task === 2 && <span className="cg-parent-kind">pro</span>}
          </button>
        ))}
        {candidates.length === 0 && <div className="settings-note">候補がありません。</div>}
      </div>
    </ModalFrame>
  );
}

// --- 工程の追加 ---

export interface StepInsertValues {
  text: string;
  owner_id: number;
  duration: number;
  /** 前の工程との間隔（稼働日数。0 なら空けない） */
  gap: number;
  /** その間の名前（例: サイン取り。前の工程 → この工程 のリンクの文字になる） */
  gap_label: string | null;
}

interface StepInsertModalProps {
  /** どの工程の後ろか（末尾なら null） */
  afterLabel: string | null;
  owners: readonly Owner[];
  onClose: () => void;
  /** 追加に成功したら true（「続けて追加する」でなければモーダルを閉じる） */
  onSubmit: (values: StepInsertValues) => Promise<boolean>;
}

export function StepInsertModal({ afterLabel, owners, onClose, onSubmit }: StepInsertModalProps) {
  const [text, setText] = useState('');
  const [ownerId, setOwnerId] = useState(owners[0]?.id ?? 0);
  const [durationInput, setDurationInput] = useState('1');
  // 前の工程との間（例: サイン取りの期間として7日空ける）
  const [gapInput, setGapInput] = useState('0');
  const [gapLabel, setGapLabel] = useState('');
  const [saving, setSaving] = useState(false);
  const [continueMode, setContinueMode] = useState(getContinueStepInsert);
  // この画面で足した工程（続けて追加するときに、どこまで足したか分かるように）
  const [added, setAdded] = useState<string[]>([]);
  const textRef = useRef<HTMLInputElement>(null);
  const duration = Number(normalizeNumberInput(durationInput));
  const gap = gapInput.trim() === '' ? 0 : Number(normalizeNumberInput(gapInput));
  const canSubmit =
    text.trim() !== '' && Number.isInteger(duration) && duration >= 1 && Number.isInteger(gap) && gap >= 0 && !saving;

  const handleSubmit = async () => {
    if (!canSubmit) return;
    setSaving(true);
    const name = text.trim();
    const label = gapLabel.trim() || null;
    const ok = await onSubmit({ text: name, owner_id: ownerId, duration, gap, gap_label: label });
    setSaving(false);
    if (!ok) return;
    if (!continueMode) {
      onClose();
      return;
    }
    // 続けて追加: 工程名・日数・間を空にして、次の工程を入れられるようにする（担当はそのまま）
    const gapNote = gap > 0 || label ? `（${[label, gap > 0 ? `${gap}日` : ''].filter(Boolean).join(' ')}）` : '';
    setAdded((prev) => [...prev, `${gapNote}${name}`]);
    setText('');
    setDurationInput('1');
    setGapInput('0');
    setGapLabel('');
    textRef.current?.focus();
  };

  return (
    <ModalFrame
      title="工程を追加"
      onClose={onClose}
      onEnter={() => void handleSubmit()}
      footer={
        <>
          <label className="step-insert-continue">
            <input
              type="checkbox"
              checked={continueMode}
              onChange={(event) => {
                setContinueStepInsert(event.target.checked);
                setContinueMode(event.target.checked);
              }}
            />
            続けて追加する
          </label>
          <button className="btn" onClick={() => onClose()}>{added.length > 0 ? '閉じる' : 'キャンセル'}</button>
          <button className="btn primary" onClick={() => void handleSubmit()} disabled={!canSubmit}>追加</button>
        </>
      }
    >
      <div className="settings-note">
        {afterLabel ? `「${afterLabel}」の後ろに挟みます。` : '最後の工程の後ろに足します。'}
        後ろの工程が重なるなら、重ならないようずらします。
      </div>
      {added.length > 0 && (
        <div className="settings-note step-insert-added">追加した工程: {added.join(' → ')}</div>
      )}
      <label className="settings-field">
        <span>工程名</span>
        <input
          className="settings-input"
          ref={textRef}
          value={text}
          onChange={(event) => setText(event.target.value)}
          autoFocus
        />
      </label>
      <label className="settings-field">
        <span>担当</span>
        <select className="settings-input" value={ownerId} onChange={(event) => setOwnerId(Number(event.target.value))}>
          {owners.map((owner) => (
            <option key={owner.id} value={owner.id}>{owner.label}</option>
          ))}
        </select>
      </label>
      <label className="settings-field">
        <span>稼働日数</span>
        <input className="settings-input" value={durationInput} onChange={(event) => setDurationInput(event.target.value)} />
      </label>
      <div className="settings-note">
        前の工程との間（空けるとき）: 前の工程の終わりから、間隔の稼働日数だけ空けて始めます。間の名前は、工程と工程の間に出します。
      </div>
      <div className="step-insert-gap">
        <label className="settings-field">
          <span>間の名前</span>
          <input
            className="settings-input"
            value={gapLabel}
            placeholder="例: サイン取り"
            onChange={(event) => setGapLabel(event.target.value)}
          />
        </label>
        <label className="settings-field">
          <span>間隔（稼働日数）</span>
          <input className="settings-input" value={gapInput} onChange={(event) => setGapInput(event.target.value)} />
        </label>
      </div>
    </ModalFrame>
  );
}

// --- 工程の順番 ---

/** 並びの from 番目を to 番目へ動かした新しい並び */
function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  const [moved] = next.splice(from, 1);
  next.splice(to, 0, moved);
  return next;
}

/** 工程の期間（"12/28〜1/5"。終了日は最終日の翌日なので、その前日まで） */
function stepSpanLabel(step: Task): string {
  const start = parseTaskDate(step.start_date);
  const end = parseTaskDate(step.end_date);
  if (!start || !end) return '';
  const last = end > start ? addDays(end, -1) : start;
  const label = (date: Date) => `${date.getMonth() + 1}/${date.getDate()}`;
  return `${label(start)}〜${label(last)}`;
}

interface StepOrderModalProps {
  /** 工程行の名前（"[id] 名前"） */
  rowLabel: string;
  /** 工程（今の順番） */
  steps: readonly Task[];
  onClose: () => void;
  /** 新しい順番（全工程の ID）で保存する。成功したら true（モーダルを閉じる） */
  onSubmit: (stepIds: number[]) => Promise<boolean>;
}

/** 少し（4px）動かすまではドラッグにしない（↑↓ のボタンのクリックと区別する） */
const STEP_DRAG_THRESHOLD_PX = 4;

export function StepOrderModal({ rowLabel, steps, onClose, onSubmit }: StepOrderModalProps) {
  const [order, setOrder] = useState(() => steps.map((step) => step.id));
  // ドラッグ中の工程と、落とす位置（何番目の工程の前か。order.length なら末尾）
  const [dragId, setDragId] = useState<number | null>(null);
  const [dropGap, setDropGap] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const listRef = useRef<HTMLOListElement>(null);
  const stopDragRef = useRef<(() => void) | null>(null);
  const byId = useMemo(() => new Map(steps.map((step) => [step.id, step])), [steps]);
  const changed = order.some((id, index) => id !== steps[index]?.id);

  useEffect(() => () => stopDragRef.current?.(), []);

  const move = (from: number, to: number) => {
    if (from < 0 || to < 0 || to >= order.length || from === to) return;
    setOrder((prev) => moveItem(prev, from, to));
  };

  /** 縦の位置から、落とす位置（何番目の工程の前か）。工程の上半分ならその前、下半分なら後ろ */
  const gapAt = (clientY: number): number => {
    const items = [...(listRef.current?.querySelectorAll<HTMLElement>('.cg-step-order-item') ?? [])];
    const index = items.findIndex((item) => {
      const rect = item.getBoundingClientRect();
      return clientY < rect.top + rect.height / 2;
    });
    return index < 0 ? items.length : index;
  };

  /**
   * 工程をつかんでドラッグする（ポインターで。マウス・ペンは行のどこでも、タッチはつまみ ⠿ から）。
   * 離した位置へ動かす。ボタンの上からは始めない
   */
  const handlePointerDown = (event: React.PointerEvent, id: number) => {
    if (event.button !== 0 || (event.target as HTMLElement).closest('button')) return;
    if (event.pointerType === 'touch' && !(event.target as HTMLElement).closest('.cg-step-order-handle')) return;
    stopDragRef.current?.();
    const originY = event.clientY;
    let dragging = false;
    let gap: number | null = null;
    const handleMove = (moveEvent: PointerEvent) => {
      if (!dragging) {
        if (Math.abs(moveEvent.clientY - originY) < STEP_DRAG_THRESHOLD_PX) return;
        dragging = true;
        setDragId(id);
      }
      moveEvent.preventDefault();
      gap = gapAt(moveEvent.clientY);
      setDropGap(gap);
    };
    const stop = () => {
      window.removeEventListener('pointermove', handleMove);
      window.removeEventListener('pointerup', handleUp);
      window.removeEventListener('pointercancel', stop);
      stopDragRef.current = null;
      setDragId(null);
      setDropGap(null);
    };
    const handleUp = () => {
      const target = gap;
      stop();
      if (!dragging || target === null) return;
      setOrder((prev) => {
        const from = prev.indexOf(id);
        const to = target > from ? target - 1 : target;
        return from < 0 || to === from ? prev : moveItem(prev, from, to);
      });
    };
    window.addEventListener('pointermove', handleMove);
    window.addEventListener('pointerup', handleUp);
    window.addEventListener('pointercancel', stop);
    stopDragRef.current = stop;
  };

  const handleSave = async () => {
    if (!changed) {
      onClose();
      return;
    }
    setSaving(true);
    const saved = await onSubmit(order);
    setSaving(false);
    if (saved) onClose();
  };

  return (
    <ModalFrame
      title="工程の順番"
      onClose={onClose}
      footer={
        <>
          <button className="btn" onClick={() => onClose()}>キャンセル</button>
          <button className="btn primary" onClick={() => void handleSave()} disabled={saving || !changed}>保存</button>
        </>
      }
    >
      <div className="settings-note">
        {rowLabel && <>「{rowLabel}」の</>}工程を、ドラッグか ↑↓ で並べ替えてください。{
          '保存すると、順番を変えた所から後ろの工程を新しい順に並べ直します（稼働日数と、前の工程との間隔・間の名前は工程に付いて動きます）。リンクも新しい順につなぎ直します。'
        }
      </div>
      <ol className="cg-step-order-list" ref={listRef}>
        {order.map((id, index) => {
          const step = byId.get(id);
          if (!step) return null;
          // 落とす位置の線（元の位置と同じなら出さない）
          const fromIndex = dragId === null ? -1 : order.indexOf(dragId);
          const noMove = dropGap === fromIndex || dropGap === fromIndex + 1;
          const dropClass = dragId === null || dropGap === null || noMove
            ? ''
            : dropGap === index
              ? ' drop-before'
              : dropGap === order.length && index === order.length - 1
                ? ' drop-after'
                : '';
          return (
            <li
              key={id}
              className={`cg-step-order-item${dragId === id ? ' dragging' : ''}${dropClass}`}
              onPointerDown={(event) => handlePointerDown(event, id)}
            >
              <span className="cg-step-order-handle" aria-hidden="true">⠿</span>
              <span className="cg-step-order-no">{index + 1}</span>
              <span className={`cg-step-order-name${isTaskDone(step) ? ' done' : ''}`}>
                {step.text}
                {isTaskDone(step) && ' ✓'}
              </span>
              <span className="cg-step-order-meta">
                {getOwnerLabel(step.owner_id)}・{stepSpanLabel(step)}
              </span>
              <button
                type="button"
                className="btn"
                aria-label={`「${step.text}」を上へ`}
                disabled={index === 0}
                onClick={() => move(index, index - 1)}
              >
                ↑
              </button>
              <button
                type="button"
                className="btn"
                aria-label={`「${step.text}」を下へ`}
                disabled={index === order.length - 1}
                onClick={() => move(index, index + 1)}
              >
                ↓
              </button>
            </li>
          );
        })}
      </ol>
    </ModalFrame>
  );
}

// --- ショートカットの一覧（H キー） ---

/** チャート上のキー操作（docs/SPECIFICATION.md の 3.6 と同じ内容。変えるときは両方を合わせる） */
const SHORTCUT_GROUPS: { title: string; items: [string, string][] }[] = [
  {
    title: '選択と移動',
    items: [
      ['↑ / ↓', '選択を1行動かす'],
      ['Shift + ↑ / ↓', '複数選択を広げる / 縮める'],
      ['Ctrl(Cmd) + ↑ / ↓', '選択を変えずに、フォーカスの行（点線の枠）だけを動かす'],
      ['Ctrl(Cmd) + Enter', 'フォーカスの行を選択に足す・外す'],
      ['Shift / Cmd(Ctrl) + クリック', '複数選択'],
    ],
  },
  {
    title: '編集',
    items: [
      ['Enter', '選択中の行の編集画面を開く（工程を選んでいれば、その工程）'],
      ['A', 'タスクを追加して編集画面を開く（工程を選んでいれば、その後ろに工程を追加）'],
      ['S', 'マウスが指している行・日付で、スケジュール（📌）を追加'],
      ['O', 'フォーカスの行のタスクの Obsidian ノートを作成'],
      ['Delete / Backspace', '選択中のタスクを確認のうえ削除（工程を選んでいれば、その工程）'],
      ['工程のバーをクリック', '工程を選ぶ（A・Enter・Delete がその工程に効く）'],
      ['Alt + ↑ / ↓', '選択中の行を、同じ親の中で1つ上 / 下へ動かす（ドラッグの代わり）'],
      ['Alt + → / ←', '選択中の行を、すぐ上のプロジェクトの子にする（字下げ）/ 親の外へ出す（字上げ）'],
      ['Ctrl(Cmd) + C / V', '選択中のタスクを覚える / 選択中の行の後ろへ複製'],
      ['Ctrl(Cmd) + Z', '元に戻す（10手まで）'],
      ['Ctrl(Cmd) + Shift + Z / Ctrl(Cmd) + Y', 'やり直し'],
    ],
  },
  {
    title: '表示',
    items: [
      ['Ctrl + B', 'タスクリストを出す / 隠す'],
      ['F', '右側に検索パネルを開く（結果をドラッグしてコピー / リレーションで置く。Esc で閉じる）'],
      ['H / ?', 'このショートカットの一覧'],
    ],
  },
  {
    title: '編集画面の中',
    items: [
      ['Enter', '保存（日本語入力の確定は除く）'],
      ['Shift + Enter', '改行'],
      ['Esc', '閉じる'],
    ],
  },
];

export function ShortcutHelpModal({ onClose }: { onClose: () => void }) {
  // Esc で閉じられるよう、閉じるボタンにフォーカスを置く（一覧は上から見せたいので、スクロールはしない）
  const closeRef = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    closeRef.current?.focus({ preventScroll: true });
  }, []);
  return (
    <ModalFrame
      title="ショートカット"
      onClose={onClose}
      footer={<button ref={closeRef} className="btn" onClick={() => onClose()}>閉じる</button>}
    >
      {SHORTCUT_GROUPS.map((group) => (
        <div key={group.title} className="shortcut-group">
          <div className="shortcut-group-title">{group.title}</div>
          <table className="shortcut-table">
            <tbody>
              {group.items.map(([keys, description]) => (
                <tr key={keys}>
                  <td className="shortcut-keys"><kbd>{keys}</kbd></td>
                  <td>{description}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ))}
    </ModalFrame>
  );
}
