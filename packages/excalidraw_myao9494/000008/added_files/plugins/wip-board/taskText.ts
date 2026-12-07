/**
 * タスク付箋の文字の読み書き
 *
 * 1 行目: 見出し（`#1301`、未登録は「未登録」）。プロジェクトが 2 つ以上なら `#1301 ・ 設計チーム` とプロジェクト名を付ける
 * 2 行目以降: 件名（複数行なら空白でつないで 1 行にする）
 * `待ち: ○○` の行: ペンディングの理由（Redmine の注記に書く。件名には含めない）
 * `期日: 12/10(木)` の行: 期日（Redmine の期日と行き来する。件名には含めない。日付の読み書きは dueDate.ts）
 */
export const UNREGISTERED_LABEL = '未登録';
export const REASON_PREFIX = '待ち: ';
export const DUE_PREFIX = '期日: ';

const HEADING = /^(#\d+(\s*・.*)?|未登録)$/;
const PROJECT_SEPARATOR = ' ・ ';
const REASON = /^待ち[:：]\s*(.*)$/;
const DUE = /^期日[:：]\s*(.*)$/;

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
  const body = (lines.length && HEADING.test(lines[0]) ? lines.slice(1) : lines).filter(Boolean);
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
) =>
  [
    taskHeading(redmineId, project),
    subject,
    ...(due ? [`${DUE_PREFIX}${due}`] : []),
    ...(reason ? [`${REASON_PREFIX}${reason}`] : []),
  ].join('\n');

/** 期日の行を書き換える（なければ件名の次 = 待ちの理由の前に足す。due が null なら消す）。ほかの行はそのまま */
export const setDueLine = (text: string, due: string | null) => {
  const lines = text.split('\n').filter((line) => !DUE.test(line.trim()));
  if (!due) return lines.join('\n');
  const reasonIndex = lines.findIndex((line) => REASON.test(line.trim()));
  const at = reasonIndex >= 0 ? reasonIndex : lines.length;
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
