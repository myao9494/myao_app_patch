/**
 * 同時編集で、ファイルの最新（ほかの人の保存）と画面の要素をマージする
 *
 * 規則は Excalidraw 本家の共同編集（reconcileElements）と同じで、バックエンドの
 * backend/scene_sync.py の merge_elements とも揃えている。
 * - id ごとに version が大きい方を採用し、同じなら versionNonce が小さい方を採用する
 * - 削除は isDeleted の印で伝わる（印の version が大きければ削除が勝つ）
 * - テキスト入力中・描画中・リサイズ中の要素は、画面の方を残す
 *
 * 本家の reconcileElements はテスト環境（jsdom）で Excalidraw 本体ごと読み込めないため、自前で持つ。
 */

export interface MergeableElement {
  id: string;
  version: number;
  versionNonce: number;
  isDeleted?: boolean;
  index?: string | null;
  [key: string]: any;
}

const wins = (candidate: MergeableElement, current: MergeableElement): boolean => {
  if (candidate.version !== current.version) {
    return candidate.version > current.version;
  }
  return candidate.versionNonce < current.versionNonce;
};

/**
 * 画面の要素（削除済みを含む）とファイルの要素をマージする。
 * @param editingIds 画面の方を必ず残す要素（getEditingElementIds の結果）
 */
export const mergeSceneElements = <T extends MergeableElement>(
  localElements: readonly T[],
  remoteElements: readonly T[],
  editingIds: ReadonlySet<string> = new Set(),
): T[] => {
  const winners = new Map<string, T>();
  for (const element of localElements) {
    winners.set(element.id, element);
  }
  for (const element of remoteElements) {
    const current = winners.get(element.id);
    if (!current || (!editingIds.has(element.id) && wins(element, current))) {
      winners.set(element.id, element);
    }
  }

  // 画面の順を基準に、ファイルにだけある要素を直前の要素の後ろへ差し込む
  const order: string[] = Array.from(new Set(localElements.map((element) => element.id)));
  const placed = new Set(order);
  let anchor = -1;
  for (const element of remoteElements) {
    if (placed.has(element.id)) {
      anchor = order.indexOf(element.id);
      continue;
    }
    anchor += 1;
    order.splice(anchor, 0, element.id);
    placed.add(element.id);
  }

  const merged = order.map((id) => winners.get(id)!);
  // fractional index があればそれが重なり順の正（Excalidraw 0.17 以降）
  if (merged.length > 0 && merged.every((element) => typeof element.index === 'string')) {
    merged.sort((a, b) => {
      if (a.index! !== b.index!) {
        return a.index! < b.index! ? -1 : 1;
      }
      return a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
    });
  }
  return merged;
};

/** テキスト入力中・描画中・リサイズ中の要素の id */
export const getEditingElementIds = (appState: {
  editingTextElement?: { id: string } | null;
  newElement?: { id: string } | null;
  resizingElement?: { id: string } | null;
}): Set<string> => {
  const ids = new Set<string>();
  for (const element of [appState.editingTextElement, appState.newElement, appState.resizingElement]) {
    if (element?.id) {
      ids.add(element.id);
    }
  }
  return ids;
};
