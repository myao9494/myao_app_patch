/**
 * タスク・リンクのデータ管理フック
 * - 初回取得と、更新シーケンスのポーリングによる自動更新（他のタブやランチャーからの変更を反映）
 * - タスク・リンクの作成/更新/削除/複製（APIを呼び、成功したらローカルの state に反映する）
 * - テンプレートからの工程行の作成
 * - 親子の関係（オカレンス）の取得・追加・変更・削除
 * - 工程行の操作（工程の移動・期間変更、工程行の移動、工程の挿入・削除）
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from '../services/api';
import { useLatestRef } from './useLatestRef';
import { setRedmineIssues } from '../utils/redmineStore';
import { formatDateString } from '../constants/gantt';
import type {
  CreateTaskRequest,
  Link,
  Occurrence,
  ProcessRowChange,
  StepInsertRequest,
  Task,
  TemplateInstantiateRequest,
} from '../types/gantt';

const UPDATE_SEQUENCE_POLL_INTERVAL_MS = 2000;
const DEFAULT_NEW_TASK_DAYS = 7;

export function useGanttData() {
  const [tasks, setTasks] = useState<Task[]>([]);
  // 保存のあとに、親の種別（工程行かどうか）を見るため
  const tasksRef = useLatestRef(tasks);
  const [links, setLinks] = useState<Link[]>([]);
  // 親子の関係。主の親は tasks.parent と同じなので、表示では主でないものだけを使う（CustomGantt/rowModel.ts）
  const [occurrences, setOccurrences] = useState<Occurrence[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // 最後に取得したデータに対応する更新シーケンス番号（未取得なら null）
  const knownSequenceRef = useRef<number | null>(null);
  const isFetchingRef = useRef(false);

  const fetchData = useCallback(async (showLoading = false) => {
    if (showLoading) setLoading(true);
    isFetchingRef.current = true;
    try {
      // シーケンス番号はデータより「先に」読む。
      // 取得中に別の更新が入った場合でも、次のポーリングで差に気づいて取り直せる。
      const sequenceResult = await api.getGanttUpdateSequence();
      const result = await api.getTasks();
      if (result.success && result.data) {
        setTasks(result.data.tasks || []);
        setLinks(result.data.links || []);
        setOccurrences(result.data.occurrences || []);
        setRedmineIssues(result.data.redmine_issues || []);
        setError(null);
        if (sequenceResult.success && sequenceResult.data) {
          knownSequenceRef.current = sequenceResult.data.sequence;
        }
      } else {
        // 取得に失敗しても、表示中のデータは消さずに残す（一時的な通信断で画面を空にしない）
        setError(result.error || 'データの取得に失敗しました');
      }
    } finally {
      isFetchingRef.current = false;
      if (showLoading) setLoading(false);
    }
  }, []);

  useEffect(() => {
    void fetchData(true);
  }, [fetchData]);

  // 更新シーケンスのポーリングによる自動更新。
  // バックエンドの再起動でシーケンスは 0 に戻るため、大小ではなく「値が変わったか」で判定する。
  useEffect(() => {
    let cancelled = false;

    const checkUpdateSequence = async () => {
      if (isFetchingRef.current) return;
      const result = await api.getGanttUpdateSequence();
      if (cancelled || isFetchingRef.current || !result.success || !result.data) return;

      if (result.data.sequence !== knownSequenceRef.current) {
        await fetchData(false);
      }
    };

    const timerId = window.setInterval(checkUpdateSequence, UPDATE_SEQUENCE_POLL_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timerId);
    };
  }, [fetchData]);

  // 自分の変更でシーケンスがちょうど1つ進んだだけなら、他の変更は入っていない。
  // ローカルの state は既に最新なので、その番号を既知として扱い、次のポーリングでの再取得を省く。
  // 番号が飛んでいる（他の変更が混じっている）場合は何もせず、ポーリングに取り直させる。
  useEffect(() => {
    return api.observeMutationSequence((sequence) => {
      const known = knownSequenceRef.current;
      if (known !== null && sequence === known + 1) {
        knownSequenceRef.current = sequence;
      }
    });
  }, []);

  // --- タスク ---

  /** タスクを更新する。成功したら true（失敗時はエラーを表示して false） */
  const updateTask = useCallback(async (id: number, taskData: Partial<Task>): Promise<boolean> => {
    const result = await api.updateTask(id, taskData);
    if (result.success && result.data) {
      // バックエンドの応答（実際のDBの状態）をそのまま使い、ローカルの state とDBの一貫性を保つ
      const saved = result.data;
      setTasks((prev) => prev.map((task) => (task.id === id ? { ...task, ...saved } : task)));
      return true;
    }
    setError(`タスクの保存に失敗しました: ${result.error ?? ''}`);
    return false;
  }, []);

  /** タスクを作成し、正しい並び順で表示するため全データを取り直す。作成したタスクを返す */
  const createTask = useCallback(async (taskData: Partial<Task>): Promise<Task | undefined> => {
    const today = new Date();
    const defaultEnd = new Date(today);
    defaultEnd.setDate(defaultEnd.getDate() + DEFAULT_NEW_TASK_DAYS);

    const requestData: CreateTaskRequest = {
      ...taskData,
      text: taskData.text || '新規タスク',
      start_date: taskData.start_date || formatDateString(today),
      end_date: taskData.end_date || formatDateString(defaultEnd),
    };
    const result = await api.createTask(requestData);
    if (result.success && result.data) {
      await fetchData();
      return result.data;
    }
    setError(`タスクの作成に失敗しました: ${result.error ?? ''}`);
    return undefined;
  }, [fetchData]);

  /**
   * タスクと、ほかに親が残らない子孫をまとめて削除する。ゴミ箱に入れたらその控えの ID、入れないときは 0、
   * 失敗したら null（エラーを表示する）。
   * ほかに親があって残った子孫（reparented）は親が変わることがあるので、そのときは全データを取り直す。
   */
  const removeTask = useCallback(async (id: number, trash: boolean): Promise<number | null> => {
    const result = await api.deleteTask(id, trash);
    if (result.success && result.data) {
      const deletedIds = new Set([result.data.deleted_id, ...result.data.deleted_children]);
      // 工程行の最後の工程を消すと、工程行がタスクに戻るので、そのときも取り直す
      const parentKinds = tasksRef.current
        .filter((task) => deletedIds.has(task.id))
        .map((task) => tasksRef.current.find((parent) => parent.id === task.parent)?.kind_task);
      setTasks((prev) => prev.filter((task) => !deletedIds.has(task.id)));
      if ((result.data.reparented && result.data.reparented.length > 0) || parentKinds.some((kind) => Number(kind) === 4)) {
        await fetchData();
      }
      return result.data.trash_id ?? 0;
    }
    setError(`タスクの削除に失敗しました: ${result.error ?? ''}`);
    return null;
  }, [fetchData, tasksRef]);

  /** タスクを削除する（ゴミ箱に入れない。元に戻す操作で、作ったばかりのものを消すとき）。成功したら true */
  const deleteTask = useCallback(async (id: number): Promise<boolean> => (await removeTask(id, false)) !== null, [removeTask]);

  /** タスクを削除し、ゴミ箱に入れる。ゴミ箱の控えの ID を返す（失敗したら null） */
  const trashTask = useCallback((id: number) => removeTask(id, true), [removeTask]);

  /** ゴミ箱から戻し、全データを取り直す。成功したら true */
  const restoreTrash = useCallback(async (trashId: number): Promise<boolean> => {
    const result = await api.restoreTrash(trashId);
    if (result.success) {
      await fetchData();
      return true;
    }
    setError(`ゴミ箱から戻せませんでした: ${result.error ?? ''}`);
    return false;
  }, [fetchData]);

  /** タスクを子孫ごと複製する。targetId を指定するとそのタスクの直後に挿入する */
  const cloneTask = useCallback(async (id: number, targetId?: number): Promise<Task | undefined> => {
    const result = await api.cloneTask(id, targetId);
    if (result.success && result.data) {
      // 子孫も複製されるため、全データを取り直す
      await fetchData();
      return result.data;
    }
    setError(`タスクの複製に失敗しました: ${result.error ?? ''}`);
    return undefined;
  }, [fetchData]);

  /** テンプレートから工程行・工程・リンクをまとめて作り、全データを取り直す。作った工程行を返す */
  const instantiateTemplate = useCallback(
    async (templateId: number, body: TemplateInstantiateRequest): Promise<Task | undefined> => {
      const result = await api.instantiateTemplate(templateId, body);
      if (result.success && result.data) {
        await fetchData();
        return result.data.task;
      }
      setError(`テンプレートからの作成に失敗しました: ${result.error ?? ''}`);
      return undefined;
    },
    [fetchData],
  );

  // --- 工程行 ---

  /** 工程行の操作の結果（工程行と全工程・リンクの変化）を state に反映する */
  const applyProcessRowChange = useCallback((change: ProcessRowChange) => {
    const deletedTaskIds = new Set(change.deleted_task_ids);
    const changedTasks = new Map(change.tasks.map((task) => [task.id, task]));
    setTasks((prev) => {
      const next = prev
        .filter((task) => !deletedTaskIds.has(task.id))
        .map((task) => {
          const changed = changedTasks.get(task.id);
          return changed ? { ...task, ...changed } : task;
        });
      const known = new Set(next.map((task) => task.id));
      return [...next, ...change.tasks.filter((task) => !known.has(task.id))];
    });
    const deletedLinkIds = new Set(change.deleted_link_ids);
    const changedLinks = new Map(change.links.map((link) => [link.id, link]));
    setLinks((prev) => {
      const next = prev
        .filter((link) => !deletedLinkIds.has(link.id))
        .map((link) => changedLinks.get(link.id) ?? link);
      const known = new Set(next.map((link) => link.id));
      return [...next, ...change.links.filter((link) => !known.has(link.id))];
    });
    if (deletedTaskIds.size > 0) {
      setOccurrences((prev) =>
        prev.filter((item) => !deletedTaskIds.has(item.child_id) && !deletedTaskIds.has(item.parent_id)),
      );
    }
  }, []);

  /** 工程行の操作APIを呼び、成功したら結果を反映して返す（失敗したら null） */
  const runProcessRowChange = useCallback(
    async (call: () => ReturnType<typeof api.shiftProcessRow>, failureLabel: string): Promise<ProcessRowChange | null> => {
      const result = await call();
      if (result.success && result.data) {
        applyProcessRowChange(result.data);
        return result.data;
      }
      setError(`${failureLabel}に失敗しました: ${result.error ?? ''}`);
      return null;
    },
    [applyProcessRowChange],
  );

  /** 工程を動かす・期間を変える（後ろの工程が重なるなら、バックエンドがずらす） */
  const scheduleProcessStep = useCallback(
    (rowId: number, stepId: number, period: { start_date: string; end_date: string }) =>
      runProcessRowChange(() => api.scheduleProcessStep(rowId, stepId, period), '工程の日程の変更'),
    [runProcessRowChange],
  );

  /** 工程行の全工程を、暦の日数でまとめて動かす */
  const shiftProcessRow = useCallback(
    (rowId: number, days: number) => runProcessRowChange(() => api.shiftProcessRow(rowId, days), '工程行の移動'),
    [runProcessRowChange],
  );

  /** 工程を挟む（after_step_id がなければ末尾に足す） */
  const insertProcessStep = useCallback(
    (rowId: number, body: StepInsertRequest) =>
      runProcessRowChange(() => api.insertProcessStep(rowId, body), '工程の追加'),
    [runProcessRowChange],
  );

  /** 工程の順番を変える。工程行の下の並び順（オカレンス）も、新しい順にする */
  const reorderProcessSteps = useCallback(
    async (rowId: number, stepIds: number[]) => {
      const change = await runProcessRowChange(() => api.reorderProcessSteps(rowId, stepIds), '工程の順番の変更');
      if (change) {
        const order = new Map(stepIds.map((id, index) => [id, index]));
        setOccurrences((prev) =>
          prev.map((item) =>
            item.parent_id === rowId && order.has(item.child_id) ? { ...item, sortorder: order.get(item.child_id)! } : item,
          ),
        );
      }
      return change;
    },
    [runProcessRowChange],
  );

  /** 工程を消し、前後の工程をリンクでつなぎ直す（ゴミ箱に入れない。元に戻す操作で、足したばかりの工程を消すとき） */
  const deleteProcessStep = useCallback(
    (rowId: number, stepId: number) =>
      runProcessRowChange(() => api.deleteProcessStep(rowId, stepId, false), '工程の削除'),
    [runProcessRowChange],
  );

  /** 工程を消してゴミ箱に入れる（結果の trash_id が控えの ID） */
  const trashProcessStep = useCallback(
    (rowId: number, stepId: number) => runProcessRowChange(() => api.deleteProcessStep(rowId, stepId, true), '工程の削除'),
    [runProcessRowChange],
  );

  // --- 親子の関係（オカレンス） ---

  /**
   * タスクを別の親の下にも置く。作ったオカレンスを返す（失敗したら undefined）。
   * 最上位のタスク（親子の関係がない）は、最初の親が主の親になり、tasks.parent が変わるので全データを取り直す
   */
  const addParent = useCallback(async (
    childId: number,
    parentId: number,
    fields: { find_no?: string | null; note?: string | null } = {},
  ): Promise<Occurrence | undefined> => {
    const result = await api.createOccurrence({ parent_id: parentId, child_id: childId, ...fields });
    if (result.success && result.data) {
      const created = result.data;
      // 最上位からなら tasks.parent が、タスクの下に置いたなら親の種別（工程行になる）が変わるので、取り直す
      const parent = tasksRef.current.find((task) => task.id === parentId);
      if (created.is_primary || Number(parent?.kind_task) === 1) {
        await fetchData();
      } else {
        setOccurrences((prev) => [...prev, created]);
      }
      return created;
    }
    setError(`別の親への追加に失敗しました: ${result.error ?? ''}`);
    return undefined;
  }, [fetchData, tasksRef]);

  /**
   * 行のドラッグでの並べ替え・親の付け替え（場所ごと）。並び順と親子の関係がまとめて変わるので、全データを取り直す。
   * 成功したら true
   */
  const movePlaces = useCallback(async (
    items: { child_id: number; from_parent_id: number }[],
    toParentId: number,
    beforeChildId: number | null,
  ): Promise<boolean> => {
    const result = await api.moveOccurrences({ items, to_parent_id: toParentId, before_child_id: beforeChildId });
    if (result.success) {
      await fetchData();
      return true;
    }
    setError(`行の移動に失敗しました: ${result.error ?? ''}`);
    return false;
  }, [fetchData]);

  /**
   * 検索パネルから落としたタスクを置く（コピー / リレーション）。並び順・親子の関係が変わるので、全データを取り直す。
   * 置いたもの（コピーは複製）を返す。失敗したら null
   */
  const placeTasks = useCallback(async (
    mode: api.PlaceMode,
    taskIds: number[],
    toParentId: number,
    beforeChildId: number | null,
    shiftDays = 0,
  ): Promise<api.PlacedTask[] | null> => {
    const result = await api.placeTasks({
      mode, task_ids: taskIds, to_parent_id: toParentId, before_child_id: beforeChildId, shift_days: shiftDays,
    });
    if (result.success && result.data) {
      await fetchData();
      return result.data.placed;
    }
    setError(`${mode === 'copy' ? 'コピー' : 'リレーション'}での配置に失敗しました: ${result.error ?? ''}`);
    return null;
  }, [fetchData]);

  /** 番号・メモを変える。成功したら true */
  const updateOccurrence = useCallback(
    async (id: number, fields: { find_no?: string | null; note?: string | null }): Promise<boolean> => {
      const result = await api.updateOccurrence(id, fields);
      if (result.success && result.data) {
        const saved = result.data;
        setOccurrences((prev) => prev.map((item) => (item.id === id ? saved : item)));
        return true;
      }
      setError(`番号・メモの保存に失敗しました: ${result.error ?? ''}`);
      return false;
    },
    [],
  );

  /**
   * この親から外す（タスクは消さない）。主の親から外すと、残る親が主になったり最上位へ移ったりするので、
   * 全データを取り直す。成功したら true
   */
  const removeOccurrence = useCallback(async (id: number): Promise<boolean> => {
    const result = await api.deleteOccurrence(id);
    if (result.success) {
      await fetchData();
      return true;
    }
    setError(`親から外すのに失敗しました: ${result.error ?? ''}`);
    return false;
  }, [fetchData]);

  // --- リンク ---

  const createLink = useCallback(async (linkData: Omit<Link, 'id'>): Promise<Link | undefined> => {
    const result = await api.createLink(linkData);
    if (result.success && result.data) {
      const newLink = result.data;
      setLinks((prev) => [...prev, newLink]);
      return newLink;
    }
    setError(`リンクの作成に失敗しました: ${result.error ?? ''}`);
    return undefined;
  }, []);

  /** リンクを変える（工程と工程の間の文字など）。成功したら true */
  const updateLink = useCallback(async (id: number, linkData: Partial<Link>): Promise<boolean> => {
    const result = await api.updateLink(id, linkData);
    if (result.success) {
      const saved = result.data;
      setLinks((prev) => prev.map((link) => (link.id === id ? { ...link, ...linkData, ...(saved ?? {}) } : link)));
      return true;
    }
    setError(`リンクの更新に失敗しました: ${result.error ?? ''}`);
    return false;
  }, []);

  const deleteLink = useCallback(async (id: number) => {
    const result = await api.deleteLink(id);
    if (result.success) {
      setLinks((prev) => prev.filter((link) => link.id !== id));
    } else {
      setError(`リンクの削除に失敗しました: ${result.error ?? ''}`);
    }
  }, []);

  return {
    tasks,
    links,
    occurrences,
    loading,
    error,
    fetchData,
    updateTask,
    createTask,
    deleteTask,
    trashTask,
    restoreTrash,
    cloneTask,
    instantiateTemplate,
    scheduleProcessStep,
    shiftProcessRow,
    insertProcessStep,
    reorderProcessSteps,
    deleteProcessStep,
    trashProcessStep,
    addParent,
    updateOccurrence,
    removeOccurrence,
    movePlaces,
    placeTasks,
    createLink,
    updateLink,
    deleteLink,
  };
}
