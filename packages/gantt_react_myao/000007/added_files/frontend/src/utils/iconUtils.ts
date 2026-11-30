/**
 * タスクやプロジェクトの検索・種類に基づいて適切なアイコン名を返すユーティリティ
 */
import type { Task } from '../types/gantt';

/**
 * タスクの種類とハイパーリンクからCatppuccinアイコン名を解決する
 * @param task タスクオブジェクト
 * @param isOpen 開いているかどうか（フォルダ用）
 * @param isFolder フォルダ（子を持つ）かどうか
 * @returns アイコン名（拡張子なし）
 */
export function getTaskIconName(task: Task, isOpen?: boolean, isFolder?: boolean): string {
  // 1: task, 2: project, 3: MS (milestone), 4: 工程行
  // 工程行は工程を持つタスクなので、ふつうのタスクと同じくリンクの拡張子でアイコンを決める（開いてもフォルダにしない）
  const kind = Number(task.kind_task);

  if (kind === 2) {
    return isOpen ? 'folder_project_open' : 'folder_project';
  }

  if (isFolder && kind !== 4) {
    return isOpen ? 'folder_open' : 'folder';
  }

  const link = task.hyperlink || '';
  if (!link) {
    return 'file';
  }

  // リンクがある場合は拡張子をチェック
  const lowerLink = link.toLowerCase();

  if (lowerLink.includes('.excalidraw')) {
    return 'excalidraw';
  }
  
  if (lowerLink.endsWith('.md') || lowerLink.includes('obsidian://')) {
    return 'markdown';
  }
  if (lowerLink.endsWith('.pdf')) {
    return 'pdf';
  }
  if (lowerLink.endsWith('.py')) {
    return 'python';
  }
  if (lowerLink.endsWith('.js') || lowerLink.endsWith('.jsx')) {
    return 'javascript';
  }
  if (lowerLink.endsWith('.ts') || lowerLink.endsWith('.tsx')) {
    return 'typescript';
  }
  if (lowerLink.endsWith('.json')) {
    return 'json';
  }
  if (lowerLink.endsWith('.html')) {
    return 'html';
  }
  if (lowerLink.endsWith('.css')) {
    return 'css';
  }
  if (/\.(jpg|jpeg|png|gif|svg|webp|bmp)$/i.test(lowerLink)) {
    return 'image';
  }
  if (lowerLink.endsWith('.zip') || lowerLink.endsWith('.tar') || lowerLink.endsWith('.gz') || lowerLink.endsWith('.rar')) {
    return 'zip';
  }
  
  // デフォルトのリンクアイコン
  return 'url';
}
