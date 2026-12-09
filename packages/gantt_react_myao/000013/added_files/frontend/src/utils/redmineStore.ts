/**
 * Redmine の設定と「どのタスクがどのチケットとつながっているか」を、アプリ全体で1か所に持つストア。
 *
 * つながりは全データの取得（GET /api/tasks の redmine_issues）で入れ直し、登録・つなぐ・外すをしたら
 * その場で書き換える（自分の変更では全データを取り直さないため）。React からは useRedmineIssues() /
 * useRedmineSettings() で購読する。ownerStore と同じ作り。
 */
import { useSyncExternalStore } from 'react';
import * as api from '../services/api';
import type { RedmineIssueRef, RedmineSettings } from '../types/gantt';

type Listener = () => void;

let settings: RedmineSettings | null = null;
let issues: ReadonlyMap<number, RedmineIssueRef> = new Map();
const listeners = new Set<Listener>();

function emit(): void {
  listeners.forEach((listener) => listener());
}

function subscribe(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

// --- 設定 ---

export function getRedmineSettings(): RedmineSettings | null {
  return settings;
}

export function setRedmineSettings(next: RedmineSettings | null): void {
  settings = next;
  emit();
}

/** URL と API キーがそろっているか */
export function isRedmineConfigured(value: RedmineSettings | null = settings): boolean {
  return !!value && !!value.url.trim() && value.has_api_key;
}

/** 設定を読み直す（失敗したら今のまま） */
export async function loadRedmineSettings(): Promise<void> {
  const result = await api.getRedmineSettings();
  if (result.success && result.data) setRedmineSettings(result.data);
}

export function useRedmineSettings(): RedmineSettings | null {
  return useSyncExternalStore(subscribe, getRedmineSettings, getRedmineSettings);
}

// --- つながり ---

export function getRedmineIssues(): ReadonlyMap<number, RedmineIssueRef> {
  return issues;
}

export function setRedmineIssues(list: readonly RedmineIssueRef[]): void {
  issues = new Map(list.map((ref) => [ref.task_id, ref]));
  emit();
}

export function upsertRedmineIssues(list: readonly RedmineIssueRef[]): void {
  if (list.length === 0) return;
  const next = new Map(issues);
  list.forEach((ref) => next.set(ref.task_id, ref));
  issues = next;
  emit();
}

export function removeRedmineIssue(taskId: number): void {
  if (!issues.has(taskId)) return;
  const next = new Map(issues);
  next.delete(taskId);
  issues = next;
  emit();
}

export function useRedmineIssues(): ReadonlyMap<number, RedmineIssueRef> {
  return useSyncExternalStore(subscribe, getRedmineIssues, getRedmineIssues);
}

/** チケットの URL（Redmine の URL が未設定なら null） */
export function redmineIssueUrl(issueId: number): string | null {
  const base = settings?.url.trim().replace(/\/+$/, '');
  return base ? `${base}/issues/${issueId}` : null;
}

const withoutScheme = (url: string) => url.trim().replace(/^[a-z]+:\/\//i, '').replace(/\/+$/, '').toLowerCase();

/**
 * 入力されたチケットを読む。`123`・`#123`・チケットの URL（設定の Redmine のもの。http / https の違いは問わない）を
 * 受け付ける。空なら 'empty'、読めない・ほかの Redmine の URL なら null。
 */
export function parseRedmineIssueInput(text: string): number | 'empty' | null {
  const value = text.trim();
  if (!value) return 'empty';
  const number = /^#?(\d+)$/.exec(value);
  if (number) return Number(number[1]);
  const url = /^(.*?)\/issues\/(\d+)(?:[/?#].*)?$/.exec(value);
  if (!url) return null;
  const base = settings?.url;
  if (base && withoutScheme(url[1]) !== withoutScheme(base)) return null;
  return Number(url[2]);
}

/**
 * チケットを新しいタブで開き、そのタブを前面にする。URL が未設定なら false。
 *
 * Shift・Ctrl を押したままのキー操作・クリックの中で window.open すると、Chrome / Edge はそのキーに合わせて
 * 裏のタブ（Ctrl）や別のウィンドウ（Shift）で開き、画面はガントのままになる。そこで操作が終わった後（次のタスク）に開き
 * （ユーザー操作の直後なので、ポップアップとしては止められない）、開いたタブにフォーカスを移す。
 * noopener を付けると開いたタブを受け取れずフォーカスできないので、受け取ってから opener を外す。
 */
export function openRedmineIssue(issueId: number): boolean {
  const url = redmineIssueUrl(issueId);
  if (!url) return false;
  window.setTimeout(() => {
    const tab = window.open(url, '_blank');
    if (!tab) return;
    try {
      tab.opener = null;
    } catch {
      // opener を外せないブラウザーでもそのまま開く
    }
    tab.focus();
  }, 0);
  return true;
}

/** テスト用: 空に戻す */
export function resetRedmineStore(): void {
  settings = null;
  issues = new Map();
  emit();
}
