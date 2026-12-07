/**
 * テンプレートから工程行を作るモーダル。
 * テンプレート・行の名前・開始日を選んで作る。最初の工程は開始日（休日なら次の稼働日）から始まり、
 * 以降の工程はテンプレートの稼働日数と間隔で並ぶ（計算はバックエンド）。
 * 開くたびに入力欄を初期状態から始めるため、閉じている間はマウントしない。
 */
import { useEffect, useState } from 'react';
import * as api from '../../services/api';
import type { TaskTemplate } from '../../types/gantt';
import { formatDateToYMD } from '../../utils/dateUtils';
import { describeTemplateSteps } from '../../utils/templateText';
import '../Header/Header.css';
import { isPlainEnter } from '../../utils/ime';
import { useModal } from '../../hooks/useModal';

export interface TemplateInstantiateInput {
  templateId: number;
  text: string;
  startDate: string; // YYYY-MM-DD
}

interface TemplateInstantiateModalProps {
  isOpen: boolean;
  initialDate: Date;
  /** 親タスクの名前（最上位に作るときは null） */
  parentLabel: string | null;
  onClose: () => void;
  /** 作成に成功したら true を返す（モーダルを閉じる） */
  onSubmit: (input: TemplateInstantiateInput) => Promise<boolean>;
}

export function TemplateInstantiateModal(props: TemplateInstantiateModalProps) {
  return props.isOpen ? <TemplateInstantiateModalContent {...props} /> : null;
}

function TemplateInstantiateModalContent({
  initialDate,
  parentLabel,
  onClose,
  onSubmit,
}: TemplateInstantiateModalProps) {
  const modal = useModal(onClose, { label: 'テンプレートから工程行を追加' });
  const [templates, setTemplates] = useState<TaskTemplate[] | null>(null);
  const [templateId, setTemplateId] = useState<number | null>(null);
  const [text, setText] = useState('');
  const [startDate, setStartDate] = useState(() => formatDateToYMD(initialDate));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  useEffect(() => {
    let cancelled = false;
    void api.getTemplates().then((result) => {
      if (cancelled) return;
      if (result.success && result.data) {
        setTemplates(result.data);
        if (result.data.length > 0) {
          setTemplateId(result.data[0].id);
          setText(result.data[0].name);
        }
      } else {
        setError(result.error || 'テンプレートの取得に失敗しました');
      }
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const selected = templates?.find((template) => template.id === templateId) ?? null;

  const handleSelect = (id: number) => {
    const previous = selected;
    const next = templates?.find((template) => template.id === id);
    setTemplateId(id);
    // 名前を変えていなければ、テンプレート名に合わせる
    if (next && (!text.trim() || text === previous?.name)) setText(next.name);
  };

  const handleSubmit = async () => {
    if (!selected || !text.trim() || !startDate) return;
    setSaving(true);
    setError(null);
    const created = await onSubmit({ templateId: selected.id, text: text.trim(), startDate });
    setSaving(false);
    if (created) onClose();
  };

  const canSubmit = !!selected && !!text.trim() && !!startDate && !saving;

  return (
    <div className="settings-modal-overlay" {...modal.overlayProps}>
      <div className="settings-modal" {...modal.dialogProps}>
        <div className="settings-modal-header">
          <h2>テンプレートから工程行を追加</h2>
          <button className="close-btn" aria-label="閉じる" onClick={() => onClose()}>✕</button>
        </div>
        <div className="settings-modal-body">
          {parentLabel && <div className="settings-note">「{parentLabel}」の下に作ります。</div>}
          {templates === null && !error && <div>読み込み中...</div>}
          {templates?.length === 0 && (
            <div className="settings-note">
              テンプレートがありません。工程行を右クリック →「テンプレートとして保存」で作れます。
            </div>
          )}
          {templates && templates.length > 0 && (
            <>
              <div className="settings-field">
                <label htmlFor="template-select">テンプレート</label>
                <select
                  id="template-select"
                  value={templateId ?? ''}
                  onChange={(e) => handleSelect(Number(e.target.value))}
                >
                  {templates.map((template) => (
                    <option key={template.id} value={template.id}>{template.name}</option>
                  ))}
                </select>
                {selected && <div className="template-steps">{describeTemplateSteps(selected.steps)}</div>}
              </div>
              <div className="settings-field">
                <label htmlFor="template-row-text">行の名前</label>
                <input
                  id="template-row-text"
                  type="text"
                  value={text}
                  onChange={(e) => setText(e.target.value)}
                  onKeyDown={(e) => {
                    if (isPlainEnter(e) && canSubmit) void handleSubmit();
                  }}
                />
              </div>
              <div className="settings-field">
                <label htmlFor="template-start-date">開始日（休日なら次の稼働日から）</label>
                <input
                  id="template-start-date"
                  type="date"
                  value={startDate}
                  onChange={(e) => setStartDate(e.target.value)}
                />
              </div>
            </>
          )}
          {error && <div className="settings-error">{error}</div>}
        </div>
        <div className="settings-modal-footer">
          <button className="btn" onClick={() => onClose()}>キャンセル</button>
          <button className="btn primary" onClick={() => void handleSubmit()} disabled={!canSubmit}>
            作成
          </button>
        </div>
      </div>
    </div>
  );
}
