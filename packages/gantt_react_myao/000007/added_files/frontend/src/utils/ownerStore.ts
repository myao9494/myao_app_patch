/**
 * オーナー（担当）の一覧を、アプリ全体で1か所に持つストア。
 *
 * オーナーはバックエンドの owners テーブルにあり、画面から増やしたり名前を変えたりできる。
 * 絞り込みや並べ替えのように、React の部品の外の関数からも表示名を引くため、
 * React の state ではなく、このモジュールに持つ。React からは useOwners() で購読する。
 * 取得前や取得に失敗したときは、以前から固定だった4つ（自分・待・サイン取・他）を使う。
 */
import { useSyncExternalStore } from 'react';
import type { Owner } from '../types/gantt';

export const DEFAULT_OWNER_ID = 0;

export const DEFAULT_OWNERS: readonly Owner[] = [
  { id: 0, label: '自分', color: null, sortorder: 0 },
  { id: 10, label: '待', color: null, sortorder: 1 },
  { id: 20, label: 'サイン取', color: null, sortorder: 2 },
  { id: 30, label: '他', color: null, sortorder: 3 },
];

type Listener = () => void;

let owners: readonly Owner[] = DEFAULT_OWNERS;
let ownersById = new Map(owners.map((owner) => [owner.id, owner]));
const listeners = new Set<Listener>();

/** 今のオーナー一覧（並び順） */
export function getOwners(): readonly Owner[] {
  return owners;
}

/** オーナー一覧を差し替え、購読者に知らせる */
export function setOwners(next: readonly Owner[]): void {
  owners = [...next].sort((a, b) => a.sortorder - b.sortorder || a.id - b.id);
  ownersById = new Map(owners.map((owner) => [owner.id, owner]));
  listeners.forEach((listener) => listener());
}

/** 一覧を既定の4つに戻す（テスト用） */
export function resetOwners(): void {
  setOwners(DEFAULT_OWNERS);
}

export function subscribeOwners(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** オーナーの表示名。知らないIDならIDをそのまま文字にする */
export function getOwnerLabel(ownerId: number | null | undefined): string {
  const id = Number(ownerId) || DEFAULT_OWNER_ID;
  return ownersById.get(id)?.label ?? String(id);
}

/** オーナーの色（なければ null） */
export function getOwnerColor(ownerId: number | null | undefined): string | null {
  return ownersById.get(Number(ownerId) || DEFAULT_OWNER_ID)?.color ?? null;
}

/** React コンポーネントからオーナー一覧を購読する */
export function useOwners(): readonly Owner[] {
  return useSyncExternalStore(subscribeOwners, getOwners, getOwners);
}
