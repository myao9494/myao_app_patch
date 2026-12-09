import { describe, expect, it } from 'vitest';

import { filterProjects, filterUsers, userLabel } from './pickerSearch';

const projects = [
  { identifier: 'team', name: '設計チーム' },
  { identifier: 'Quality-Ops', name: '品質' },
  { identifier: 'gamma', name: 'Gamma 運用' },
];

describe('filterProjects', () => {
  it('名前・識別子の部分一致で、大文字小文字を区別しないこと', () => {
    expect(filterProjects(projects, '設計').map((p) => p.identifier)).toEqual(['team']);
    expect(filterProjects(projects, 'OPS').map((p) => p.identifier)).toEqual(['Quality-Ops']);
    expect(filterProjects(projects, 'gAmMa').map((p) => p.identifier)).toEqual(['gamma']);
    expect(filterProjects(projects, 'a').map((p) => p.identifier)).toEqual(['team', 'Quality-Ops', 'gamma']);
  });

  it('空・空白だけなら全部、一致しなければ空にすること', () => {
    expect(filterProjects(projects, '  ')).toHaveLength(3);
    expect(filterProjects(projects, 'zzz')).toEqual([]);
  });
});

describe('filterUsers', () => {
  const users = [
    { id: 5, name: '山田 太郎' },
    { id: 6, name: '佐藤 花子' },
    { id: 17, name: 'Smith John' },
  ];

  it('日本語の名前の部分一致で選べ、名前の空白の有無は問わないこと', () => {
    expect(filterUsers(users, '山田').map((u) => u.id)).toEqual([5]);
    expect(filterUsers(users, '山田太郎').map((u) => u.id)).toEqual([5]);
    expect(filterUsers(users, '花子').map((u) => u.id)).toEqual([6]);
    expect(filterUsers(users, 'smith').map((u) => u.id)).toEqual([17]);
  });

  it('ユーザー ID でも見つけられ、空なら全員を出すこと', () => {
    expect(filterUsers(users, '17').map((u) => u.id)).toEqual([17]);
    expect(filterUsers(users, '#6').map((u) => u.id)).toEqual([6]);
    expect(filterUsers(users, '')).toHaveLength(3);
    expect(filterUsers(users, '田中')).toEqual([]);
  });

  it('選んだ人を「名前（#ID）」で出すこと', () => {
    expect(userLabel({ id: 5, name: '山田 太郎' })).toBe('山田 太郎（#5）');
  });
});
