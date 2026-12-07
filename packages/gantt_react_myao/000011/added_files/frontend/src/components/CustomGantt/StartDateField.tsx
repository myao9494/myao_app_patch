/**
 * 開始日の欄と、ずらす日数の欄（編集画面・期間設定で使う。値の連動は useStartShift.ts）。
 * - 開始日: 日付（"2027-01-05"・"1/5" など。utils/dayInput.ts）。読んだ日付を曜日つきで欄の下に出し、
 *   読めなければそのことを出す。欄を離れたら、読んだ日付の形（YYYY-MM-DD）にそろえる。
 * - ずらす日数: 今の開始日から動かす日数（"365" → 365 日後、"-7" → 7 日前）。入れると開始日の欄がその日になる。
 */
import type { KeyboardEvent, Ref } from 'react';
import { formatDateToYMD } from '../../utils/dateUtils';
import { describeShift, formatDayWithWeekday, resolveStartInput } from '../../utils/dayInput';

export const START_INPUT_ERROR = '日付として読めません（例: 2027-01-05、1/5）';
export const SHIFT_INPUT_ERROR = '日数を整数で入れてください（例: 365、-7）';

interface FieldProps {
  id: string;
  value: string;
  onChange: (value: string) => void;
  inputClassName?: string;
  disabled?: boolean;
  inputRef?: Ref<HTMLInputElement>;
  onKeyDown?: (event: KeyboardEvent<HTMLInputElement>) => void;
}

interface StartDateFieldProps extends FieldProps {
  /** 今の開始日（月日だけのときの年の決め方に使う） */
  base: Date;
}

export function StartDateField({ id, value, onChange, base, inputClassName, disabled, inputRef, onKeyDown }: StartDateFieldProps) {
  const resolved = resolveStartInput(value, base);
  return (
    <>
      <input
        id={id}
        ref={inputRef}
        className={inputClassName}
        value={value}
        disabled={disabled}
        placeholder="例: 2027-01-05、1/5"
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        onFocus={(event) => event.target.select()}
        onBlur={() => {
          if (resolved) onChange(formatDateToYMD(resolved));
        }}
      />
      <span className={`cg-day-preview${resolved ? '' : ' error'}`} aria-live="polite">
        {resolved ? formatDayWithWeekday(resolved) : START_INPUT_ERROR}
      </span>
    </>
  );
}

interface ShiftDaysFieldProps extends FieldProps {
  /** 読んだ日数（空欄なら 0、読めなければ null。useStartShift の shiftDays） */
  days: number | null;
}

export function ShiftDaysField({ id, value, onChange, days, inputClassName, disabled, inputRef, onKeyDown }: ShiftDaysFieldProps) {
  return (
    <>
      <input
        id={id}
        ref={inputRef}
        className={inputClassName}
        value={value}
        disabled={disabled}
        inputMode="numeric"
        placeholder="例: 365、-7"
        onChange={(event) => onChange(event.target.value)}
        onKeyDown={onKeyDown}
        onFocus={(event) => event.target.select()}
      />
      <span className={`cg-day-preview${days === null ? ' error' : ''}`} aria-live="polite">
        {days === null ? SHIFT_INPUT_ERROR : days === 0 ? '今の開始日から動かす日数' : describeShift(days)}
      </span>
    </>
  );
}
