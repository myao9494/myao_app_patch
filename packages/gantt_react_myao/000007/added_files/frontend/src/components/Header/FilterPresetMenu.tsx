/**
 * 保存した絞り込み（ツールバーの「★」）。よく使う絞り込みの組み合わせに名前を付けて保存し、ボタン1つで呼び出す。
 * - 保存先はブラウザー（localStorage の gantt_filterPresets）。初めて使うときは、おすすめの4つを入れておく
 * - 今の絞り込みと同じものには ✓ を付ける
 * - 同じ名前で保存すると、確認してから上書きする
 */
import { useEffect, useRef, useState } from 'react';
import { DEFAULT_TASK_FILTER } from '../../constants/gantt';
import { defaultFilterPresets, sameFilter, type FilterPreset } from '../../utils/filterPresets';
import { useLocalStorage } from '../../hooks/useLocalStorage';
import type { TaskFilter } from '../../types/gantt';
import { showConfirm, showPrompt } from '../../utils/dialogs';
import { handleButtonArrowKeys } from './toolbarNavigation';
import './Header.css';

interface FilterPresetMenuProps {
  filter: TaskFilter;
  onApply: (filter: TaskFilter) => void;
}

const STORAGE_KEY = 'gantt_filterPresets';

export function FilterPresetMenu({ filter, onApply }: FilterPresetMenuProps) {
  const [presets, setPresets] = useLocalStorage<FilterPreset[] | null>(STORAGE_KEY, null);
  const list = Array.isArray(presets) ? presets : defaultFilterPresets();
  const [open, setOpen] = useState(false);
  const rootRef = useRef<HTMLDivElement>(null);

  // 外のクリックと Esc で閉じる
  useEffect(() => {
    if (!open) return;
    const handlePointer = (event: PointerEvent) => {
      if (!rootRef.current?.contains(event.target as Node)) setOpen(false);
    };
    const handleKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') setOpen(false);
    };
    window.addEventListener('pointerdown', handlePointer, true);
    window.addEventListener('keydown', handleKey, true);
    return () => {
      window.removeEventListener('pointerdown', handlePointer, true);
      window.removeEventListener('keydown', handleKey, true);
    };
  }, [open]);

  const apply = (preset: FilterPreset) => {
    onApply({ ...DEFAULT_TASK_FILTER, ...preset.filter });
    setOpen(false);
  };

  const saveCurrent = async () => {
    setOpen(false);
    const name = (await showPrompt('今の絞り込みに付ける名前', ''))?.trim();
    if (!name) return;
    const exists = list.some((preset) => preset.name === name);
    if (exists && !(await showConfirm(`「${name}」を今の絞り込みで上書きしますか？`, { okLabel: '上書き' }))) return;
    const saved = { name, filter: { ...filter } };
    setPresets(exists ? list.map((preset) => (preset.name === name ? saved : preset)) : [...list, saved]);
  };

  const remove = async (preset: FilterPreset) => {
    if (!(await showConfirm(`保存した絞り込み「${preset.name}」を消しますか？`, { okLabel: '消す', danger: true }))) return;
    setPresets(list.filter((candidate) => candidate !== preset));
  };

  const current = list.find((preset) => sameFilter(preset.filter, filter));

  return (
    <div className="filter-preset" ref={rootRef}>
      <button
        className={`btn${current ? ' active' : ''}`}
        onClick={() => setOpen((prev) => !prev)}
        onKeyDown={handleButtonArrowKeys}
        title="保存した絞り込み（よく使う組み合わせを呼び出す・保存する）"
        aria-haspopup="menu"
        aria-expanded={open}
      >
        ★ {current ? current.name : '絞り込み'}
      </button>
      {open && (
        <div className="filter-preset-menu" role="menu" aria-label="保存した絞り込み">
          {list.length === 0 && <div className="filter-preset-empty">保存した絞り込みはありません</div>}
          {list.map((preset) => (
            <div key={preset.name} className="filter-preset-item">
              <button role="menuitem" className="filter-preset-apply" onClick={() => apply(preset)}>
                <span className="filter-preset-check">{preset === current ? '✓' : ''}</span>
                {preset.name}
              </button>
              <button
                className="filter-preset-remove"
                aria-label={`${preset.name} を消す`}
                title="消す"
                onClick={() => void remove(preset)}
              >
                ✕
              </button>
            </div>
          ))}
          <button role="menuitem" className="filter-preset-save" onClick={() => void saveCurrent()}>
            ＋ 今の絞り込みを保存…
          </button>
        </div>
      )}
    </div>
  );
}
