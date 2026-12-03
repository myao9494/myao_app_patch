/** WIP ボードのテスト用の設定とチケット */
import type { WipConfig, WipIssue } from './types';

export const SAMPLE_CONFIG: WipConfig = {
  version: 1,
  redmine: { url: 'http://redmine.test', projects: ['team'], defaultProject: 'team', trackerId: null, customFields: {} },
  members: [
    { key: 'yamada', name: '山田', color: '#d0bfff', redmineUserId: 5, wipLimit: 2 },
    { key: 'sato', name: '佐藤', color: '#99e9f2', redmineUserId: 6, wipLimit: 1 },
  ],
  columns: { todo: '新規', wip: '進行中', pending: 'フィードバック', done: '終了' },
  doneRetentionDays: 7,
};

export const makeIssue = (id: number, subject: string, assigneeId: number | null = null): WipIssue => ({
  id,
  subject,
  projectId: 1,
  projectName: 'チーム',
  assigneeId,
  assigneeName: assigneeId ? `user${assigneeId}` : null,
  statusId: 1,
  statusName: '新規',
  updatedOn: '2026-12-01T09:00:00Z',
  url: `http://redmine.test/issues/${id}`,
  startDate: null,
  dueDate: null,
});

/** テスト用の文字の測り方: 1 行 25 の高さ（本番は Excalidraw の restoreElements で測る） */
export const fakeMeasure = (rect: { width: number }, text: { text?: string; originalText?: string }) => {
  const content = text.originalText ?? text.text ?? '';
  return { text: content, width: rect.width - 10, height: content.split('\n').length * 25 };
};
