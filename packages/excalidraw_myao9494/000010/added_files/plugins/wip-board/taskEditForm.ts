/**
 * 「タスクの編集」画面（TaskEditDialog.tsx）の入力欄と、Redmine に送る変更
 *
 * - 欄: 題名・開始日・ずらす日数・期間（日）・担当者・ステータス・進捗率・説明。終了日（= Redmine の期日）は開始日と期間から出す表示だけ
 * - 開始日・ずらす日数・期間の読み方と数え方は gantt_react_myao と同じ（taskPeriod.ts。期間は暦の日数で土日も数える）
 * - 送るのは、開いたときの Redmine の値から変えた項目だけ（ほかの人の変更を、変えていない項目で上書きしない）
 * Excalidraw に依存しない（テストで読めるように）
 */
import type { IssueChanges, WipIssueDetail } from './api';
import { initialPeriodForm, readPeriod } from './taskPeriod';
import type { WipConfig } from './types';

export interface EditForm {
  subject: string;
  startText: string;
  shiftText: string;
  durationText: string;
  assigneeId: number | null;
  statusId: number | null;
  doneRatio: number;
  description: string;
}

/** Redmine の説明の改行（CRLF）を、入力欄と同じ LF にそろえる */
const lf = (text: string) => text.replace(/\r\n?/g, '\n');

export const initialEditForm = (issue: WipIssueDetail): EditForm => ({
  subject: issue.subject,
  ...initialPeriodForm({ start: issue.startDate, due: issue.dueDate }),
  assigneeId: issue.assigneeId,
  statusId: issue.statusId,
  doneRatio: issue.doneRatio,
  description: lf(issue.description),
});

export type EditReadResult = { ok: true; changes: IssueChanges; due: string | null } | { ok: false; message: string };

/** 入力欄を読み、送る変更（変えた項目だけ）と、保存後の期日（終了日の表示）を返す */
export const readEditForm = (issue: WipIssueDetail, form: EditForm, today: string): EditReadResult => {
  const subject = form.subject.trim();
  if (!subject) return { ok: false, message: '題名を入れてください' };
  const period = readPeriod({ start: issue.startDate, due: issue.dueDate }, form, today);
  if (period.ok === false) {
    const label = period.field === 'start' ? '開始日' : period.field === 'shift' ? 'ずらす日数' : '期間';
    return { ok: false, message: `${label}: ${period.message}` };
  }
  const changes: IssueChanges = {};
  if (subject !== issue.subject) changes.subject = subject;
  if (period.touched && period.start !== issue.startDate) changes.startDate = period.start;
  if (period.touched && period.due !== issue.dueDate) changes.dueDate = period.due;
  if (form.assigneeId !== issue.assigneeId) changes.assigneeId = form.assigneeId;
  if (form.statusId !== null && form.statusId !== issue.statusId) changes.statusId = form.statusId;
  if (form.doneRatio !== issue.doneRatio) changes.doneRatio = form.doneRatio;
  if (lf(form.description) !== lf(issue.description)) changes.description = form.description;
  return { ok: true, changes, due: period.due };
};

/** 担当者の選択肢: 担当者なし・設定の人（Redmine のユーザー ID がある人）・今の担当がメンバー以外ならその人 */
export const assigneeOptions = (config: WipConfig, issue: WipIssueDetail): { id: number | null; label: string }[] => {
  const options: { id: number | null; label: string }[] = [{ id: null, label: '担当者なし' }];
  for (const member of config.members) {
    if (member.redmineUserId !== null) options.push({ id: member.redmineUserId, label: member.name });
  }
  if (issue.assigneeId !== null && !options.some((option) => option.id === issue.assigneeId)) {
    options.push({ id: issue.assigneeId, label: `${issue.assigneeName ?? `ユーザー ${issue.assigneeId}`}（ボードのメンバー以外）` });
  }
  return options;
};

/** 進捗率の選択肢（Redmine の画面と同じ 10 刻み。今の値が刻みにないときは足す） */
export const doneRatioOptions = (current: number): number[] =>
  Array.from(new Set([...Array.from({ length: 11 }, (_, i) => i * 10), current])).sort((a, b) => a - b);
