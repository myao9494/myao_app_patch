/**
 * タスクのハイパーリンク操作。
 * - Obsidianノートの作成（既にあれば再利用）とリンク設定、そのノートを開く。リンクに Vault のノート（.md）が
 *   入っていれば、新しく作らずにそのノートをつなぐ（ファイル名に【ID】を付ける。バックエンドの _ensure_note）
 * - 編集画面でリンクにノートを入れたときの、同じつなぎ（開かない）
 * - ハイパーリンクを開く（Obsidianノートはリネーム・移動されていても、タスクIDで探し直してから開く）
 * 処理中の多重実行は無視する。
 */
import { useCallback, useRef } from 'react';
import { createObsidianNote, resolveTaskLink } from '../../services/api';
import { formatHyperlink, isObsidianLink } from '../../utils/hyperlinks';
import { notify } from '../../utils/dialogs';

type TaskIdLike = number | string;

/** リンクがノート（.md のパス・file:// の URL か、Obsidian の URL）か */
export function isNoteLink(link: string): boolean {
  const trimmed = link.trim().replace(/^["']|["']$/g, '');
  if (/^obsidian:\/\//i.test(trimmed)) return true;
  if (/^https?:\/\//i.test(trimmed)) return false;
  return /\.md$/i.test(trimmed);
}

interface UseTaskHyperlinksOptions {
  obsidianHome: string;
  /** gantt 上のタスクの項目を書き換える（保存は gantt のイベント経由で行われる） */
  updateTaskFields: (taskId: TaskIdLike, fields: Record<string, unknown>) => void;
}

export function useTaskHyperlinks({ obsidianHome, updateTaskFields }: UseTaskHyperlinksOptions) {
  const isCreatingObsidianRef = useRef(false);
  const isResolvingHyperlinkRef = useRef(false);

  /** タスクのObsidianノートを作成（リンクのノートがあれば、それをつなぐ）してリンクする。つないだリンクを返す */
  const ensureNote = useCallback(async (taskId: number): Promise<string | null> => {
    if (isCreatingObsidianRef.current) return null;
    isCreatingObsidianRef.current = true;
    try {
      const response = await createObsidianNote(taskId, obsidianHome);
      if (!response.success || !response.data) {
        console.error('Failed to create Obsidian note:', response.error);
        notify(`ファイル作成に失敗しました: ${response.error}`, 'error');
        return null;
      }
      const hyperlink = response.data.hyperlink;
      updateTaskFields(taskId, { hyperlink });
      return hyperlink || null;
    } catch (error) {
      console.error(error);
      notify('Obsidianノートの作成でエラーが発生しました', 'error');
      return null;
    } finally {
      isCreatingObsidianRef.current = false;
    }
  }, [obsidianHome, updateTaskFields]);

  // タスクのObsidianノートを作成（既にあれば再利用）してリンクし、そのノートを開く（O キー）
  const handleCreateObsidianNote = useCallback(async (taskId: number) => {
    const hyperlink = await ensureNote(taskId);
    if (hyperlink) window.open(formatHyperlink(hyperlink), '_blank');
  }, [ensureNote]);

  // リンクに入れたノートを、O キーと同じようにつなぐ（開かない。ファイル名に【ID】が付いたら知らせる）
  const linkObsidianNote = useCallback(async (taskId: number) => {
    const hyperlink = await ensureNote(taskId);
    if (hyperlink) notify(`Obsidian のノートとつなぎました: ${hyperlink.split(/[\\/]/).pop()}`, 'success');
  }, [ensureNote]);

  /**
   * タスクのハイパーリンクを開く。
   * Obsidianノートは、リネーム・移動されていてもタスクIDで探し直してから開く。
   * 開いたリンク（探し直したら、その後のリンク）を返す。開けなかったら null。
   */
  const openHyperlink = useCallback(async (taskId: number, hyperlink: string): Promise<string | null> => {
    if (!hyperlink) return null;

    if (!isObsidianLink(hyperlink, obsidianHome)) {
      window.open(formatHyperlink(hyperlink), '_blank');
      return hyperlink;
    }

    if (isResolvingHyperlinkRef.current) return null;
    isResolvingHyperlinkRef.current = true;

    try {
      const response = await resolveTaskLink(taskId, obsidianHome);
      if (!response.success || !response.data?.hyperlink) {
        notify(response.error || 'Obsidianリンクの再解決に失敗しました', 'error');
        return null;
      }

      const resolvedHyperlink = response.data.hyperlink;
      if (response.data.updated) {
        updateTaskFields(taskId, { hyperlink: resolvedHyperlink });
      }
      window.open(formatHyperlink(resolvedHyperlink), '_blank');
      return resolvedHyperlink;
    } catch (error) {
      console.error(error);
      notify('Obsidianリンクを開けませんでした', 'error');
      return null;
    } finally {
      isResolvingHyperlinkRef.current = false;
    }
  }, [obsidianHome, updateTaskFields]);

  return { createObsidianNote: handleCreateObsidianNote, linkObsidianNote, openHyperlink };
}
