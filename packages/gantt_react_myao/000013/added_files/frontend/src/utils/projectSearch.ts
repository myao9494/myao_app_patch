/**
 * Redmine のプロジェクトの絞り込み（設定の「登録に使うプロジェクト」の検索欄）。
 * 名前と識別子のどちらかに、入れた文字を含むものだけ（大文字小文字は区別しない。前後の空白は無視）。
 */
export interface SearchableProject {
  name: string;
  identifier?: string | null;
}

export function matchesProject(project: SearchableProject, query: string): boolean {
  const needle = query.trim().toLowerCase();
  if (!needle) return true;
  return project.name.toLowerCase().includes(needle) || (project.identifier ?? '').toLowerCase().includes(needle);
}

export function filterProjects<T extends SearchableProject>(projects: readonly T[], query: string): T[] {
  return projects.filter((project) => matchesProject(project, query));
}
