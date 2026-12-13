/** 動かせる窓の位置の計算（Obsidian に頼らないのでテストできる） */

/** 窓が画面の外へ出ないように、少なくとも端の一部（横 80px、縦 40px）が見えている位置に収める */
export function clampPosition(
  left: number,
  top: number,
  width: number,
  viewport: { width: number; height: number },
): { left: number; top: number } {
  const minLeft = Math.min(0, -(width - 80));
  const maxLeft = Math.max(0, viewport.width - 80);
  const maxTop = Math.max(0, viewport.height - 40);
  return { left: Math.min(Math.max(left, minLeft), maxLeft), top: Math.min(Math.max(top, 0), maxTop) };
}
