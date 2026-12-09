/**
 * 同期のし忘れに気づくための表示（パネルの「Redmine と同期」の下と、畳んだパネルの見出し）
 *
 * - 未反映の変更: 次の同期で Redmine に書き戻す・登録するもの。Redmine には問い合わせず、付箋が覚えている
 *   「前回そろえた時点の値」（customData.wip.synced）を Redmine の今の値とみなして、同期と同じ計画（buildSyncPlan）で数える。
 *   図面から数えるので 3 人とも同じ件数になる（ほかの人が動かした付箋も入る）
 * - 前回の同期の日時: 同期したときに列の見出し（「誰でもできる」）の customData.wip.lastSyncAt に書く。
 *   図面に入るので 3 人とも見える。同時に列の幅を変えて見出しの変更が負けても、日時が 1 回分古くなるだけ
 */
import { bump } from './elements';
import { buildSyncPlan } from './syncPlan';
import { isTask } from './taskSticky';
import { wipDataOf, type SceneElement, type WipConfig, type WipHeaderData, type WipIssue, type WipTaskData } from './types';

/** 付箋が覚えている「前回そろえた時点の値」を、Redmine の今の値とみなしたチケット（覚えていなければ null） */
export const rememberedIssueOf = (data: WipTaskData): WipIssue | null => {
  if (data.redmineId === null || !data.synced) return null;
  const { synced } = data;
  return {
    id: data.redmineId,
    subject: synced.subject,
    projectId: synced.projectId,
    projectName: '',
    assigneeId: synced.assigneeId,
    assigneeName: null,
    statusId: null,
    statusName: synced.statusName,
    updatedOn: data.dates?.updated ?? null,
    url: '',
    startDate: data.dates?.start ?? null,
    dueDate: synced.due ?? null,
  };
};

/** 次の同期で Redmine に書き戻す・登録するもの（1 件 1 行。なければ空） */
export const pendingChanges = (elements: readonly SceneElement[], config: WipConfig, now: number = Date.now()): string[] => {
  const remembered: WipIssue[] = [];
  for (const el of elements) {
    if (!isTask(el)) continue;
    const issue = rememberedIssueOf(wipDataOf(el) as WipTaskData);
    if (issue) remembered.push(issue);
  }
  const plan = buildSyncPlan(elements, config, [], remembered, now);
  return [
    ...plan.tasks.filter((task) => task.describe.length).map((task) => `#${task.id} ${task.next.subject}：${task.describe.join('、')}`),
    ...plan.registrations.map((item) => `登録：${item.subject}`),
  ];
};

const isHeader = (el: SceneElement) => !el.isDeleted && wipDataOf(el)?.kind === 'header';

/** 同期した日時を列の見出しに書く（「誰でもできる」の見出し。なければ最初の見出し。見出しがなければ何もしない） */
export const markSynced = (elements: readonly SceneElement[], at: number): SceneElement[] => {
  const headers = elements.filter(isHeader);
  const target = headers.find((el) => (wipDataOf(el) as WipHeaderData).column === 'pool') ?? headers[0];
  if (!target) return [...elements];
  return elements.map((el) =>
    el === target ? bump(el, { customData: { ...el.customData, wip: { ...(wipDataOf(el) as WipHeaderData), lastSyncAt: at } } }) : el,
  );
};

/** 前回の同期の日時（ミリ秒。まだなら null） */
export const lastSyncOf = (elements: readonly SceneElement[]): number | null => {
  const times = elements
    .filter(isHeader)
    .map((el) => (wipDataOf(el) as WipHeaderData).lastSyncAt)
    .filter((at): at is number => typeof at === 'number');
  return times.length ? Math.max(...times) : null;
};

const startOfDay = (time: number) => {
  const date = new Date(time);
  return new Date(date.getFullYear(), date.getMonth(), date.getDate()).getTime();
};

/** 「今日 9:05」「昨日 18:30」「12/3 9:05」（この PC の時刻） */
export const formatLastSync = (at: number | null, now: number = Date.now()) => {
  if (at === null) return 'まだ同期していません';
  const date = new Date(at);
  const time = `${date.getHours()}:${String(date.getMinutes()).padStart(2, '0')}`;
  const days = Math.round((startOfDay(now) - startOfDay(at)) / (24 * 60 * 60 * 1000));
  if (days === 0) return `今日 ${time}`;
  if (days === 1) return `昨日 ${time}`;
  return `${date.getMonth() + 1}/${date.getDate()} ${time}`;
};
