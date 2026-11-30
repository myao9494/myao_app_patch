/**
 * ツールバーの絞り込みの「選ぶ」部品（表示期間・完了・遅れ / 人待ち・種別など）。
 * ボタンを並べるより幅をとらないので、絞り込みを1行に収められる。
 * 既定の値から変えているときは強調して、絞り込み中だと分かるようにする。
 */
import { handleSelectArrowKeys } from './toolbarNavigation';

interface Option<T> {
  value: T;
  label: string;
}

interface OptionSelectProps<T> {
  options: ReadonlyArray<Option<T>>;
  value: T;
  onSelect: (value: T) => void;
  /** 既定の値（これ以外を選んでいるときは強調する） */
  defaultValue: T;
  title: string;
}

export function OptionSelect<T extends string | boolean>({ options, value, onSelect, defaultValue, title }: OptionSelectProps<T>) {
  const index = Math.max(0, options.findIndex((option) => option.value === value));
  const changed = value !== defaultValue;
  return (
    <select
      className={`select-input${changed ? ' changed' : ''}`}
      value={index}
      title={title}
      aria-label={title}
      onChange={(event) => onSelect(options[Number(event.target.value)].value)}
      onKeyDown={handleSelectArrowKeys}
    >
      {options.map((option, optionIndex) => (
        <option key={String(option.value)} value={optionIndex}>
          {option.label}
        </option>
      ))}
    </select>
  );
}
