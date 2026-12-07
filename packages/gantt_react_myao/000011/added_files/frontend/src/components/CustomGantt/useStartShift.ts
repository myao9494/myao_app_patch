/**
 * 開始日の欄と、ずらす日数の欄の値（編集画面・期間設定。欄は StartDateField.tsx）。
 * - ずらす日数を入れると、開始日の欄を「今の開始日 + その日数」にする（365 → 来年の同じ日）
 * - 開始日の欄に日付を入れると、ずらす日数の欄を今の開始日との差にする（差がなければ空欄）
 * 起点は、画面を開いたときの開始日（何度入れ直しても、そこからの日数）。
 */
import { useState } from 'react';
import { formatDateToYMD, startOfDay } from '../../utils/dateUtils';
import { daysBetween, resolveStartInput, shiftDay, shiftDaysOf } from '../../utils/dayInput';

function readShift(text: string): number | null {
  return text.trim() === '' ? 0 : shiftDaysOf(text);
}

export function useStartShift(initialStart: Date) {
  const base = startOfDay(initialStart);
  const [startText, setStartTextState] = useState(() => formatDateToYMD(base));
  const [shiftText, setShiftTextState] = useState('');

  const setStartText = (text: string) => {
    setStartTextState(text);
    const resolved = resolveStartInput(text, base);
    if (resolved) {
      const days = daysBetween(resolved, base);
      setShiftTextState(days === 0 ? '' : String(days));
    }
  };

  const setShiftText = (text: string) => {
    setShiftTextState(text);
    const days = readShift(text);
    if (days !== null) setStartTextState(formatDateToYMD(shiftDay(base, days)));
  };

  return {
    startText,
    setStartText,
    shiftText,
    setShiftText,
    /** 開始日の欄を読んだ日付（読めなければ null） */
    startDate: resolveStartInput(startText, base),
    /** ずらす日数の欄を読んだ日数（空欄なら 0、読めなければ null） */
    shiftDays: readShift(shiftText),
    /** 開始日の欄が、開いたときから変わったか */
    startChanged: startText !== formatDateToYMD(base),
  };
}
