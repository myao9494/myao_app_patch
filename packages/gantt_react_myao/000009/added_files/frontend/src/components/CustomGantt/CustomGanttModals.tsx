/**
 * 自作ガントチャートのモーダル。
 * - TaskEditModal: タスクの項目（階層パス・タスク名・hyperlink・ToDo・memo・task_schedule・edit_date）と、
 *   開いた場所の番号・メモの編集。hyperlink の横の「開く」でリンク先を開く
 * - ParentPickerModal: 「別の親にも追加」の親を選ぶ
 * - StepInsertModal: 工程の追加（工程名・担当・稼働日数）
 * どれも開くたびに入力欄を初期状態から始めるため、閉じている間は呼び出し側でマウントしない。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import type { Occurrence, Owner, Task } from '../../types/gantt';
import { normalizeNumberInput } from '../../utils/numberInput';
import { formatHyperlink } from '../../utils/hyperlinks';
import '../Header/Header.css';
import { isPlainEnter } from '../../utils/ime';

interface ModalFrameProps {
  title: string;
  onClose: () => void;
  /** Enter（Shift なし・日本語入力の確定でない）で呼ぶ。標準の編集画面と同じ */
  onEnter?: () => void;
  footer: React.ReactNode;
  children: React.ReactNode;
}

function ModalFrame({ title, onClose, onEnter, footer, children }: ModalFrameProps) {
  const handleKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === 'Escape') {
      event.preventDefault();
      onClose();
    } else if (isPlainEnter(event) && !event.shiftKey && onEnter) {
      event.preventDefault();
      onEnter();
    }
  };
  return (
    <div className="settings-modal-overlay" onClick={() => onClose()}>
      <div
        className="settings-modal"
        role="dialog"
        aria-label={title}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="settings-modal-header">
          <h3>{title}</h3>
          <button className="close-btn" onClick={() => onClose()}>✕</button>
        </div>
        <div className="settings-modal-body">{children}</div>
        <div className="settings-modal-footer">{footer}</div>
      </div>
    </div>
  );
}

// --- タスクの編集 ---

export interface TaskEditValues {
  task: Pick<Task, 'text' | 'hyperlink' | 'ToDo' | 'memo' | 'task_schedule' | 'edit_date'>;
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
  const [text, setText] = useState(task.text);
  const [hyperlink, setHyperlink] = useState(task.hyperlink ?? '');
  const [todo, setTodo] = useState(task.ToDo ?? '');
  const [memo, setMemo] = useState(task.memo ?? '');
  const [schedule, setSchedule] = useState(task.task_schedule ?? '');
  const [editDate, setEditDate] = useState(task.edit_date ?? '');
  const [note, setNote] = useState(occurrence?.note ?? '');
  const [saving, setSaving] = useState(false);

  const handleSave = async () => {
    setSaving(true);
    const saved = await onSave({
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
      onClose={onClose}
      onEnter={() => void handleSave()}
      footer={
        <>
          <button className="btn" onClick={() => onClose()}>キャンセル</button>
          <button className="btn primary" onClick={() => void handleSave()} disabled={saving}>保存</button>
        </>
      }
    >
      {hierarchy && <div className="hierarchy-path cg-hierarchy">{hierarchy}</div>}
      <label className="settings-field">
        <span>タスク名</span>
        <input className="settings-input" value={text} onChange={(event) => setText(event.target.value)} autoFocus />
      </label>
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
      <label className="settings-field">
        <span>ToDo</span>
        <textarea className="settings-input" rows={3} value={todo} onChange={(event) => setTodo(event.target.value)} />
      </label>
      <label className="settings-field">
        <span>memo</span>
        <textarea className="settings-input" rows={3} value={memo} onChange={(event) => setMemo(event.target.value)} />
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
      <label className="settings-field">
        <span>edit_date</span>
        <input className="settings-input" value={editDate} onChange={(event) => setEditDate(event.target.value)} />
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

/** 「続けて追加する」の状態（タブを閉じるまで覚えておく） */
let continueStepInsert = false;

export function StepInsertModal({ afterLabel, owners, onClose, onSubmit }: StepInsertModalProps) {
  const [text, setText] = useState('');
  const [ownerId, setOwnerId] = useState(owners[0]?.id ?? 0);
  const [durationInput, setDurationInput] = useState('1');
  // 前の工程との間（例: サイン取りの期間として7日空ける）
  const [gapInput, setGapInput] = useState('0');
  const [gapLabel, setGapLabel] = useState('');
  const [saving, setSaving] = useState(false);
  const [continueMode, setContinueMode] = useState(continueStepInsert);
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
                continueStepInsert = event.target.checked;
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
