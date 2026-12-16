import { describe, expect, it } from 'vitest';

import { buildBoardElements, cellRectFor } from './boardLayout';
import { normalizeTasks } from './normalize';
import { relinkPastedTasks } from './relink';
import { createTaskElements, taskIdFor } from './taskSticky';
import { SAMPLE_CONFIG, makeIssue } from './testFixtures';
import type { SceneElement } from './types';

const board = buildBoardElements(SAMPLE_CONFIG);
const issue = makeIssue(1301, '試験データ作成');
const original = () => {
  const cell = cellRectFor(board, 'sato', 'todo')!;
  return createTaskElements({ x: cell.x + 20, y: cell.y + 20, subject: issue.subject, color: '#99e9f2', issue });
};

/** Excalidraw が貼り付けで作るのと同じ形（新しい ID・中身は同じ・少しずらす） */
const pasted = (rect: SceneElement, text: SceneElement, suffix = 'p', dy = 300): [SceneElement, SceneElement] => [
  { ...rect, id: `pasted-${suffix}`, y: rect.y + dy, boundElements: [{ type: 'text', id: `pasted-${suffix}-text` }], version: 1 },
  { ...text, id: `pasted-${suffix}-text`, containerId: `pasted-${suffix}`, y: text.y + dy, version: 1 },
];
const deleted = (el: SceneElement) => ({ ...el, isDeleted: true, version: el.version + 1 });

describe('relinkPastedTasks（切り取り → 貼り付けで Redmine とのつながりを保つ）', () => {
  it('元の付箋が切り取られて消えていれば、貼った付箋を元の要素 ID に付け直す', () => {
    const [rect, text] = original();
    const [pRect, pText] = pasted(rect, text);
    const before = [...board, deleted(rect), deleted(text), pRect, pText];
    const result = relinkPastedTasks(before)!;

    expect(result.renamed).toEqual({ [pRect.id]: taskIdFor(1301) });
    const els = result.elements;
    const relinked = els.find((el) => el.id === taskIdFor(1301))!;
    expect(relinked.isDeleted).toBe(false);
    expect(relinked.y).toBe(pRect.y);
    expect(relinked.customData!.wip.redmineId).toBe(1301);
    expect(relinked.boundElements).toEqual([{ type: 'text', id: `${taskIdFor(1301)}-text` }]);
    expect(relinked.version).toBeGreaterThan(rect.version + 1);

    const relinkedText = els.find((el) => el.id === `${taskIdFor(1301)}-text`)!;
    expect(relinkedText.isDeleted).toBe(false);
    expect(relinkedText.containerId).toBe(taskIdFor(1301));
    expect(relinkedText.y).toBe(pText.y);
    expect(relinkedText.version).toBeGreaterThan(text.version + 1);

    // 貼った付箋は消した印を付けて残す（同時編集のマージで、ほかの人の画面からも消えるように）
    expect(els.find((el) => el.id === pRect.id)).toMatchObject({ isDeleted: true });
    expect(els.find((el) => el.id === pText.id)).toMatchObject({ isDeleted: true });
    // 同じ ID の要素は 1 つだけ
    expect(new Set(els.map((el) => el.id)).size).toBe(els.length);
    // 付け直したあとは、その場の整えが ID を外さない
    const normalized = normalizeTasks(els, SAMPLE_CONFIG) ?? els;
    expect(normalized.find((el) => el.id === taskIdFor(1301))!.customData!.wip.redmineId).toBe(1301);
    // もう直すものはない
    expect(relinkPastedTasks(els)).toBeNull();
  });

  it('元の付箋が残っている（ただのコピー）なら何もしない（コピーは整えで未登録になる）', () => {
    const [rect, text] = original();
    const [pRect, pText] = pasted(rect, text);
    expect(relinkPastedTasks([...board, rect, text, pRect, pText])).toBeNull();
  });

  it('図面に元の付箋が無い（別の図面から貼った）ときも、元の要素 ID に付け直す', () => {
    const [rect, text] = original();
    const [pRect, pText] = pasted(rect, text);
    const result = relinkPastedTasks([...board, pRect, pText])!;
    expect(result.elements.find((el) => el.id === taskIdFor(1301))).toMatchObject({ isDeleted: false, y: pRect.y });
    expect(result.elements.find((el) => el.id === `${taskIdFor(1301)}-text`)).toMatchObject({ containerId: taskIdFor(1301) });
  });

  it('切り取ってから 2 回貼ったら、付け直すのは 1 枚だけ（もう 1 枚は整えで未登録になる）', () => {
    const [rect, text] = original();
    const [a, aText] = pasted(rect, text, 'a', 300);
    const [b, bText] = pasted(rect, text, 'b', 600);
    const result = relinkPastedTasks([...board, deleted(rect), deleted(text), a, aText, b, bText])!;
    expect(Object.keys(result.renamed)).toHaveLength(1);
    const normalized = normalizeTasks(result.elements, SAMPLE_CONFIG)!;
    const linked = normalized.filter((el) => !el.isDeleted && el.customData?.wip?.kind === 'task');
    expect(linked.map((el) => el.customData!.wip.redmineId).sort()).toEqual([1301, null]);
  });

  it('貼った付箋につないだ矢印は、付け直した付箋につなぎ直す', () => {
    const [rect, text] = original();
    const [pRect, pText] = pasted(rect, text);
    const arrow = {
      id: 'arrow-1', type: 'arrow', x: 0, y: 0, width: 10, height: 10, version: 1, versionNonce: 1,
      startBinding: { elementId: pRect.id, focus: 0, gap: 1 }, endBinding: null,
    } as SceneElement;
    const withArrow = { ...pRect, boundElements: [...pRect.boundElements!, { type: 'arrow', id: 'arrow-1' }] };
    const result = relinkPastedTasks([...board, deleted(rect), deleted(text), withArrow, pText, arrow])!;
    expect(result.elements.find((el) => el.id === 'arrow-1')!.startBinding.elementId).toBe(taskIdFor(1301));
    expect(result.elements.find((el) => el.id === taskIdFor(1301))!.boundElements).toContainEqual({ type: 'arrow', id: 'arrow-1' });
  });

  it('未登録のタスクとメモは触らない', () => {
    const [draft, draftText] = createTaskElements({ x: 0, y: 0, subject: '下書き', color: '#fff' });
    expect(relinkPastedTasks([...board, draft, draftText])).toBeNull();
  });
});
