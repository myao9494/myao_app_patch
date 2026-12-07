/**
 * オーナー（担当）の設定モーダル。
 * オーナーの追加・名前の変更・色の変更・並べ替え・削除ができる。
 * 名前は入力欄から離れたとき（または Enter）に保存する。
 * 「自分」と、タスクやテンプレートで使われているオーナーは、バックエンドが削除を断る（理由を表示する）。
 */
import { useState } from 'react';
import { COLOR_OPTIONS } from '../../constants/gantt';
import { useSyncedState } from '../../hooks/useSyncedState';
import type { OwnerSettings } from '../../hooks/useAppSettings';
import type { Owner } from '../../types/gantt';
import { DEFAULT_OWNER_ID } from '../../utils/ownerStore';
import './Header.css';
import { showConfirm } from '../../utils/dialogs';
import { isPlainEnter } from '../../utils/ime';
import { useModal } from '../../hooks/useModal';

interface OwnerSettingsModalProps {
  ownerSettings: OwnerSettings;
  onClose: () => void;
}

export function OwnerSettingsModal({ ownerSettings, onClose }: OwnerSettingsModalProps) {
  const modal = useModal(onClose, { label: 'オーナーの設定' });
  const { owners, addOwner, reorderOwners } = ownerSettings;
  const [newLabel, setNewLabel] = useState('');

  const handleAdd = async () => {
    if (!newLabel.trim()) return;
    if (await addOwner(newLabel.trim())) setNewLabel('');
  };

  const move = (index: number, offset: number) => {
    const ids = owners.map((owner) => owner.id);
    const target = index + offset;
    if (target < 0 || target >= ids.length) return;
    [ids[index], ids[target]] = [ids[target], ids[index]];
    void reorderOwners(ids);
  };

  return (
    <div className="settings-modal-overlay" {...modal.overlayProps}>
      <div className="settings-modal" {...modal.dialogProps}>
        <div className="settings-modal-header">
          <h2>オーナーの設定</h2>
          <button className="close-btn" aria-label="閉じる" onClick={() => onClose()}>✕</button>
        </div>
        <div className="settings-modal-body">
          <div className="settings-note">
            色は、工程行の工程のバーの既定の色です（バーに色を付けた工程は、その色が優先されます）。
          </div>
          <ul className="owner-list">
            {owners.map((owner, index) => (
              <OwnerRow
                key={owner.id}
                owner={owner}
                isFirst={index === 0}
                isLast={index === owners.length - 1}
                ownerSettings={ownerSettings}
                onMoveUp={() => move(index, -1)}
                onMoveDown={() => move(index, 1)}
              />
            ))}
          </ul>
          <div className="settings-field">
            <label htmlFor="owner-new-label">オーナーを追加</label>
            <div className="holiday-inline-row">
              <input
                id="owner-new-label"
                type="text"
                value={newLabel}
                placeholder="例: 設計課"
                onChange={(e) => setNewLabel(e.target.value)}
                onKeyDown={(e) => {
                  if (isPlainEnter(e)) void handleAdd();
                }}
              />
              <button className="btn primary" onClick={() => void handleAdd()} disabled={!newLabel.trim()}>
                追加
              </button>
            </div>
          </div>
        </div>
        <div className="settings-modal-footer">
          <button className="btn" onClick={() => onClose()}>閉じる</button>
        </div>
      </div>
    </div>
  );
}

interface OwnerRowProps {
  owner: Owner;
  isFirst: boolean;
  isLast: boolean;
  ownerSettings: OwnerSettings;
  onMoveUp: () => void;
  onMoveDown: () => void;
}

function OwnerRow({ owner, isFirst, isLast, ownerSettings, onMoveUp, onMoveDown }: OwnerRowProps) {
  const [label, setLabel] = useSyncedState(owner.label);

  const saveLabel = async () => {
    const trimmed = label.trim();
    if (trimmed === owner.label) return;
    if (!trimmed || !(await ownerSettings.updateOwner(owner.id, { label: trimmed }))) {
      setLabel(owner.label); // 保存できなかった名前は元に戻す
    }
  };

  const handleDelete = () => {
    void showConfirm(`オーナー「${owner.label}」を削除しますか？`, { okLabel: '削除', danger: true }).then((ok) => {
      if (ok) void ownerSettings.deleteOwner(owner.id);
    });
  };

  return (
    <li className="owner-row">
      <span className="owner-color-swatch" style={{ background: owner.color || 'transparent' }} />
      <input
        type="text"
        aria-label={`${owner.label} の名前`}
        value={label}
        onChange={(e) => setLabel(e.target.value)}
        onBlur={() => void saveLabel()}
        onKeyDown={(e) => {
          if (isPlainEnter(e)) (e.target as HTMLInputElement).blur();
        }}
      />
      <select
        aria-label={`${owner.label} の色`}
        value={owner.color ?? ''}
        onChange={(e) => void ownerSettings.updateOwner(owner.id, { color: e.target.value || null })}
      >
        {COLOR_OPTIONS.map((color) => (
          <option key={color.key} value={color.key}>{color.label}</option>
        ))}
      </select>
      <button className="btn" onClick={onMoveUp} disabled={isFirst} title="上へ">↑</button>
      <button className="btn" onClick={onMoveDown} disabled={isLast} title="下へ">↓</button>
      <button
        className="btn danger"
        onClick={handleDelete}
        disabled={owner.id === DEFAULT_OWNER_ID}
        title={owner.id === DEFAULT_OWNER_ID ? '新しいタスクの既定のオーナーなので削除できません' : '削除'}
      >
        削除
      </button>
    </li>
  );
}
