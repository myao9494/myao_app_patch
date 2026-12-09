/**
 * 選ぶ画面の検索（プロジェクトの一覧・Redmine のユーザーの候補）
 *
 * - プロジェクト: 名前か識別子に、入れた文字を含むもの（大文字小文字は区別しない）
 * - ユーザー: 名前に入れた文字を含むもの（大文字小文字・空白の有無は問わない。「山田太郎」で「山田 太郎」が出る）か、
 *   ユーザー ID が入れた数字（先頭の # は無視）と同じもの
 * どちらも、空（空白だけ）なら全部を出す。
 */

export interface ProjectOption {
  identifier: string;
  name: string;
}

export interface UserOption {
  id: number;
  name: string;
}

const fold = (text: string) => text.toLowerCase().replace(/\s+/g, '');

export const filterProjects = <T extends ProjectOption>(projects: readonly T[], query: string): T[] => {
  const needle = query.trim().toLowerCase();
  if (!needle) return [...projects];
  return projects.filter((p) => p.name.toLowerCase().includes(needle) || p.identifier.toLowerCase().includes(needle));
};

export const filterUsers = <T extends UserOption>(users: readonly T[], query: string): T[] => {
  const needle = fold(query);
  if (!needle) return [...users];
  const id = /^#?(\d+)$/.exec(needle);
  return users.filter((u) => fold(u.name).includes(needle) || (id !== null && u.id === Number(id[1])));
};

export const userLabel = (user: UserOption): string => `${user.name}（#${user.id}）`;
