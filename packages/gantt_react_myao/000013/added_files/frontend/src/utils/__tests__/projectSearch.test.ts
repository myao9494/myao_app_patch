import { describe, expect, it } from 'vitest';
import { filterProjects, matchesProject } from '../projectSearch';

const projects = [
  { id: 1, identifier: 'alpha', name: 'アルファ開発' },
  { id: 2, identifier: 'Beta-Line', name: 'ベータ' },
  { id: 3, identifier: 'gamma', name: 'Gamma 運用' },
];

describe('filterProjects', () => {
  it('名前・識別子の部分一致で、大文字小文字を区別しないこと', () => {
    expect(filterProjects(projects, 'beta').map((p) => p.id)).toEqual([2]);
    expect(filterProjects(projects, 'LINE').map((p) => p.id)).toEqual([2]);
    expect(filterProjects(projects, 'gAmMa').map((p) => p.id)).toEqual([3]);
    expect(filterProjects(projects, '開発').map((p) => p.id)).toEqual([1]);
    expect(filterProjects(projects, 'a').map((p) => p.id)).toEqual([1, 2, 3]);
  });

  it('空・空白だけなら全部、一致しなければ空にすること', () => {
    expect(filterProjects(projects, '  ')).toHaveLength(3);
    expect(filterProjects(projects, 'zzz')).toEqual([]);
    expect(matchesProject({ name: 'X', identifier: null }, ' x ')).toBe(true);
  });
});
