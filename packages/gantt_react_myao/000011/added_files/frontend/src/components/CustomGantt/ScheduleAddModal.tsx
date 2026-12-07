import { useState, useEffect, useRef } from 'react';
import '../../styles/gantt.css';
import { formatDateToYMD } from '../../utils/dateUtils';
import { parseSchedule } from '../../utils/scheduleParser';
import { isImeComposing } from '../../utils/ime';

interface ScheduleAddModalProps {
    onClose: () => void;
    onSave: (dateStr: string, text: string) => void;
    initialDate: Date;
    initialText: string;
    taskTitle: string;
    existingSchedule: string;
    title: string;
    saveLabel: string;
}

function addDaysToDateString(dateStr: string, days: number): string {
    if (!dateStr) return '';

    const date = new Date(`${dateStr}T00:00:00`);
    if (Number.isNaN(date.getTime())) return dateStr;

    date.setDate(date.getDate() + days);
    return formatDateToYMD(date);
}

export function ScheduleAddModal({
    onClose,
    onSave,
    initialDate,
    initialText,
    taskTitle,
    existingSchedule,
    title,
    saveLabel,
}: ScheduleAddModalProps) {
    // 開くたびに作り直す（呼び出し側が key を変える）ので、初期値は最初の値で決める
    const initialDateStr = formatDateToYMD(initialDate);
    const [dateStr, setDateStr] = useState<string>(initialDateStr);
    const [textStr, setTextStr] = useState<string>(initialText);
    const textInputRef = useRef<HTMLInputElement>(null);
    const existingEvents = parseSchedule(existingSchedule);

    useEffect(() => {
        const timerId = window.setTimeout(() => {
            textInputRef.current?.focus();
            textInputRef.current?.select();
        }, 0);

        return () => window.clearTimeout(timerId);
    }, []);

    useEffect(() => {
        const handleKeyDown = (event: KeyboardEvent) => {
            if (event.key === 'Escape') {
                event.preventDefault();
                onClose();
            }
        };

        document.addEventListener('keydown', handleKeyDown);
        return () => document.removeEventListener('keydown', handleKeyDown);
    }, [onClose]);

    const handleSave = () => {
        if (!dateStr || !textStr.trim()) return;
        onSave(dateStr, textStr.trim().replace(/\s+/g, ' '));
    };

    return (
        <div className="gantt-modal-overlay schedule-modal-overlay" onMouseDown={onClose}>
            <form
                className="gantt-modal-content schedule-modal-content"
                role="dialog"
                aria-modal="true"
                aria-label={title}
                onMouseDown={(e) => e.stopPropagation()}
                // 日本語入力の確定の Enter では送信しない（フォームの Enter での送信を止める）
                onKeyDown={(e) => {
                    if (e.key === 'Enter' && isImeComposing(e)) e.preventDefault();
                }}
                onSubmit={(e) => {
                    e.preventDefault();
                    handleSave();
                }}
            >
                <div className="schedule-modal-header">
                    <div>
                        <h3>{title}</h3>
                        {taskTitle && <p>{taskTitle}</p>}
                    </div>
                    <button type="button" className="schedule-modal-close" onClick={onClose}>
                        閉じる
                    </button>
                </div>

                <div className="schedule-modal-grid">
                    <div className="gantt-modal-field schedule-modal-date-field">
                        <label>日付</label>
                        <input
                            type="date"
                            value={dateStr}
                            onChange={(e) => setDateStr(e.target.value)}
                        />
                    </div>
                    <div className="schedule-modal-date-actions" aria-label="日付の調整">
                        <button type="button" onClick={() => setDateStr(addDaysToDateString(dateStr, -1))}>
                            前日
                        </button>
                        <button type="button" onClick={() => setDateStr(formatDateToYMD(new Date()))}>
                            今日
                        </button>
                        <button type="button" onClick={() => setDateStr(initialDateStr)}>
                            基準日
                        </button>
                        <button type="button" onClick={() => setDateStr(addDaysToDateString(dateStr, 1))}>
                            翌日
                        </button>
                    </div>
                </div>

                <div className="gantt-modal-field schedule-modal-title-field">
                    <label>予定</label>
                    <input
                        ref={textInputRef}
                        type="text"
                        placeholder="会議、締切、レビューなど"
                        value={textStr}
                        onChange={(e) => setTextStr(e.target.value)}
                    />
                </div>

                {existingEvents.length > 0 && (
                    <div className="schedule-modal-existing">
                        <div className="schedule-modal-existing-title">登録済み</div>
                        <div className="schedule-modal-existing-list">
                            {existingEvents.map((event) => (
                                <button
                                    key={`${event.sourceIndex}-${formatDateToYMD(event.date)}-${event.text}`}
                                    type="button"
                                    className="schedule-modal-existing-item"
                                    onClick={() => {
                                        setDateStr(formatDateToYMD(event.date));
                                        setTextStr(event.text);
                                    }}
                                >
                                    <span>{formatDateToYMD(event.date)}</span>
                                    <strong>{event.text}</strong>
                                </button>
                            ))}
                        </div>
                    </div>
                )}

                <div className="gantt-modal-actions">
                    <button type="button" onClick={onClose} className="gantt-modal-cancel">
                        キャンセル
                    </button>
                    <button 
                        type="submit"
                        className="gantt-modal-save"
                        disabled={!dateStr || !textStr.trim()}
                    >
                        {saveLabel}
                    </button>
                </div>
            </form>
        </div>
    );
}
