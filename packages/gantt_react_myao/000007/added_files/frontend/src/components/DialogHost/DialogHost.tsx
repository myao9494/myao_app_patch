/**
 * 画面の中の確認・入力ダイアログと、右下のお知らせ（utils/dialogs.ts の表示）。App に1つだけ置く。
 * - ダイアログは来た順に1つずつ出す。Enter で OK、Esc・背景のクリックでキャンセル
 * - お知らせは数秒で消える（エラーは長め）。× で先に消せる
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import { registerDialogHost, type DialogRequest, type Notice } from '../../utils/dialogs';
import '../Header/Header.css';
import './DialogHost.css';
import { isPlainEnter } from '../../utils/ime';

/** お知らせを出しておく時間（ms） */
const NOTICE_DURATION_MS = { success: 3000, info: 4000, error: 8000 } as const;

export function DialogHost() {
  const [dialogs, setDialogs] = useState<DialogRequest[]>([]);
  const [notices, setNotices] = useState<Notice[]>([]);
  const timersRef = useRef(new Map<number, number>());

  const dismissNotice = useCallback((id: number) => {
    window.clearTimeout(timersRef.current.get(id));
    timersRef.current.delete(id);
    setNotices((prev) => prev.filter((notice) => notice.id !== id));
  }, []);

  useEffect(() => {
    const timers = timersRef.current;
    const unregister = registerDialogHost({
      openDialog: (request) => setDialogs((prev) => [...prev, request]),
      pushNotice: (notice) => {
        setNotices((prev) => [...prev, notice]);
        timers.set(notice.id, window.setTimeout(() => dismissNotice(notice.id), NOTICE_DURATION_MS[notice.kind]));
      },
    });
    return () => {
      unregister();
      for (const timer of timers.values()) window.clearTimeout(timer);
      timers.clear();
    };
  }, [dismissNotice]);

  const current = dialogs[0];
  const close = (answer: boolean | string | null) => {
    if (!current) return;
    if (current.kind === 'confirm') current.resolve(answer === true);
    else current.resolve(typeof answer === 'string' ? answer : null);
    setDialogs((prev) => prev.slice(1));
  };

  return (
    <>
      {current && <DialogView key={current.id} request={current} onClose={close} />}
      {notices.length > 0 && (
        <div className="app-notices" role="status" aria-live="polite">
          {notices.map((notice) => (
            <div key={notice.id} className={`app-notice ${notice.kind}`}>
              <span className="app-notice-message">{notice.message}</span>
              <button type="button" className="app-notice-close" aria-label="閉じる" onClick={() => dismissNotice(notice.id)}>
                ✕
              </button>
            </div>
          ))}
        </div>
      )}
    </>
  );
}

function DialogView({ request, onClose }: { request: DialogRequest; onClose: (answer: boolean | string | null) => void }) {
  const [value, setValue] = useState(request.kind === 'prompt' ? request.defaultValue : '');
  const okRef = useRef<HTMLButtonElement>(null);
  const inputRef = useRef<HTMLInputElement>(null);

  useEffect(() => {
    if (request.kind === 'prompt') {
      inputRef.current?.focus();
      inputRef.current?.select();
    } else {
      okRef.current?.focus();
    }
  }, [request.kind]);

  const ok = () => onClose(request.kind === 'prompt' ? value : true);
  const cancel = () => onClose(request.kind === 'prompt' ? null : false);
  const handleKeyDown = (event: React.KeyboardEvent) => {
    // ガントチャートのショートカットへ渡さない
    event.stopPropagation();
    if (event.key === 'Escape') {
      event.preventDefault();
      cancel();
    } else if (isPlainEnter(event)) {
      event.preventDefault();
      ok();
    }
  };
  const danger = request.kind === 'confirm' && request.danger;
  const okLabel = request.kind === 'confirm' ? (request.okLabel ?? 'OK') : 'OK';

  return (
    <div className="settings-modal-overlay app-dialog-overlay" onClick={cancel}>
      <div
        className="settings-modal app-dialog"
        role={request.kind === 'confirm' ? 'alertdialog' : 'dialog'}
        aria-modal="true"
        aria-label={request.kind === 'confirm' ? '確認' : '入力'}
        onClick={(event) => event.stopPropagation()}
        onKeyDown={handleKeyDown}
      >
        <div className="settings-modal-body">
          {request.kind === 'prompt' ? (
            <div className="settings-field">
              <label htmlFor={`app-dialog-input-${request.id}`}>{request.message}</label>
              <input
                id={`app-dialog-input-${request.id}`}
                ref={inputRef}
                value={value}
                onChange={(event) => setValue(event.target.value)}
              />
            </div>
          ) : (
            <p className="app-dialog-message">{request.message}</p>
          )}
        </div>
        <div className="settings-modal-footer">
          <button type="button" className="btn" onClick={cancel}>キャンセル</button>
          <button type="button" ref={okRef} className={`btn primary${danger ? ' danger' : ''}`} onClick={ok}>
            {okLabel}
          </button>
        </div>
      </div>
    </div>
  );
}
