/**
 * 同時編集で、ファイルの最新と画面の要素をマージする規則のテスト
 * バックエンドの scene_sync.merge_elements と同じ規則であること。
 */
import { describe, expect, it } from 'vitest';
import { getEditingElementIds, mergeSceneElements, type MergeableElement } from './sceneMerge';

const el = (id: string, version = 1, overrides: Record<string, unknown> = {}): MergeableElement => ({
  id,
  version,
  versionNonce: version,
  isDeleted: false,
  ...overrides,
});

const ids = (elements: readonly { id: string }[]) => elements.map((e) => e.id);

describe('mergeSceneElements', () => {
  it('両方で追加された要素を残す', () => {
    const merged = mergeSceneElements([el('a'), el('mine')], [el('a'), el('remote')]);
    expect(ids(merged).sort()).toEqual(['a', 'mine', 'remote']);
  });

  it('version が大きい方を採用する（どちら側でも）', () => {
    const merged = mergeSceneElements(
      [el('a', 3, { x: 30 }), el('b', 2, { x: 2 })],
      [el('a', 5, { x: 50 }), el('b', 1, { x: 1 })],
    );
    const byId = Object.fromEntries(merged.map((e) => [e.id, e]));
    expect(byId.a.x).toBe(50);
    expect(byId.b.x).toBe(2);
  });

  it('version が同じなら versionNonce が小さい方を採用する', () => {
    const low = el('a', 4, { versionNonce: 10, x: 1 });
    const high = el('a', 4, { versionNonce: 99, x: 2 });
    expect(mergeSceneElements([low], [high])[0].x).toBe(1);
    expect(mergeSceneElements([high], [low])[0].x).toBe(1);
  });

  it('新しい削除は古いコピーで復活しない', () => {
    const merged = mergeSceneElements([el('a', 3)], [el('a', 6, { isDeleted: true })]);
    expect(merged[0].isDeleted).toBe(true);
  });

  it('編集中の要素は、ファイルの方が新しくても画面の方を残す', () => {
    const merged = mergeSceneElements(
      [el('t', 2, { text: '入力中' })],
      [el('t', 9, { text: '他人の版' })],
      new Set(['t']),
    );
    expect(merged[0].text).toBe('入力中');
  });

  it('fractional index があればその順に並べる', () => {
    const merged = mergeSceneElements(
      [el('a', 1, { index: 'a0' }), el('b', 1, { index: 'a1' })],
      [el('a', 1, { index: 'a0' }), el('c', 1, { index: 'a2' }), el('z', 1, { index: 'Zz' })],
    );
    expect(ids(merged)).toEqual(['z', 'a', 'b', 'c']);
  });

  it('index がなければ、画面の順にファイルだけの要素を直前の要素の後へ差し込む', () => {
    const merged = mergeSceneElements(
      [el('a'), el('mine'), el('b')],
      [el('a'), el('remote1'), el('b'), el('remote2')],
    );
    expect(ids(merged)).toEqual(['a', 'remote1', 'mine', 'b', 'remote2']);
  });
});

describe('getEditingElementIds', () => {
  it('テキスト入力中・描画中・リサイズ中の要素の id を返す', () => {
    const editing = getEditingElementIds({
      editingTextElement: { id: 't' },
      newElement: { id: 'n' },
      resizingElement: null,
    });
    expect(Array.from(editing).sort()).toEqual(['n', 't']);
  });
});
