/**
 * タスク付箋の文字の読み書き
 *
 * 1 行目: 見出し（`#1301`、未登録は「未登録」）。プロジェクトが 2 つ以上なら `#1301 ・ 設計チーム` とプロジェクト名を付ける
 * 2 行目以降: 件名（複数行なら空白でつないで 1 行にする）
 * `待ち: ○○` の行: ペンディングの理由（Redmine の注記に書く。件名には含めない）
 * `期日: 12/10(木)` の行: 期日（Redmine の期日と行き来する。件名には含めない。日付の読み書きは dueDate.ts）
 * `[コメント 12/15 佐藤 花子]` と続く `> ` の行: Redmine の最新のコメント（同期のたびに Redmine から書き直す。
 *   書き戻さない。件名には含めない。いつも末尾に置く）
 */
import type { WipComment } from './types';

export const UNREGISTERED_LABEL = '未登録';
export const REASON_PREFIX = '待ち: ';
export const DUE_PREFIX = '期日: ';

const HEADING = /^(#\d+(\s*・.*)?|未登録)$/;
const PROJECT_SEPARATOR = ' ・ ';
const REASON = /^待ち[:：]\s*(.*)$/;
const DUE = /^期日[:：]\s*(.*)$/;
const COMMENT_HEAD = /^\[コメント .*\]$/;
const COMMENT_BODY = /^>( |$)/;
const isCommentLine = (line: string) => COMMENT_HEAD.test(line.trim()) || COMMENT_BODY.test(line.trim());
/** コメントの本文は最初の数行だけ、1 行は長ければ切る */
export const COMMENT_MAX_LINES = 3;
export const COMMENT_MAX_CHARS = 40;

const commentDate = (iso: string | null, today: string) => {
  if (!iso) return '';
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return '';
  const md = `${date.getMonth() + 1}/${date.getDate()}`;
  return String(date.getFullYear()) === today.slice(0, 4) ? md : `${date.getFullYear()}/${md}`;
};

/** 最新のコメントを付箋に書く行（見出し + 本文の最初の数行）。コメントがなければ空 */
export const commentLines = (comment: WipComment | null | undefined, today: string): string[] => {
  if (!comment || !comment.text.trim()) return [];
  const head = ['コメント', commentDate(comment.createdOn, today), comment.author].filter(Boolean).join(' ');
  const body = comment.text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
  const shown = body.slice(0, COMMENT_MAX_LINES).map((line) =>
    `> ${Array.from(line).length > COMMENT_MAX_CHARS ? `${Array.from(line).slice(0, COMMENT_MAX_CHARS).join('')}…` : line}`,
  );
  return [`[${head}]`, ...shown, ...(body.length > COMMENT_MAX_LINES ? ['> …'] : [])];
};

/** 付箋の文字の今のコメントの行 */
export const commentLinesOf = (text: string) => text.split('\n').filter(isCommentLine);

/** 付箋にコメントの見出しの行があるか */
export const hasCommentLines = (text: string) => text.split('\n').some((line) => COMMENT_HEAD.test(line.trim()));

/** コメントの行を書き直す（前の行を消して末尾に書く。空なら消すだけ） */
export const setCommentLines = (text: string, lines: readonly string[]) =>
  [...text.split('\n').filter((line) => !isCommentLine(line)), ...lines].join('\n');

/** 見出しの行（project はプロジェクト名。付けないなら null） */
export const taskHeading = (redmineId: number | null, project: string | null = null) =>
  redmineId ? `#${redmineId}${project ? `${PROJECT_SEPARATOR}${project}` : ''}` : UNREGISTERED_LABEL;

/** 1 行目が見出しならその行（なければ null） */
export const headingOf = (text: string) => {
  const first = text.split('\n')[0]?.trim() ?? '';
  return HEADING.test(first) ? first : null;
};

/** 件名・待ちの理由・期日の行の中身（期日の行がなければ due は undefined。日付として読むのは dueDate.ts の parseDue） */
export const parseTaskText = (text: string): { subject: string; reason: string; due?: string } => {
  const lines = text.split('\n').map((line) => line.trim());
  const body = (lines.length && HEADING.test(lines[0]) ? lines.slice(1) : lines).filter((line) => line && !isCommentLine(line));
  const reasonLine = body.find((line) => REASON.test(line));
  const dueLine = body.find((line) => DUE.test(line));
  return {
    subject: body.filter((line) => !REASON.test(line) && !DUE.test(line)).join(' ').trim(),
    reason: reasonLine ? (reasonLine.match(REASON)?.[1] ?? '').trim() : '',
    ...(dueLine !== undefined ? { due: (dueLine.match(DUE)?.[1] ?? '').trim() } : {}),
  };
};

/** 付箋の文字（due は書く形の期日 `12/10(木)`。なければ期日の行を作らない） */
export const formatTaskText = (
  redmineId: number | null,
  subject: string,
  reason = '',
  project: string | null = null,
  due: string | null = null,
  comment: readonly string[] = [],
) =>
  [
    taskHeading(redmineId, project),
    subject,
    ...(due ? [`${DUE_PREFIX}${due}`] : []),
    ...(reason ? [`${REASON_PREFIX}${reason}`] : []),
    ...comment,
  ].join('\n');

/** 期日の行を書き換える（なければ件名の次 = 待ちの理由の前に足す。due が null なら消す）。ほかの行はそのまま */
export const setDueLine = (text: string, due: string | null) => {
  const lines = text.split('\n').filter((line) => !DUE.test(line.trim()));
  if (!due) return lines.join('\n');
  // 待ちの理由の前（なければコメントの行の前 = 末尾）
  const reasonIndex = lines.findIndex((line) => REASON.test(line.trim()));
  const commentIndex = lines.findIndex(isCommentLine);
  const at = reasonIndex >= 0 ? reasonIndex : commentIndex >= 0 ? commentIndex : lines.length;
  return [...lines.slice(0, at), `${DUE_PREFIX}${due}`, ...lines.slice(at)].join('\n');
};

/** 見出しの行を heading に差し替える（見出しがなければ先頭に足す）。件名の改行はそのまま残す */
export const setHeadingLine = (text: string, heading: string) => {
  const lines = text.split('\n');
  return (headingOf(text) !== null ? [heading, ...lines.slice(1)] : [heading, ...lines]).join('\n');
};

/** 見出しの行だけを差し替える（プロジェクト名は付けない） */
export const replaceHeading = (text: string, redmineId: number | null) => setHeadingLine(text, taskHeading(redmineId));

/** 付箋の文字要素から、利用者が書いた元の文字を取る（Excalidraw が折り返しで入れた改行を含まない方） */
export const sourceTextOf = (text: { originalText?: string; text?: string } | undefined) => text?.originalText ?? text?.text ?? '';
