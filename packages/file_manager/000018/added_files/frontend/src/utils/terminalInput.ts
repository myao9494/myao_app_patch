/**
 * サーバーターミナル（xterm.js）の入力処理ヘルパー
 * - Tab キーでブラウザのフォーカスが移動しないようにする判定
 * - ローカルエコー（Windows のパイプ実装でエコーが返らない場合）用の変換
 * - 入力中の1行の追跡と、行の置き換え用エスケープシーケンスの生成
 * - 再接続待ち時間（指数バックオフ、最大5秒）
 * - Git ボタンのコマンド、文字の大きさの記憶、ブラウザに任せるコピー・貼り付けキーの判定、複数行の貼り付けの分割
 */
export function shouldPreventTerminalTabFocus(event: KeyboardEvent): boolean {
  return event.key === "Tab" && !event.altKey && !event.ctrlKey && !event.metaKey;
}

export function applyLocalTerminalEcho(data: string): string {
  if (data === "\r") {
    return "\r\n";
  }
  if (data === "\u007F") {
    return "\b \b";
  }
  return data;
}

export function updateTrackedTerminalInput(currentLine: string, data: string): string {
  if (data === "\r") {
    return "";
  }
  if (data === "\u007F") {
    return currentLine.slice(0, -1);
  }
  if (data === "\t") {
    return currentLine;
  }
  if (data.startsWith("\u001B")) {
    return currentLine;
  }
  return `${currentLine}${data}`;
}

export function buildLocalLineReplacement(currentLine: string, nextLine: string, cursorIndex: number): string {
  const eraseCurrentLine = "\b \b".repeat(currentLine.length);
  const moveCursorLeft = nextLine.length > cursorIndex ? `\u001B[${nextLine.length - cursorIndex}D` : "";
  return `${eraseCurrentLine}${nextLine}${moveCursorLeft}`;
}

export function isPrintableTerminalInput(data: string): boolean {
  return data.length > 0 && !data.includes("\r") && !data.includes("\u007F") && !data.startsWith("\u001B");
}

export function getTerminalReconnectDelay(attempt: number): number {
  return Math.min(500 * (2 ** Math.max(0, attempt)), 5_000);
}

// 色はこのコマンドにだけ付ける（設定で常に付けると、手で打った `git diff > a.patch` に色の制御文字が混ざる）
const GIT_PREFIX = "git --no-pager -c color.ui=always -c core.quotepath=false";

/** Git ボタン（リポジトリを変えないコマンドだけ） */
export const GIT_QUICK_COMMANDS = [
  { label: "Status", title: "変更のあるファイルを表示（git status）", command: `${GIT_PREFIX} status -sb` },
  { label: "Diff", title: "まだ add していない変更を表示（git diff）", command: `${GIT_PREFIX} diff` },
  { label: "Log", title: "最近の20件の履歴を表示（git log）", command: `${GIT_PREFIX} log --oneline --graph --decorate -20` },
] as const;

/** PTY のシェルで、入力中の行を消してからコマンドを実行する文字列（Windows は Esc、それ以外は Ctrl+U で行が消える） */
export function buildPtyCommand(command: string, shell: string): string {
  const clearLine = shell === "cmd" || shell === "PowerShell" ? "\u001B" : "\u0015";
  return `${clearLine}${command}\r`;
}

const FONT_SIZE_KEY = "serverTerminal.fontSize";
const DEFAULT_FONT_SIZE = 13;
export const MIN_TERMINAL_FONT_SIZE = 9;
export const MAX_TERMINAL_FONT_SIZE = 24;

export function loadTerminalFontSize(): number {
  const saved = Number(localStorage.getItem(FONT_SIZE_KEY));
  return Number.isInteger(saved) && saved >= MIN_TERMINAL_FONT_SIZE && saved <= MAX_TERMINAL_FONT_SIZE
    ? saved
    : DEFAULT_FONT_SIZE;
}

export function saveTerminalFontSize(size: number): void {
  localStorage.setItem(FONT_SIZE_KEY, String(size));
}

/**
 * Windows / Linux の Ctrl+C（文字を選択中）・Ctrl+V を、シェルへ送らずブラウザのコピー・貼り付けに任せるかを返す。
 * Mac は Cmd+C / Cmd+V があるので、Ctrl+C は選択中でも中断のままにする。
 */
export function getBrowserClipboardAction(
  event: KeyboardEvent,
  hasSelection: boolean,
  platform: string,
): "copy" | "paste" | null {
  if (event.type !== "keydown" || !event.ctrlKey || event.altKey || event.metaKey || event.shiftKey) return null;
  if (platform.startsWith("Mac")) return null;
  const key = event.key.toLowerCase();
  if (key === "c" && hasSelection) return "copy";
  return key === "v" ? "paste" : null;
}

/** 貼り付けた文字を、順に実行する行と、Enter を待って残す最後の行に分ける（末尾の改行だけでは実行しない） */
export function splitPastedLines(data: string): { run: string[]; rest: string } {
  const lines = data.replace(/\r\n?|\n/g, "\r").replace(/\r+$/, "").split("\r");
  return { run: lines.slice(0, -1), rest: lines[lines.length - 1] };
}
