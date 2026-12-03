import { describe, expect, it } from 'vitest';

import { applyReplacement, buildRegex, collectTargets, findMatches, replaceText, type SceneElementLike } from './searchCore';

const PLAIN = { caseSensitive: false, wholeWord: false, regex: false };

let seq = 0;
const base = (fields: Partial<SceneElementLike> & { id: string; type: string }): SceneElementLike => ({
  x: 0, y: 0, width: 100, height: 40, version: 1, versionNonce: 1, isDeleted: false, customData: null, link: null, ...fields,
});
const text = (id: string, value: string, extra: Partial<SceneElementLike> = {}) =>
  base({ id, type: 'text', text: value, originalText: value, x: seq++ * 10, ...extra });
/** 付箋（四角 + 文字）。task なら WIP ボードのタスクの目印を付ける */
const sticky = (id: string, value: string, opts: { task?: boolean; x?: number; y?: number; link?: string } = {}) => [
  base({
    id, type: 'rectangle', x: opts.x ?? 0, y: opts.y ?? 0, width: 300, height: 90, link: opts.link ?? null,
    boundElements: [{ type: 'text', id: `${id}-text` }],
    customData: opts.task ? { wip: { kind: 'task', redmineId: 1 } } : null,
  }),
  text(`${id}-text`, value, { containerId: id, x: (opts.x ?? 0) + 5, y: (opts.y ?? 0) + 5 }),
];
/** WIP ボードの枠と見出し（人の名前・列の見出し） */
const board = [
  base({ id: 'cell-sato-todo', type: 'rectangle', x: 1000, y: 0, width: 400, height: 500, customData: { wip: { kind: 'cell', member: 'sato', column: 'todo' } } }),
  base({ id: 'cell-common', type: 'rectangle', x: -800, y: 0, width: 700, height: 500, customData: { wip: { kind: 'cell', member: null, column: 'new' } } }),
  text('label-sato', '佐藤', { customData: { wip: { kind: 'label', member: 'sato' } } }),
  text('label-common', 'Redmine 新規（担当者なし）', { containerId: 'cell-common', customData: { wip: { kind: 'label', member: null } } }),
  text('head-todo', 'ToDo', { customData: { wip: { kind: 'header', column: 'todo' } } }),
];

describe('buildRegex', () => {
  it('ふつうの検索では記号もそのまま探す', () => {
    const { regex } = buildRegex('a.b(1)', PLAIN);
    expect('xa.b(1)y'.match(regex!)?.[0]).toBe('a.b(1)');
    expect('axb(1)'.match(regex!)).toBeNull();
  });

  it('正規表現が正しくなければ、理由を返す', () => {
    const { regex, error } = buildRegex('(abc', { ...PLAIN, regex: true });
    expect(regex).toBeNull();
    expect(error).toContain('正規表現が正しくありません');
  });

  it('大文字と小文字の区別・単語単位（日本語の文字も単語の文字として扱う）', () => {
    expect('Survey'.match(buildRegex('survey', PLAIN).regex!)).not.toBeNull();
    expect('Survey'.match(buildRegex('survey', { ...PLAIN, caseSensitive: true }).regex!)).toBeNull();
    const word = buildRegex('調査', { ...PLAIN, wholeWord: true }).regex!;
    expect('価格の調査'.match(word)).toBeNull();
    expect('価格: 調査 済み'.match(word)).not.toBeNull();
    expect('test-case'.match(buildRegex('test', { ...PLAIN, wholeWord: true }).regex!)).not.toBeNull();
  });

  it('空なら何も探さない', () => {
    expect(buildRegex('', PLAIN)).toEqual({ regex: null, error: null });
  });
});

describe('collectTargets', () => {
  const elements = [
    ...board,
    ...sticky('task1', '#1301\n試験データ作成と調査', { task: true, x: 1020, y: 20, link: 'http://redmine/issues/1301' }),
    ...sticky('memo1', '朝会メモ: 調査は来週', { x: -780, y: 60 }),
    text('free', '外のメモ 調査', { x: 3000, y: 900 }),
    { ...text('gone', '消した 調査'), isDeleted: true },
  ];
  const targets = collectTargets(elements);

  it('WIP ボードの見出し・人の名前は対象にしない。消した要素も', () => {
    expect(targets.map((t) => t.textId).sort()).toEqual(['free', 'memo1-text', 'task1-text']);
  });

  it('タスクかその他の文字か、見出し、場所（誰のどの列か）、リンクを持つ', () => {
    const task = targets.find((t) => t.textId === 'task1-text')!;
    expect(task).toMatchObject({ kind: 'task', rectId: 'task1', heading: '#1301', place: '佐藤の ToDo', link: 'http://redmine/issues/1301' });
    expect(targets.find((t) => t.textId === 'memo1-text')).toMatchObject({ kind: 'text', place: 'Redmine 新規（担当者なし）' });
    expect(targets.find((t) => t.textId === 'free')).toMatchObject({ kind: 'text', place: 'ボードの外', rectId: 'free' });
  });

  it('上から下、左から右の順に並べる', () => {
    expect(targets.map((t) => t.textId)).toEqual(['task1-text', 'memo1-text', 'free']);
  });

  it('WIP ボードがない図面では場所は空', () => {
    expect(collectTargets([text('only', 'a')])[0].place).toBe('');
  });
});

describe('findMatches', () => {
  const targets = collectTargets([
    ...board,
    ...sticky('task1', '#1301\n調査と調査', { task: true, x: 1020, y: 20 }),
    ...sticky('memo1', 'メモの調査', { x: 1020, y: 200 }),
  ]);

  it('当たった所の位置を返し、タスク / その他の文字で絞り込める', () => {
    const regex = buildRegex('調査', PLAIN).regex!;
    expect(findMatches(targets, regex, 'all').map((r) => [r.textId, r.ranges])).toEqual([
      ['task1-text', [[6, 8], [9, 11]]],
      ['memo1-text', [[3, 5]]],
    ]);
    expect(findMatches(targets, regex, 'task').map((r) => r.textId)).toEqual(['task1-text']);
    expect(findMatches(targets, regex, 'text').map((r) => r.textId)).toEqual(['memo1-text']);
  });

  it('タスクの見出し（#1301）でも見つかる', () => {
    expect(findMatches(targets, buildRegex('#1301', PLAIN).regex!, 'all').map((r) => r.textId)).toEqual(['task1-text']);
  });

  it('長さ 0 の当たり（^ など）で止まらない', () => {
    expect(findMatches(targets, buildRegex('^', { ...PLAIN, regex: true }).regex!, 'all')).toEqual([]);
  });
});

describe('replaceText / applyReplacement', () => {
  it('タスクの見出し（#1301）は置換しない', () => {
    const [target] = collectTargets(sticky('t', '#1301\n1301 の調査', { task: true }));
    expect(replaceText(target, buildRegex('1301', PLAIN).regex!, 'X', false)).toBe('#1301\nX の調査');
  });

  it('正規表現では $1 などの後方参照が使える。ふつうの置換では $ はそのまま', () => {
    const [target] = collectTargets([text('a', '2026-12-03 打合せ')]);
    expect(replaceText(target, buildRegex('(\\d+)-(\\d+)-(\\d+)', { ...PLAIN, regex: true }).regex!, '$2/$3', true)).toBe('12/03 打合せ');
    expect(replaceText(target, buildRegex('打合せ', PLAIN).regex!, '$1円', false)).toBe('2026-12-03 $1円');
  });

  it('置き換えた文字の要素だけ版を上げ、元の文字（originalText）も書き換える', () => {
    const elements = [text('a', 'Survey と survey'), text('b', '関係なし')];
    const regex = buildRegex('survey', PLAIN).regex!;
    const results = findMatches(collectTargets(elements), regex, 'all');
    const { elements: next, changedTextIds } = applyReplacement(elements, results, regex, '調査', false);
    const a = next.find((el) => el.id === 'a')!;
    expect(a.text).toBe('調査 と 調査');
    expect(a.originalText).toBe('調査 と 調査');
    expect(a.version).toBe(2);
    expect(next.find((el) => el.id === 'b')).toBe(elements[1]);
    expect(changedTextIds).toEqual(['a']);
  });
});
