/**
 * 工程行のテンプレートの管理モーダル。
 * テンプレートの一覧（工程の並び）を見て、名前の変更・削除ができる。
 * テンプレートは、工程行を右クリック →「テンプレートとして保存」で作る。
 */
import { useCallback, useEffect, useState } from 'react';
import { useSyncedState } from '../../hooks/useSyncedState';
import * as api from '../../services/api';
import type { TaskTemplate } from '../../types/gantt';
import { describeTemplateSteps } from '../../utils/templateText';
import './Header.css';
import { showConfirm } from '../../utils/dialogs';
import { isPlainEnter } from '../../utils/ime';
import { useModal } from '../../hooks/useModal';

interface TemplateManagerModalProps {
  onClose: () => void;
}

export function TemplateManagerModal({ onClose }: TemplateManagerModalProps) {
  const modal = useModal(onClose, { label: 'テンプレートの管理' });
  const [templates, setTemplates] = useState<TaskTemplate[] | null>(null);
  const [error, setError] = useState<string | null>(null);

  const applyResult = useCallback((result: Awaited<ReturnType<typeof api.getTemplates>>) => {
    if (result.success && result.data) {
      setTemplates(result.data);
      setError(null);
    } else {
      setError(result.error || 'テンプレートの取得に失敗しました');
    }
  }, []);

  const reload = useCallback(async () => {
    applyResult(await api.getTemplates());
  }, [applyResult]);

  useEffect(() => {
    let cancelled = false;
    void api.getTemplates().then((result) => {
      if (!cancelled) applyResult(result);
    });
    return () => {
      cancelled = true;
    };
  }, [applyResult]);

  const handleRename = async (template: TaskTemplate, name: string): Promise<boolean> => {
    const result = await api.updateTemplate(template.id, { name });
    if (!result.success) {
      setError(result.error || 'テンプレート名の変更に失敗しました');
      return false;
    }
    await reload();
    return true;
  };

  const handleDelete = async (template: TaskTemplate) => {
    if (!(await showConfirm(`テンプレート「${template.name}」を削除しますか？`, { okLabel: '削除', danger: true }))) return;
    const result = await api.deleteTemplate(template.id);
    if (!result.success) {
      setError(result.error || 'テンプレートの削除に失敗しました');
      return;
    }
    await reload();
  };

  return (
    <div className="settings-modal-overlay" {...modal.overlayProps}>
      <div className="settings-modal" {...modal.dialogProps}>
        <div className="settings-modal-header">
          <h2>テンプレートの管理</h2>
          <button className="close-btn" aria-label="閉じる" onClick={() => onClose()}>✕</button>
        </div>
        <div className="settings-modal-body">
          <div className="settings-note">
            テンプレートは、工程行を右クリック →「テンプレートとして保存」で作れます。
            日数と間隔は稼働日（土日と休日を除いた日）です。
          </div>
          {templates === null && !error && <div>読み込み中...</div>}
          {templates?.length === 0 && <div>テンプレートはまだありません。</div>}
          <ul className="template-list">
            {templates?.map((template) => (
              <TemplateRow
                key={template.id}
                template={template}
                onRename={(name) => handleRename(template, name)}
                onDelete={() => void handleDelete(template)}
              />
            ))}
          </ul>
          {error && <div className="settings-error">{error}</div>}
        </div>
        <div className="settings-modal-footer">
          <button className="btn" onClick={() => onClose()}>閉じる</button>
        </div>
      </div>
    </div>
  );
}

interface TemplateRowProps {
  template: TaskTemplate;
  onRename: (name: string) => Promise<boolean>;
  onDelete: () => void;
}

function TemplateRow({ template, onRename, onDelete }: TemplateRowProps) {
  const [name, setName] = useSyncedState(template.name);

  const saveName = async () => {
    const trimmed = name.trim();
    if (trimmed === template.name) return;
    if (!trimmed || !(await onRename(trimmed))) setName(template.name);
  };

  return (
    <li className="template-row">
      <div className="template-row-header">
        <input
          type="text"
          aria-label={`${template.name} の名前`}
          value={name}
          onChange={(e) => setName(e.target.value)}
          onBlur={() => void saveName()}
          onKeyDown={(e) => {
            if (isPlainEnter(e)) (e.target as HTMLInputElement).blur();
          }}
        />
        <button className="btn danger" onClick={onDelete}>削除</button>
      </div>
      <div className="template-steps">{describeTemplateSteps(template.steps)}</div>
    </li>
  );
}
