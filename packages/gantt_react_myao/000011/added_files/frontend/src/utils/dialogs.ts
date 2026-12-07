/**
 * 確認・入力・お知らせを、ブラウザー標準のダイアログ（confirm / prompt / alert）ではなく、画面の中に出す。
 *
 * - showConfirm / showPrompt: 画面の中のモーダルで聞き、答えを Promise で返す
 * - notify: 画面の右下に、数秒で消えるお知らせを出す（完了・エラー）
 *
 * 表示は App に1つだけ置く DialogHost が受け持つ。DialogHost がないとき（部品だけのテストなど）は、
 * ブラウザー標準のダイアログで代わりに聞く。
 */

export type NoticeKind = 'success' | 'error' | 'info';

/** お知らせに付けるボタン（押すと onClick を呼び、お知らせを消す） */
export interface NoticeAction {
  label: string;
  onClick: () => void;
}

export interface Notice {
  id: number;
  kind: NoticeKind;
  message: string;
  action?: NoticeAction;
}

export interface ConfirmOptions {
  /** OK ボタンの文字（既定は「OK」） */
  okLabel?: string;
  /** 削除などの取り消せない操作（OK ボタンを赤くする） */
  danger?: boolean;
}

export type DialogRequest =
  | ({ id: number; kind: 'confirm'; message: string; resolve: (ok: boolean) => void } & ConfirmOptions)
  | { id: number; kind: 'prompt'; message: string; defaultValue: string; resolve: (value: string | null) => void };

export interface DialogHostHandlers {
  openDialog: (request: DialogRequest) => void;
  pushNotice: (notice: Notice) => void;
}

let host: DialogHostHandlers | null = null;
let nextId = 1;

/** DialogHost が表示を受け持つ。戻り値で解除する */
export function registerDialogHost(handlers: DialogHostHandlers): () => void {
  host = handlers;
  return () => {
    if (host === handlers) host = null;
  };
}

/** はい / いいえを聞く。OK なら true */
export function showConfirm(message: string, options: ConfirmOptions = {}): Promise<boolean> {
  const current = host;
  if (!current) return Promise.resolve(window.confirm(message));
  return new Promise((resolve) => current.openDialog({ id: nextId++, kind: 'confirm', message, ...options, resolve }));
}

/** 文字を入れてもらう。キャンセルなら null */
export function showPrompt(message: string, defaultValue = ''): Promise<string | null> {
  const current = host;
  if (!current) return Promise.resolve(window.prompt(message, defaultValue));
  return new Promise((resolve) => current.openDialog({ id: nextId++, kind: 'prompt', message, defaultValue, resolve }));
}

/** 画面の右下にお知らせを出す（数秒で消える。エラーは長めに出す）。action を渡すとボタンを付ける */
export function notify(message: string, kind: NoticeKind = 'info', action?: NoticeAction): void {
  const current = host;
  if (!current) {
    window.alert(message);
    return;
  }
  current.pushNotice({ id: nextId++, kind, message, ...(action ? { action } : {}) });
}
