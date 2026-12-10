/**
 * 人の「名前」の欄（設定画面・始める画面の「人を手で足す」）。名前を入れると Redmine のユーザーの候補を出し、
 * 選ぶと名前と Redmine のユーザー ID の両方を入れる（onPick）
 *
 * - 候補は取り込むプロジェクトのメンバー。名前の一部（日本語でよい。空白の有無は問わない）で絞り込む（pickerSearch.ts）
 * - 押す・↑↓ と Enter で選ぶ。選ばずに書いた名前はそのまま（ボードの段に出す名前を短くしたいとき）
 * - 候補を読めないとき（candidates が null）は、ふつうの文字の欄
 */
import React, { useId, useMemo, useState } from 'react';

import { filterUsers, userLabel, type UserOption } from './pickerSearch';

interface Props {
  value: string;
  candidates: readonly UserOption[] | null;
  onChange: (name: string) => void;
  /** 候補から選んだ（名前とユーザー ID を入れる） */
  onPick: (user: UserOption) => void;
}

const MAX_OPTIONS = 8;

export const MemberNameInput: React.FC<Props> = ({ value, candidates, onChange, onPick }) => {
  const listId = useId();
  // 書いている間だけ候補を出す（開いたときの名前では出さない）
  const [typing, setTyping] = useState(false);
  const [active, setActive] = useState(0);
  const choices = useMemo(
    () => (candidates && typing && value.trim() ? filterUsers(candidates, value).slice(0, MAX_OPTIONS) : []),
    [candidates, typing, value],
  );
  const open = typing && value.trim() !== '' && !!candidates;

  const pick = (user: UserOption) => {
    onPick(user);
    setTyping(false);
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLInputElement>) => {
    if (event.nativeEvent.isComposing || !open) return;
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!choices.length) return;
      const step = event.key === 'ArrowDown' ? 1 : -1;
      setActive((index) => (index + step + choices.length) % choices.length);
    } else if (event.key === 'Enter') {
      const choice = choices[active] ?? choices[0];
      if (!choice) return;
      event.preventDefault();
      pick(choice);
    } else if (event.key === 'Escape') {
      // 画面は閉じず、候補だけ閉じる
      event.preventDefault();
      event.stopPropagation();
      setTyping(false);
    }
  };

  if (!candidates) {
    return <input aria-label="名前" value={value} onChange={(e) => onChange(e.target.value)} />;
  }
  return (
    <div className="wip-user-picker">
      <input
        role="combobox"
        aria-label="名前"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        value={value}
        placeholder="名前で検索"
        onChange={(event) => {
          onChange(event.target.value);
          setTyping(true);
          setActive(0);
        }}
        onKeyDown={onKeyDown}
        onBlur={() => setTyping(false)}
      />
      {open && (
        <ul id={listId} role="listbox" aria-label="名前の候補" className="wip-user-picker__list">
          {choices.length === 0 && <li className="wip-user-picker__empty">一致する人はいません（この名前のまま使えます）</li>}
          {choices.map((user, index) => (
            <li
              key={user.id}
              role="option"
              aria-selected={index === active}
              // 欄のフォーカスが外れる前に選ぶ
              onMouseDown={(event) => {
                event.preventDefault();
                pick(user);
              }}
              onMouseEnter={() => setActive(index)}
            >
              {userLabel(user)}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
};
