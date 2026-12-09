/**
 * Redmine のユーザーを名前で検索して選ぶ欄（選ぶとユーザー ID が入る）
 *
 * - 欄に名前（日本語でよい。空白の有無は問わない）の一部を入れると、候補（プロジェクトのメンバー）から一致する人を出す。
 *   押す・↑↓ と Enter で選ぶと、その人のユーザー ID が入り、欄には「名前（#ID）」を出す
 * - 数字を入れると、その ID の人を出す。候補にいない ID でも「ユーザー ID n をそのまま使う」で入れられる
 *   （プロジェクトのメンバーでない人のため）
 * - 欄を空にして離れると ID を外す。一致しない文字のまま離れると、元の選択に戻す。Esc も元に戻す
 * 候補を読めないとき（権限がない Redmine など）は、呼び出し側が数字の欄を出す。
 */
import React, { useId, useMemo, useState } from 'react';

import { filterUsers, userLabel, type UserOption } from './pickerSearch';

interface Props {
  value: number | null;
  candidates: readonly UserOption[];
  /** 選んだ（user は候補から選んだときだけ。ID をそのまま入れたときは undefined） */
  onChange: (id: number | null, user?: UserOption) => void;
}

const MAX_OPTIONS = 8;

interface Choice {
  id: number;
  label: string;
  user?: UserOption;
}

export const UserIdPicker: React.FC<Props> = ({ value, candidates, onChange }) => {
  const listId = useId();
  const [query, setQuery] = useState<string | null>(null); // null: 入力していない（選んだ人を出す）
  const [active, setActive] = useState(0);

  const selected = candidates.find((user) => user.id === value);
  const display = value === null ? '' : selected ? userLabel(selected) : `#${value}`;

  const choices: Choice[] = useMemo(() => {
    if (query === null) return [];
    const found: Choice[] = filterUsers(candidates, query)
      .slice(0, MAX_OPTIONS)
      .map((user) => ({ id: user.id, label: userLabel(user), user }));
    const typedId = /^#?(\d+)$/.exec(query.trim());
    if (typedId && !found.some((choice) => choice.id === Number(typedId[1]))) {
      found.push({ id: Number(typedId[1]), label: `ユーザー ID ${Number(typedId[1])} をそのまま使う` });
    }
    return found;
  }, [candidates, query]);

  const pick = (choice: Choice) => {
    onChange(choice.id, choice.user);
    setQuery(null);
  };

  const leave = () => {
    if (query !== null && !query.trim()) onChange(null);
    setQuery(null);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!choices.length) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((index) => (index + step + choices.length) % choices.length);
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const choice = choices[active] ?? choices[0];
      if (choice) pick(choice);
    } else if (event.key === 'Escape' && query !== null) {
      // 画面は閉じず、入力だけ元に戻す
      event.preventDefault();
      event.stopPropagation();
      setQuery(null);
    }
  };

  const open = query !== null && query.trim() !== '';
  return (
    <div className="wip-user-picker">
      <input
        role="combobox"
        aria-label="Redmine のユーザーを名前で検索"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        value={query ?? display}
        placeholder="名前で検索"
        onFocus={(event) => event.target.select()}
        onChange={(event) => {
          setQuery(event.target.value);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
        onBlur={leave}
      />
      <output className="wip-user-picker__id" aria-label="Redmine のユーザー ID">
        {value ?? '—'}
      </output>
      {open && (
        <ul id={listId} role="listbox" className="wip-user-picker__list">
          {choices.length === 0 && <li className="wip-user-picker__empty">一致する人はいません</li>}
          {choices.map((choice, index) => (
            <li
              key={`${choice.id}-${choice.user ? 'user' : 'id'}`}
              role="option"
              aria-selected={index === active}
              // 欄のフォーカスが外れる（onBlur で入力を戻す）前に選ぶ
              onMouseDown={(event) => {
                event.preventDefault();
                pick(choice);
              }}
              onMouseEnter={() => setActive(index)}
            >
              {choice.label}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
