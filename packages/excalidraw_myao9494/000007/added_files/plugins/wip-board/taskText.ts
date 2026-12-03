/**
 * タスク付箋の文字の読み書き
 *
 * 1 行目: 見出し（`#1301`、未登録は「未登録」）
 * 2 行目以降: 件名（複数行なら空白でつないで 1 行にする）
 * `待ち: ○○` の行: ペンディングの理由（Redmine の注記に書く。件名には含めない）
 */
export const UNREGISTERED_LABEL = '未登録';
export const REASON_PREFIX = '待ち: ';

const HEADING = /^(#\d+|未登録)$/;
const REASON = /^待ち[:：]\s*(.*)$/;

export const taskHeading = (redmineId: number | null) => (redmineId ? `#${redmineId}` : UNREGISTERED_LABEL);

export const parseTaskText = (text: string): { subject: string; reason: string } => {
  const lines = text.split('\n').map((line) => line.trim());
  const body = (lines.length && HEADING.test(lines[0]) ? lines.slice(1) : lines).filter(Boolean);
  const reasonLine = body.find((line) => REASON.test(line));
  return {
    subject: body.filter((line) => !REASON.test(line)).join(' ').trim(),
    reason: reasonLine ? (reasonLine.match(REASON)?.[1] ?? '').trim() : '',
  };
};

export const formatTaskText = (redmineId: number | null, subject: string, reason = '') =>
  [taskHeading(redmineId), subject, ...(reason ? [`${REASON_PREFIX}${reason}`] : [])].join('\n');

/** 見出しの行だけを差し替える（見出しがなければ先頭に足す）。件名の改行はそのまま残す */
export const replaceHeading = (text: string, redmineId: number | null) => {
  const lines = text.split('\n');
  return (HEADING.test(lines[0]?.trim() ?? '') ? [taskHeading(redmineId), ...lines.slice(1)] : [taskHeading(redmineId), ...lines]).join('\n');
};

/** 付箋の文字要素から、利用者が書いた元の文字を取る（Excalidraw が折り返しで入れた改行を含まない方） */
export const sourceTextOf = (text: { originalText?: string; text?: string } | undefined) => text?.originalText ?? text?.text ?? '';
