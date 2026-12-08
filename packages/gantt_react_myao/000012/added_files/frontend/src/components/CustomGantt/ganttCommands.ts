/**
 * 自作ガントチャートの編集操作を、元に戻せる形で行う（useUndoStack.ts のコマンドを作って記録する）。
 *
 * - 操作を保存APIで行い、成功したら「元に戻す / やり直す」の組を記録する。
 * - やり直しで新しいIDのもの（複製・リンク・オカレンスなど）ができる操作は、コマンドの中でIDを持ち替える。
 * - 工程行の操作（後ろの工程のずらしがバックエンドで起こる）は、操作の前の工程行と全工程の日程を覚えておき、
 *   元に戻すときはその日程に書き戻す。
 * - 削除（タスク・工程）はゴミ箱に入れ、元に戻すときはゴミ箱から同じ ID で戻す（ほかのコマンドが ID で指せるまま）。
 */
import type { PlaceMode, PlacedTask } from '../../services/api';
import type { Link, Occurrence, ProcessRowChange, StepInsertRequest, Task, TemplateInstantiateRequest } from '../../types/gantt';
import {
  addOrUpdateSchedule,
  getScheduleAtIndex,
  moveScheduleAtIndex,
  removeScheduleAtIndex,
} from '../../utils/scheduleParser';
import { draggedPeriod, draggedStepPeriod } from './dateShift';
import type { GroupMove } from './useGanttEditing';
import type { UndoCommand } from './useUndoStack';

/** 保存に使う関数（useGanttData の関数をそのまま渡す） */
export interface CustomGanttActions {
  updateTask: (id: number, data: Partial<Task>) => Promise<boolean>;
  createTask: (data: Partial<Task>) => Promise<Task | undefined>;
  /** 削除（ゴミ箱に入れない。元に戻す操作で、作ったばかりのものを消すとき） */
  deleteTask: (id: number) => Promise<boolean>;
  /** 削除してゴミ箱に入れる。控えの ID を返す（失敗したら null） */
  trashTask: (id: number) => Promise<number | null>;
  /** ゴミ箱から同じ ID で戻す */
  restoreTrash: (trashId: number) => Promise<boolean>;
  cloneTask: (id: number, targetId?: number) => Promise<Task | undefined>;
  scheduleProcessStep: (
    rowId: number,
    stepId: number,
    period: { start_date: string; end_date: string },
  ) => Promise<ProcessRowChange | null>;
  shiftProcessRow: (rowId: number, days: number) => Promise<ProcessRowChange | null>;
  insertProcessStep: (rowId: number, body: StepInsertRequest) => Promise<ProcessRowChange | null>;
  /** 工程の順番を変える（stepIds は工程行の全工程を新しい順に） */
  reorderProcessSteps: (rowId: number, stepIds: number[]) => Promise<ProcessRowChange | null>;
  deleteProcessStep: (rowId: number, stepId: number) => Promise<ProcessRowChange | null>;
  /** 工程を消してゴミ箱に入れる（結果の trash_id が控えの ID） */
  trashProcessStep: (rowId: number, stepId: number) => Promise<ProcessRowChange | null>;
  addParent: (
    childId: number,
    parentId: number,
    fields?: { find_no?: string | null; note?: string | null },
  ) => Promise<Occurrence | undefined>;
  updateOccurrence: (id: number, fields: { find_no?: string | null; note?: string | null }) => Promise<boolean>;
  removeOccurrence: (id: number) => Promise<boolean>;
  movePlaces: (
    items: { child_id: number; from_parent_id: number }[],
    toParentId: number,
    beforeChildId: number | null,
  ) => Promise<boolean>;
  /** 検索パネルから落としたタスクを置く（コピー / リレーション）。置いたもの（コピーは複製）を返す。失敗したら null */
  placeTasks: (
    mode: PlaceMode,
    taskIds: number[],
    toParentId: number,
    beforeChildId: number | null,
    shiftDays?: number,
  ) => Promise<PlacedTask[] | null>;
  instantiateTemplate: (templateId: number, body: TemplateInstantiateRequest) => Promise<Task | undefined>;
  createLink: (link: Omit<Link, 'id'>) => Promise<Link | undefined>;
  /** リンクを変える（工程と工程の間の文字）。成功したら true */
  updateLink: (id: number, link: Omit<Link, 'id'>) => Promise<boolean>;
  deleteLink: (id: number) => Promise<void>;
}

/** 移す場所1つ分。nextSiblingId は元の親の下で次にあった子（元に戻すときにその前へ戻す） */
export interface PlaceMove {
  childId: number;
  fromParentId: number;
  nextSiblingId: number | null;
}

interface CommandContext {
  actions: CustomGanttActions;
  record: (command: UndoCommand) => void;
  clear: () => void;
  /** いまのタスク（元に戻すときの比較に使うので、常に最新を返す） */
  getTasks: () => readonly Task[];
}

type Period = Pick<Task, 'id' | 'start_date' | 'end_date'>;

function pick(task: Task, keys: readonly (keyof Task)[]): Partial<Task> {
  const values: Partial<Task> = {};
  for (const key of keys) {
    (values as Record<string, unknown>)[key] = task[key] ?? (key === 'progress' ? 0 : '');
  }
  return values;
}

export function createGanttCommands({ actions, record, clear, getTasks }: CommandContext) {
  const findTask = (id: number) => getTasks().find((task) => task.id === id);

  /** 工程行と、その全工程の日程を覚える */
  const snapshotRow = (rowId: number): Period[] =>
    getTasks()
      .filter((task) => task.id === rowId || task.parent === rowId)
      .map(({ id, start_date, end_date }) => ({ id, start_date, end_date }));

  /** 覚えた日程に書き戻す（変わっていたものだけ） */
  const restorePeriods = async (periods: readonly Period[]): Promise<boolean> => {
    for (const period of periods) {
      const current = findTask(period.id);
      if (!current || (current.start_date === period.start_date && current.end_date === period.end_date)) continue;
      if (!(await actions.updateTask(period.id, { start_date: period.start_date, end_date: period.end_date }))) return false;
    }
    return true;
  };

  return {
    /** タスクの項目を変える（日程・進捗・担当・名前など） */
    async updateTask(id: number, fields: Partial<Task>, label = 'タスクの変更'): Promise<boolean> {
      const current = findTask(id);
      if (!current) return false;
      const before = pick(current, Object.keys(fields) as (keyof Task)[]);
      const ok = await actions.updateTask(id, fields);
      if (ok) {
        record({ label, undo: () => actions.updateTask(id, before), redo: () => actions.updateTask(id, fields) });
      }
      return ok;
    },

    /**
     * 📌 を動かす。同じタスクなら日付だけ変え、別のタスクなら元から外して先に足す（2つのタスクの変更を1手にする）
     */
    async moveSchedule(sourceId: number, sourceIndex: number, targetId: number, dateStr: string): Promise<boolean> {
      const source = findTask(sourceId);
      const target = findTask(targetId);
      if (!source || !target) return false;
      const sourceSchedule = source.task_schedule || '';
      const moved = getScheduleAtIndex(sourceSchedule, sourceIndex);
      if (!moved) return false;
      if (sourceId === targetId) {
        return this.updateTask(sourceId, { task_schedule: moveScheduleAtIndex(sourceSchedule, sourceIndex, dateStr) }, 'スケジュールの移動');
      }
      const targetSchedule = target.task_schedule || '';
      const nextSource = removeScheduleAtIndex(sourceSchedule, sourceIndex);
      const nextTarget = addOrUpdateSchedule(targetSchedule, dateStr, moved.text);
      const apply = async (sourceValue: string, targetValue: string) =>
        (await actions.updateTask(sourceId, { task_schedule: sourceValue })) &&
        (await actions.updateTask(targetId, { task_schedule: targetValue }));
      const ok = await apply(nextSource, nextTarget);
      if (ok) {
        record({
          label: 'スケジュールの移動',
          undo: () => apply(sourceSchedule, targetSchedule),
          redo: () => apply(nextSource, nextTarget),
        });
      }
      return ok;
    },

    /** 編集画面の保存: タスクの項目と、その場所の番号・メモをまとめて1手にする */
    async saveEdit(
      id: number,
      fields: Partial<Task> | null,
      occurrence: { current: Occurrence; fields: { find_no: string | null; note: string | null } } | null,
    ): Promise<boolean> {
      const current = findTask(id);
      if (!current) return false;
      const before = fields ? pick(current, Object.keys(fields) as (keyof Task)[]) : null;
      const occurrenceBefore = occurrence
        ? { find_no: occurrence.current.find_no ?? null, note: occurrence.current.note ?? null }
        : null;
      if (fields && !(await actions.updateTask(id, fields))) return false;
      if (occurrence && !(await actions.updateOccurrence(occurrence.current.id, occurrence.fields))) return false;
      record({
        label: '編集',
        undo: async () =>
          (!before || (await actions.updateTask(id, before))) &&
          (!occurrence || !occurrenceBefore || (await actions.updateOccurrence(occurrence.current.id, occurrenceBefore))),
        redo: async () =>
          (!fields || (await actions.updateTask(id, fields))) &&
          (!occurrence || (await actions.updateOccurrence(occurrence.current.id, occurrence.fields))),
      });
      return true;
    },

    /** 工程の移動・期間変更 */
    async scheduleStep(rowId: number, stepId: number, period: { start_date: string; end_date: string }) {
      const before = snapshotRow(rowId);
      const run = () => actions.scheduleProcessStep(rowId, stepId, period);
      const change = await run();
      if (change) record({ label: '工程の日程の変更', undo: () => restorePeriods(before), redo: async () => !!(await run()) });
      return change;
    },

    /**
     * 複数選択の行を、同じ日数だけまとめて動かす（1手にする）。タスクは日程を、工程行は全工程を、工程は工程の移動として保存する。
     * 途中で失敗しても、動かせたものは元に戻せるように記録する（元に戻すと、触った行の日程をすべて前に戻す）。
     */
    async moveTogether(moves: readonly GroupMove[], days: number, holidays: ReadonlySet<string>): Promise<boolean> {
      const touched = new Set<number>();
      const before: Period[] = [];
      const remember = (periods: readonly Period[]) => {
        for (const period of periods) {
          if (touched.has(period.id)) continue;
          touched.add(period.id);
          before.push(period);
        }
      };
      const steps: Array<() => Promise<boolean>> = [];
      for (const move of moves) {
        if (move.kind === 'task') {
          const current = findTask(move.task.id);
          if (!current) continue;
          const id = current.id;
          remember([{ id, start_date: current.start_date, end_date: current.end_date }]);
          const period = draggedPeriod(current, 'move', days);
          steps.push(() => actions.updateTask(id, period));
        } else if (move.kind === 'row') {
          const rowId = move.row.task.id;
          remember(snapshotRow(rowId));
          steps.push(async () => !!(await actions.shiftProcessRow(rowId, days)));
        } else {
          const rowId = move.processRow.task.id;
          const current = findTask(move.step.id);
          if (!current) continue;
          remember(snapshotRow(rowId));
          const period = draggedStepPeriod(current, 'move', days, holidays);
          steps.push(async () => !!(await actions.scheduleProcessStep(rowId, current.id, period)));
        }
      }
      const run = async () => {
        let all = true;
        let any = false;
        for (const step of steps) {
          if (await step()) any = true;
          else all = false;
        }
        return { all, any };
      };
      const result = await run();
      if (result.any) {
        record({ label: 'まとめて移動', undo: () => restorePeriods(before), redo: async () => (await run()).all });
      }
      return result.all;
    },

    /** 工程行の全工程の移動 */
    async shiftRow(rowId: number, days: number) {
      const before = snapshotRow(rowId);
      const run = () => actions.shiftProcessRow(rowId, days);
      const change = await run();
      if (change) record({ label: '工程行の移動', undo: () => restorePeriods(before), redo: async () => !!(await run()) });
      return change;
    },

    /** 工程の挿入（元に戻すときは、挿入した工程を消し、ずれた工程の日程を戻す） */
    async insertStep(rowId: number, body: StepInsertRequest) {
      const before = snapshotRow(rowId);
      const known = new Set(before.map((period) => period.id));
      let insertedId: number | null = null;
      const run = async () => {
        const change = await actions.insertProcessStep(rowId, body);
        insertedId = change?.tasks.find((task) => !known.has(task.id))?.id ?? null;
        return change;
      };
      const change = await run();
      if (change) {
        record({
          label: '工程の追加',
          undo: async () =>
            insertedId !== null && !!(await actions.deleteProcessStep(rowId, insertedId)) && (await restorePeriods(before)),
          redo: async () => !!(await run()),
        });
      }
      return change;
    },

    /**
     * 工程の順番の変更。元に戻すときは、元の順番に並べ直してから、全工程の日程を操作の前に書き戻す
     * （リンクも元の並びの隣どうしにつなぎ直る）
     */
    async reorderSteps(rowId: number, stepIds: number[], beforeIds: number[]) {
      const before = snapshotRow(rowId);
      const run = () => actions.reorderProcessSteps(rowId, stepIds);
      const change = await run();
      if (change) {
        record({
          label: '工程の順番の変更',
          undo: async () => !!(await actions.reorderProcessSteps(rowId, beforeIds)) && (await restorePeriods(before)),
          redo: async () => !!(await run()),
        });
      }
      return change;
    },

    /** 工程の削除（ゴミ箱に入れる。元に戻すとゴミ箱から戻す） */
    async deleteStep(rowId: number, stepId: number) {
      let trashId: number | null = null;
      const run = async () => {
        const change = await actions.trashProcessStep(rowId, stepId);
        trashId = change?.trash_id ?? null;
        return change;
      };
      const change = await run();
      if (change && trashId !== null) {
        record({
          label: '工程の削除',
          undo: async () => trashId !== null && (await actions.restoreTrash(trashId)),
          redo: async () => !!(await run()) && trashId !== null,
        });
      } else if (change) {
        clear();
      }
      return change;
    },

    /** タスクの削除（ゴミ箱に入れる。元に戻すとゴミ箱から戻す）。全部で1手にする */
    async deleteTasks(ids: readonly number[]): Promise<boolean> {
      let trashIds: number[] = [];
      const run = async () => {
        trashIds = [];
        let ok = true;
        for (const id of ids) {
          if (!findTask(id)) continue; // 前のタスクの子孫として、もう消えた
          const trashId = await actions.trashTask(id);
          if (trashId === null) ok = false;
          else trashIds.push(trashId);
        }
        return ok;
      };
      const ok = await run();
      if (trashIds.length > 0) {
        record({
          label: '削除',
          undo: async () => {
            let restored = true;
            for (const trashId of [...trashIds].reverse()) restored = (await actions.restoreTrash(trashId)) && restored;
            return restored;
          },
          redo: run,
        });
      }
      return ok;
    },

    /** タスクを作る（元に戻すと消し、やり直すと同じIDで作り直す） */
    async createTask(data: Partial<Task>): Promise<Task | undefined> {
      const created = await actions.createTask(data);
      if (created) {
        record({
          label: 'タスクの追加',
          undo: () => actions.deleteTask(created.id),
          redo: async () => !!(await actions.createTask({ ...data, id: created.id })),
        });
      }
      return created;
    },

    /** 複製（コピーしたものを順に、前に作ったものの後ろへ）。全部で1手にする */
    async cloneTasks(sourceIds: readonly number[], targetId?: number): Promise<Task[]> {
      const run = async () => {
        const createdTasks: Task[] = [];
        let anchor = targetId;
        for (const sourceId of sourceIds) {
          const created = await actions.cloneTask(sourceId, anchor);
          if (!created) break;
          createdTasks.push(created);
          anchor = created.id;
        }
        return createdTasks;
      };
      let clones = await run();
      if (clones.length > 0) {
        record({
          label: '複製',
          undo: async () => {
            for (const clone of [...clones].reverse()) {
              if (!(await actions.deleteTask(clone.id))) return false;
            }
            return true;
          },
          redo: async () => {
            clones = await run();
            return clones.length > 0;
          },
        });
      }
      return clones;
    },

    /** テンプレートから工程行を作る */
    async instantiateTemplate(templateId: number, body: TemplateInstantiateRequest) {
      let row = await actions.instantiateTemplate(templateId, body);
      if (row) {
        record({
          label: 'テンプレートからの作成',
          undo: () => (row ? actions.deleteTask(row.id) : Promise.resolve(false)),
          redo: async () => {
            row = await actions.instantiateTemplate(templateId, body);
            return !!row;
          },
        });
      }
      return row;
    },

    async createLink(link: Omit<Link, 'id'>) {
      let created = await actions.createLink(link);
      if (created) {
        record({
          label: 'リンクの作成',
          undo: async () => {
            if (!created) return false;
            await actions.deleteLink(created.id);
            return true;
          },
          redo: async () => {
            created = await actions.createLink(link);
            return !!created;
          },
        });
      }
      return created;
    },

    /** 工程と工程の間の文字を変える（空なら消す） */
    async setLinkLabel(link: Link, label: string): Promise<boolean> {
      const { source, target, type } = link;
      const before = link.label ?? null;
      const after = label.trim() || null;
      if (before === after) return true;
      const ok = await actions.updateLink(link.id, { source, target, type, label: after });
      if (ok) {
        record({
          label: '工程の間の文字の変更',
          undo: () => actions.updateLink(link.id, { source, target, type, label: before }),
          redo: () => actions.updateLink(link.id, { source, target, type, label: after }),
        });
      }
      return ok;
    },

    async deleteLink(link: Link) {
      let currentId = link.id;
      await actions.deleteLink(currentId);
      const { source, target, type, label } = link;
      record({
        label: 'リンクの削除',
        undo: async () => {
          const recreated = await actions.createLink({ source, target, type, label });
          if (recreated) currentId = recreated.id;
          return !!recreated;
        },
        redo: async () => {
          await actions.deleteLink(currentId);
          return true;
        },
      });
    },

    /** 別の親にも追加 */
    async addParent(childId: number, parentId: number) {
      let created = await actions.addParent(childId, parentId);
      if (created) {
        record({
          label: '別の親にも追加',
          undo: () => (created ? actions.removeOccurrence(created.id) : Promise.resolve(false)),
          redo: async () => {
            created = await actions.addParent(childId, parentId);
            return !!created;
          },
        });
      }
      return created;
    },

    /** この親から外す（元に戻すと、番号とメモを付けて同じ親の下の末尾に戻す） */
    async removeOccurrence(occurrence: Occurrence) {
      let currentId = occurrence.id;
      const ok = await actions.removeOccurrence(currentId);
      if (ok) {
        const fields = { find_no: occurrence.find_no, note: occurrence.note };
        record({
          label: 'この親から外す',
          undo: async () => {
            const recreated = await actions.addParent(occurrence.child_id, occurrence.parent_id, fields);
            if (recreated) currentId = recreated.id;
            return !!recreated;
          },
          redo: () => actions.removeOccurrence(currentId),
        });
      }
      return ok;
    },

    /** 行のドラッグでの移動（元に戻すときは、1つずつ元の親の、元の次の子の前へ戻す） */
    async movePlaces(moves: readonly PlaceMove[], toParentId: number, beforeChildId: number | null) {
      const items = moves.map((move) => ({ child_id: move.childId, from_parent_id: move.fromParentId }));
      const run = () => actions.movePlaces(items, toParentId, beforeChildId);
      const ok = await run();
      if (ok) {
        record({
          label: '行の移動',
          undo: async () => {
            for (const move of [...moves].reverse()) {
              const back = [{ child_id: move.childId, from_parent_id: toParentId }];
              if (!(await actions.movePlaces(back, move.fromParentId, move.nextSiblingId))) return false;
            }
            return true;
          },
          redo: run,
        });
      }
      return ok;
    },

    /**
     * 検索パネルから落としたタスクを置く（全部で1手）。元に戻すときは、コピーなら複製を消し、
     * リレーションなら置いた場所を外す。やり直すと置き直す（コピーは新しいIDになる）
     */
    async placeTasks(
      mode: PlaceMode,
      taskIds: readonly number[],
      toParentId: number,
      beforeChildId: number | null,
      shiftDays = 0,
    ): Promise<PlacedTask[] | null> {
      const run = () => actions.placeTasks(mode, [...taskIds], toParentId, beforeChildId, shiftDays);
      let placed = await run();
      if (placed && placed.length > 0) {
        record({
          label: mode === 'copy' ? 'コピーで配置' : 'リレーションで配置',
          undo: async () => {
            for (const item of [...(placed ?? [])].reverse()) {
              const ok = mode === 'copy'
                ? await actions.deleteTask(item.task_id)
                : item.occurrence_id !== null && (await actions.removeOccurrence(item.occurrence_id));
              if (!ok) return false;
            }
            return true;
          },
          redo: async () => {
            placed = await run();
            return !!placed && placed.length > 0;
          },
        });
      }
      return placed;
    },
  };
}

export type GanttCommands = ReturnType<typeof createGanttCommands>;
