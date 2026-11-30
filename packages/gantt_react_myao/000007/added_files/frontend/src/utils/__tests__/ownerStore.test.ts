/**
 * @vitest-environment jsdom
 * オーナーのストアのテスト。取得前は既定の4つを使い、差し替えると購読者に知らせる。
 */
import { act, renderHook } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  DEFAULT_OWNERS,
  getOwnerColor,
  getOwnerLabel,
  getOwners,
  resetOwners,
  setOwners,
  subscribeOwners,
  useOwners,
} from '../ownerStore';
import { describeTemplateSteps } from '../templateText';

afterEach(resetOwners);

describe('ownerStore', () => {
  it('取得前は、以前から固定だった4つを使うこと', () => {
    expect(getOwners()).toEqual(DEFAULT_OWNERS);
    expect(getOwnerLabel(20)).toBe('サイン取');
    expect(getOwnerLabel(undefined)).toBe('自分');
  });

  it('差し替えた一覧を並び順で返し、表示名と色を引けること', () => {
    setOwners([
      { id: 40, label: '設計課', color: '#B0C4DE70', sortorder: 0 },
      { id: 0, label: '自分', color: null, sortorder: 1 },
    ]);
    expect(getOwners().map((owner) => owner.label)).toEqual(['設計課', '自分']);
    expect(getOwnerLabel(40)).toBe('設計課');
    expect(getOwnerColor(40)).toBe('#B0C4DE70');
    expect(getOwnerColor(0)).toBeNull();
    expect(getOwnerLabel(99)).toBe('99'); // 知らないIDはそのまま
  });

  it('差し替えると購読者に知らせ、解除後は知らせないこと', () => {
    const listener = vi.fn();
    const unsubscribe = subscribeOwners(listener);
    setOwners(DEFAULT_OWNERS);
    expect(listener).toHaveBeenCalledTimes(1);
    unsubscribe();
    setOwners(DEFAULT_OWNERS);
    expect(listener).toHaveBeenCalledTimes(1);
  });

  it('useOwners は差し替えに合わせて再描画されること', () => {
    const { result } = renderHook(() => useOwners());
    expect(result.current).toHaveLength(4);
    act(() => setOwners([{ id: 0, label: '自分', color: null, sortorder: 0 }]));
    expect(result.current).toHaveLength(1);
  });
});

describe('describeTemplateSteps', () => {
  it('工程名・オーナー・稼働日数と、間隔を1行にすること', () => {
    expect(
      describeTemplateSteps([
        { text: '作成', owner_id: 0, duration: 3, gap: 0 },
        { text: 'サイン取', owner_id: 20, duration: 2, gap: 1 },
      ]),
    ).toBe('作成（自分・3日） → 1日空けて → サイン取（サイン取・2日）');
  });
});
