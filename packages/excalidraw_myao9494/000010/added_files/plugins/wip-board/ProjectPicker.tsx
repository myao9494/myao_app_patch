/**
 * Redmine のプロジェクトを選ぶ一覧（検索欄つき。複数選べる）。始める画面と設定画面の「メイン」「サブ」で使う
 *
 * - 検索欄の文字（名前・識別子の部分一致、大文字小文字を区別しない）で一覧を絞り込む。選んだものは隠れても選んだまま
 * - blockedBy に入っているプロジェクトは選べない（例: サブの一覧で、メインに選んだもの。重なればメインとして扱うため）
 * - 一覧にないが選ばれているプロジェクト（設定に書いてあるが今は見えない）も、外せるように一覧の先頭に出す
 */
import React, { useState } from 'react';

import { filterProjects, type ProjectOption } from './pickerSearch';

interface Props {
  /** 一覧の名前（「メインのプロジェクト」など）。検索欄は「{label}を検索」 */
  label: string;
  projects: readonly ProjectOption[];
  selected: readonly string[];
  onToggle: (identifier: string) => void;
  /** 選べないプロジェクト → 理由（「メインで選択中」など） */
  blockedBy?: ReadonlyMap<string, string>;
  /** 選んだプロジェクトの後ろに付ける札（「登録の既定」など） */
  tagFor?: (identifier: string) => string | null;
}

export const ProjectPicker: React.FC<Props> = ({ label, projects, selected, onToggle, blockedBy, tagFor }) => {
  const [query, setQuery] = useState('');
  const known = new Set(projects.map((project) => project.identifier));
  // 設定にあるが一覧に見えないもの（権限がなくなった・識別子を手で書いた）も出す
  const all: ProjectOption[] = [
    ...selected.filter((identifier) => !known.has(identifier)).map((identifier) => ({ identifier, name: identifier })),
    ...projects,
  ];
  const shown = filterProjects(all, query);

  return (
    <div className="wip-project-picker" role="group" aria-label={label}>
      <input
        type="search"
        className="wip-project-picker__search"
        aria-label={`${label}を検索`}
        placeholder="名前・識別子で絞り込む"
        value={query}
        onChange={(e) => setQuery(e.target.value)}
      />
      {query.trim() && (
        <p className="wip-dialog__note" aria-label={`${label}の検索の結果`}>
          {all.length} 件中 {shown.length} 件（選んだものは、隠れても選んだままです）
        </p>
      )}
      <div className="wip-setup__projects">
        {shown.length === 0 && <p className="wip-dialog__note">一致するプロジェクトはありません</p>}
        {shown.map((project) => {
          const blocked = blockedBy?.get(project.identifier) ?? null;
          const tag = selected.includes(project.identifier) ? (tagFor?.(project.identifier) ?? null) : null;
          return (
            <label key={project.identifier} className={blocked ? 'wip-project-picker__blocked' : undefined}>
              <input
                type="checkbox"
                checked={selected.includes(project.identifier)}
                disabled={blocked !== null}
                onChange={() => onToggle(project.identifier)}
              />
              {project.name === project.identifier ? project.identifier : `${project.name}（${project.identifier}）`}
              {tag && <span className="wip-setup__tag">{tag}</span>}
              {blocked && <span className="wip-setup__tag">{blocked}</span>}
            </label>
          );
        })}
      </div>
    </div>
  );
};
