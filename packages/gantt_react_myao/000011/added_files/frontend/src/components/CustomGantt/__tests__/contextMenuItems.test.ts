/**
 * 右クリックメニューの項目（contextMenuItems.ts）のテスト
 */
import { afterEach, describe, it, expect, vi } from 'vitest';
import { resetOwners, setOwners } from '../../../utils/ownerStore';
import type { Task } from '../../../types/gantt';
import {
  buildPlaceMenuItems,
  buildStepMenuItems,
  getDateHeaderContextMenuItems,
  getEmptyAreaContextMenuItems,
  getTaskContextMenuItems,
} from '../contextMenuItems';
import type { GanttRow } from '../rowModel';

describe('ContextMenu - カレンダー日付右クリックメニュー', () => {
  const testDate = new Date(2026, 8, 15); // 2026-09-15
  const dateStr = '2026-09-15';

  describe('getDateHeaderContextMenuItems', () => {
    it('休日に登録されていない日付の場合、「休日を追加」メニュー項目を生成すること', () => {
      const onAddHoliday = vi.fn();
      const onRemoveHoliday = vi.fn();

      const items = getDateHeaderContextMenuItems(testDate, false, {
        onAddHoliday,
        onRemoveHoliday,
      });

      expect(items).toHaveLength(1);
      expect(items[0].label).toContain('休日を追加');
      expect(items[0].label).toContain(dateStr);

      items[0].action?.();
      expect(onAddHoliday).toHaveBeenCalledWith(dateStr);
      expect(onRemoveHoliday).not.toHaveBeenCalled();
    });

    it('既に休日に登録されている日付の場合、「休日を解除」メニュー項目を生成すること', () => {
      const onAddHoliday = vi.fn();
      const onRemoveHoliday = vi.fn();

      const items = getDateHeaderContextMenuItems(testDate, true, {
        onAddHoliday,
        onRemoveHoliday,
      });

      expect(items).toHaveLength(1);
      expect(items[0].label).toContain('休日を解除');
      expect(items[0].label).toContain(dateStr);

      items[0].action?.();
      expect(onRemoveHoliday).toHaveBeenCalledWith(dateStr);
      expect(onAddHoliday).not.toHaveBeenCalled();
    });
  });

  describe('getEmptyAreaContextMenuItems', () => {
    const emptyCallbacks = (overrides: Partial<Parameters<typeof getEmptyAreaContextMenuItems>[1]> = {}) => ({
      onAddProject: vi.fn(),
      onAddTask: vi.fn(),
      onAddFromTemplate: vi.fn(),
      onAddSchedule: vi.fn(),
      onAddHoliday: vi.fn(),
      onRemoveHoliday: vi.fn(),
      isHoliday: false,
      taskId: null,
      ...overrides,
    });
    const labels = (items: ReturnType<typeof getEmptyAreaContextMenuItems>) => items.map((item) => item.label ?? '---');

    it('日付があれば、追加の項目と「休日を追加」を出し、押すとその日を渡すこと', () => {
      const callbacks = emptyCallbacks();
      const items = getEmptyAreaContextMenuItems(testDate, callbacks);

      expect(labels(items)).toEqual(['新規プロジェクト追加', '新規タスク追加', 'テンプレートから工程行を追加', '---', `休日を追加 (${dateStr})`]);
      items.find((i) => i.label?.includes('休日を追加'))?.action?.();
      expect(callbacks.onAddHoliday).toHaveBeenCalledWith(dateStr);
    });

    it('日付がすでに休日なら「休日を解除」を出すこと', () => {
      const callbacks = emptyCallbacks({ isHoliday: true });
      const items = getEmptyAreaContextMenuItems(testDate, callbacks);

      items.find((i) => i.label?.includes('休日を解除'))?.action?.();
      expect(callbacks.onRemoveHoliday).toHaveBeenCalledWith(dateStr);
    });

    it('日付がないとき（タスクリストの空き）は、休日の項目を出さないこと', () => {
      expect(labels(getEmptyAreaContextMenuItems(null, emptyCallbacks()))).toEqual([
        '新規プロジェクト追加', '新規タスク追加', 'テンプレートから工程行を追加',
      ]);
    });

    it('行があれば「スケジュールを追加」を出し、行のタスクと日付を渡すこと（行がなければ出さない）', () => {
      const callbacks = emptyCallbacks({ taskId: 123 });
      const item = getEmptyAreaContextMenuItems(testDate, callbacks).find((i) => i.label === 'スケジュールを追加');
      expect(item?.icon).toBe('📌');
      item?.action?.();
      expect(callbacks.onAddSchedule).toHaveBeenCalledWith(123, testDate);

      expect(labels(getEmptyAreaContextMenuItems(testDate, emptyCallbacks()))).not.toContain('スケジュールを追加');
    });

    it('「テンプレートから工程行を追加」は、クリックした日を渡すこと', () => {
      const callbacks = emptyCallbacks();
      getEmptyAreaContextMenuItems(testDate, callbacks).find((i) => i.label === 'テンプレートから工程行を追加')?.action?.();
      expect(callbacks.onAddFromTemplate).toHaveBeenCalledWith(testDate);
    });
  });
});

describe('ContextMenu - タスク右クリックメニュー（工程行とオーナー）', () => {
  const callbacks = () => ({
    onEdit: vi.fn(),
    onDelete: vi.fn(),
    onSetProgress: vi.fn(),
    onSetOwner: vi.fn(),
    onSetKind: vi.fn(),
    onSetColor: vi.fn(),
    onSetTextColor: vi.fn(),
    onSetTimePeriod: vi.fn(),
    onAddChild: vi.fn(),
    onCopy: vi.fn(),
    onAddSchedule: vi.fn(),
    onCreateObsidian: vi.fn(),
    onAddToFilter: vi.fn(),
    onTogglePinned: vi.fn(),
    onAddFromTemplate: vi.fn(),
    onSaveAsTemplate: vi.fn(),
  });
  const labels = (items: ReturnType<typeof getTaskContextMenuItems>) => items.map((item) => item.label).filter(Boolean);

  afterEach(resetOwners);

  it('工程行では「工程追加」「テンプレートとして保存」を出し、子プロジェクト・テンプレートからの追加は出さないこと', () => {
    const cb = callbacks();
    const items = getTaskContextMenuItems(1, 4, false, cb);

    expect(labels(items)).toContain('工程追加');
    expect(labels(items)).toContain('テンプレートとして保存');
    expect(labels(items)).toContain('フィルターに追加');
    expect(labels(items)).not.toContain('子プロジェクト追加');
    expect(labels(items)).not.toContain('テンプレートから工程行を追加');

    items.find((i) => i.label === '工程追加')?.action?.();
    expect(cb.onAddChild).toHaveBeenCalledWith(1, 1);
    items.find((i) => i.label === 'テンプレートとして保存')?.action?.();
    expect(cb.onSaveAsTemplate).toHaveBeenCalledWith(1);
  });

  it('工程行でなければ「テンプレートから工程行を追加」を出し、そのタスクを親として渡すこと', () => {
    const cb = callbacks();
    const items = getTaskContextMenuItems(5, 2, false, cb);

    expect(labels(items)).not.toContain('テンプレートとして保存');
    items.find((i) => i.label === 'テンプレートから工程行を追加')?.action?.();
    expect(cb.onAddFromTemplate).toHaveBeenCalledWith(5);
  });

  it('種別変更に工程行はなく（工程を持てば自動で工程行）、オーナー変更は今のオーナー一覧から作ること', () => {
    setOwners([
      { id: 0, label: '自分', color: null, sortorder: 0 },
      { id: 40, label: '設計課', color: null, sortorder: 1 },
    ]);
    const cb = callbacks();
    const items = getTaskContextMenuItems(5, 1, false, cb);

    const kinds = items.find((i) => i.label === '種別変更')?.submenu?.map((i) => i.label);
    expect(kinds).toEqual(['task', 'pro', 'MS']);

    const owners = items.find((i) => i.label === 'オーナー変更')?.submenu ?? [];
    expect(owners.map((i) => i.label)).toEqual(['自分', '設計課']);
    owners[1].action?.();
    expect(cb.onSetOwner).toHaveBeenCalledWith(5, 40);
  });

  it('種別・色・オーナーのサブメニューで、今の設定に ✓ を付け、色には見本の色を付けること', () => {
    setOwners([
      { id: 0, label: '自分', color: null, sortorder: 0 },
      { id: 40, label: '設計課', color: null, sortorder: 1 },
    ]);
    const items = getTaskContextMenuItems(5, 2, false, callbacks(), { ownerId: 40, color: '#FF450070', textColor: null });
    const checked = (label: string) => items.find((i) => i.label === label)?.submenu?.filter((i) => i.checked).map((i) => i.label);

    expect(checked('種別変更')).toEqual(['pro']);
    expect(checked('オーナー変更')).toEqual(['設計課']);
    expect(checked('バー色設定')).toEqual(['OrangeRed']);
    expect(checked('文字色設定')).toEqual(['Default']); // 文字色を決めていなければ既定
    expect(items.find((i) => i.label === 'バー色設定')?.submenu?.[0].swatch).toBe(''); // 既定は空（枠だけの見本）
  });
});

function makeTask(overrides: Partial<Task> = {}): Task {
  return {
    id: 1, text: 'T', start_date: '2026-11-24 00:00:00', end_date: '2026-11-25 00:00:00', duration: 1,
    progress: 0, parent: 0, kind_task: 1, owner_id: 0, sortorder: 0, ...overrides,
  };
}

function makeRow(task: Task, overrides: Partial<GanttRow> = {}): GanttRow {
  return {
    key: String(task.id), task, depth: 0, parentId: 0, occurrence: null, placeCount: 1,
    hasChildren: false, expanded: true, steps: [], laneCount: 1, ...overrides,
  };
}

const labels = (items: { label?: string }[]) => items.map((item) => item.label).filter(Boolean);

describe('buildPlaceMenuItems', () => {
  it('最上位の行では「親の下に入れる」だけを出すこと', () => {
    expect(labels(buildPlaceMenuItems(makeRow(makeTask()), null, { onAddParent: vi.fn() }))).toEqual(['親の下に入れる']);
  });

  it('親の下の行では「別の親にも追加」と「この親から外す」を出すこと', () => {
    const onRemoveFromParent = vi.fn();
    const items = buildPlaceMenuItems(makeRow(makeTask({ parent: 5 }), { parentId: 5 }), '[5] 親', {
      onAddParent: vi.fn(),
      onRemoveFromParent,
    });

    expect(labels(items)).toEqual(['別の親にも追加', 'この親（[5] 親）から外す']);
    items[1].action?.();
    expect(onRemoveFromParent).toHaveBeenCalled();
  });

  it('その場所にオカレンスがなければ「この親から外す」を出さないこと', () => {
    const items = buildPlaceMenuItems(makeRow(makeTask({ parent: 5 }), { parentId: 5 }), '[5] 親', { onAddParent: vi.fn() });

    expect(labels(items)).toEqual(['別の親にも追加']);
  });
});

describe('buildStepMenuItems', () => {
  const owners = [
    { id: 0, label: '自分', color: null, sortorder: 0 },
    { id: 20, label: 'サイン取', color: null, sortorder: 1 },
  ];
  const callbacks = () => ({
    onToggleDone: vi.fn(), onInsertAfter: vi.fn(), onSetOwner: vi.fn(), onSetColor: vi.fn(), onAddSchedule: vi.fn(),
    onEdit: vi.fn(), onDelete: vi.fn(), onSaveRowAsTemplate: vi.fn(), onReorder: vi.fn(),
  });

  it('「工程の順番を変える…」で順番の画面を開くこと', () => {
    const handlers = callbacks();
    buildStepMenuItems(makeTask(), owners, handlers).find((item) => item.label === '工程の順番を変える…')?.action?.();
    expect(handlers.onReorder).toHaveBeenCalled();
  });

  it('未完了の工程には「完了」、完了した工程には「未完了に戻す」を出すこと', () => {
    expect(labels(buildStepMenuItems(makeTask(), owners, callbacks()))[0]).toBe('完了（次の工程へ回す）');
    expect(labels(buildStepMenuItems(makeTask({ progress: 1 }), owners, callbacks()))[0]).toBe('未完了に戻す');
  });

  it('担当の一覧から担当を変えられ、今の担当に印を付けること', () => {
    const handlers = callbacks();
    const ownerMenu = buildStepMenuItems(makeTask({ owner_id: 20 }), owners, handlers).find((item) => item.label === '担当');

    expect(ownerMenu?.submenu?.map((item) => [item.label, item.checked])).toEqual([['自分', false], ['サイン取', true]]);
    ownerMenu?.submenu?.[0].action?.();
    expect(handlers.onSetOwner).toHaveBeenCalledWith(0);
  });

  it('バー色を変えられ、今の色に印を付けること', () => {
    const handlers = callbacks();
    const colorMenu = buildStepMenuItems(makeTask({ color: '#FFA50070' }), owners, handlers).find((item) => item.label === 'バー色設定');

    expect(colorMenu?.submenu?.find((item) => item.checked)?.label).toBe('Orange');
    expect(colorMenu?.submenu?.find((item) => item.label === 'Orange')?.swatch).toBe('#FFA50070');
    colorMenu?.submenu?.[0].action?.();
    expect(handlers.onSetColor).toHaveBeenCalledWith(''); // 既定に戻す（オーナーの色になる）
  });
});
