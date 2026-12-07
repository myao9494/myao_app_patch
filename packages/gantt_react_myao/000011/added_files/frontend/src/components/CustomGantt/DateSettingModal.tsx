import { useState, useEffect, useRef } from 'react';
import '../../styles/gantt.css';
import { addDays } from '../../utils/dateUtils';
import { formatDayWithWeekday } from '../../utils/dayInput';
import { isPlainEnter } from '../../utils/ime';
import { normalizeNumberInput } from '../../utils/numberInput';
import { useModal } from '../../hooks/useModal';
import { ShiftDaysField, StartDateField } from './StartDateField';
import { useStartShift } from './useStartShift';

interface DateSettingModalProps {
    isOpen: boolean;
    onClose: () => void;
    onSave: (startDate: Date, duration: number) => void;
    initialDate: Date;
    initialDuration: number;
}

/**
 * タスクの開始日と期間（日数）を設定するモーダル。
 * 開始日は、「ずらす日数」の欄に日数（"365" → 今の開始日の 365 日後）を入れても動かせる（StartDateField.tsx・useStartShift.ts）。
 */
export function DateSettingModal(props: DateSettingModalProps) {
    // 開くたびに入力内容を初期値へ戻すため、開いている間だけ中身をマウントする
    return props.isOpen ? <DateSettingModalContent {...props} /> : null;
}

function DateSettingModalContent({
    onClose,
    onSave,
    initialDate,
    initialDuration,
}: DateSettingModalProps) {
    // 開始日 → ずらす日数 → 期間 の Tab の順序は下で独自に決めているので、フォーカスの循環はフックに任せない
    const modal = useModal(onClose, { label: '期間設定', trapFocus: false });
    const { startText, setStartText, shiftText, setShiftText, startDate, shiftDays } = useStartShift(initialDate);
    const [duration, setDuration] = useState<number | string>(initialDuration);
    const parsedDuration = Number(normalizeNumberInput(String(duration).trim()));
    const dateInputRef = useRef<HTMLInputElement>(null);
    const shiftInputRef = useRef<HTMLInputElement>(null);
    const durationInputRef = useRef<HTMLInputElement>(null);

    // モーダルが開いたときに、ずらす日数へフォーカスする（そのまま日数を打てる。日付は Shift+Tab で開始日へ）
    useEffect(() => {
        const timerId = window.setTimeout(() => shiftInputRef.current?.focus(), 100);
        return () => window.clearTimeout(timerId);
    }, []);

    const focusDuration = () => {
        durationInputRef.current?.focus();
        durationInputRef.current?.select();
    };

    // Tab の順序を 開始日 → ずらす日数 → 期間 → 開始日… と循環させる（ボタンは Tab 対象外）
    const handleDurationKeyDown = (e: React.KeyboardEvent) => {
        if (e.key === 'Tab' && !e.shiftKey) {
            e.preventDefault();
            dateInputRef.current?.focus();
            return;
        }
        handleKeyDown(e);
    };

    const handleSave = () => {
        if (!startDate || shiftDays === null || !Number.isInteger(parsedDuration) || parsedDuration < 1) return;
        onSave(startDate, parsedDuration);
    };

    const handleKeyDown = (e: React.KeyboardEvent) => {
        if (isPlainEnter(e)) {
            e.preventDefault();
            handleSave();
        }
    };

    return (
        <div className="gantt-modal-overlay" {...modal.overlayProps}>
            <div className="gantt-modal-content" {...modal.dialogProps}>
                {/* 開始日から Shift+Tab で戻ったときに期間へ循環させるための番兵 */}
                <span tabIndex={0} onFocus={focusDuration} aria-hidden="true" />
                <h3>期間設定</h3>
                <div className="gantt-modal-field">
                    <label htmlFor="gantt-period-start">開始日:</label>
                    <StartDateField
                        id="gantt-period-start"
                        inputRef={dateInputRef}
                        value={startText}
                        onChange={setStartText}
                        base={initialDate}
                        onKeyDown={handleKeyDown}
                    />
                </div>
                <div className="gantt-modal-field">
                    <label htmlFor="gantt-period-shift">ずらす日数（365 → 365日後）:</label>
                    <ShiftDaysField
                        id="gantt-period-shift"
                        inputRef={shiftInputRef}
                        value={shiftText}
                        onChange={setShiftText}
                        days={shiftDays}
                        onKeyDown={handleKeyDown}
                    />
                </div>
                <div className="gantt-modal-field">
                    <label htmlFor="gantt-period-duration">期間 (日):</label>
                    <input
                        id="gantt-period-duration"
                        type="number"
                        min="1"
                        ref={durationInputRef}
                        value={duration}
                        onChange={(e) => setDuration(e.target.value)}
                        onKeyDown={handleDurationKeyDown}
                        onClick={(e) => (e.target as HTMLInputElement).select()}
                    />
                    {startDate && Number.isInteger(parsedDuration) && parsedDuration >= 1 && (
                        <span className="cg-day-preview">最終日 {formatDayWithWeekday(addDays(startDate, parsedDuration - 1))}</span>
                    )}
                </div>
                <div className="gantt-modal-actions">
                    <button tabIndex={-1} onClick={onClose} className="gantt-modal-cancel">
                        キャンセル
                    </button>
                    <button tabIndex={-1} onClick={handleSave} className="gantt-modal-save">
                        保存
                    </button>
                </div>
            </div>
            <style>{`
        .gantt-modal-overlay {
          position: fixed;
          top: 0;
          left: 0;
          right: 0;
          bottom: 0;
          background-color: rgba(0, 0, 0, 0.5);
          display: flex;
          justify-content: center;
          align-items: center;
          z-index: 1000;
        }
        .gantt-modal-content {
          background: white;
          padding: 20px;
          border-radius: 8px;
          width: 340px;
          box-shadow: 0 2px 10px rgba(0, 0, 0, 0.1);
        }
        .gantt-modal-content h3 {
          margin-top: 0;
          margin-bottom: 20px;
          font-size: 1.2em;
          color: #333;
        }
        .gantt-modal-field {
          margin-bottom: 15px;
        }
        .gantt-modal-field label {
          display: block;
          margin-bottom: 5px;
          font-size: 0.9em;
          color: #666;
        }
        .gantt-modal-field input {
          width: 100%;
          padding: 8px;
          border: 1px solid #ddd;
          border-radius: 4px;
          box-sizing: border-box;
        }
        .gantt-modal-actions {
          display: flex;
          justify-content: flex-end;
          gap: 10px;
          margin-top: 20px;
        }
        .gantt-modal-actions button {
          padding: 8px 16px;
          border: none;
          border-radius: 4px;
          cursor: pointer;
          font-size: 0.9em;
        }
        .gantt-modal-cancel {
          background-color: #f5f5f5;
          color: #333;
        }
        .gantt-modal-cancel:hover {
          background-color: #e0e0e0;
        }
        .gantt-modal-save {
          background-color: #007bff;
          color: white;
        }
        .gantt-modal-save:hover {
          background-color: #0056b3;
        }
      `}</style>
        </div>
    );
}
