/**
 * テキスト差分の行コメント（GitHub のプルリクエストのレビューと同じ形）。
 * 行にポインターを置くと出る「＋」で、その行の下に入力欄（LineCommentComposer）を開き、
 * 付けたコメントは行の下にスレッド（LineCommentThread）として並べる。各コメントは編集・解決／再開・削除できる。
 * 入力欄（LineCommentComposer）は画像の差分の上で付けるコメントにも使う（components/ImagePane.jsx）。
 * 行が変わって置けなくなったコメントは、差分の上に「行が変わったコメント」としてまとめる（OutdatedLineComments）。
 * 状態は App が持ち（localStorage）、ここでは表示と操作の受け渡しだけを行う。
 */
import React, { useEffect, useRef, useState } from "react";
import { Check, MessageSquare, Pencil, RotateCcw, Trash2 } from "lucide-react";
import { lineCommentLabel } from "../lib/reviewComments.js";

/** 入力欄。Ctrl/Cmd+Enter で確定、Esc で取り消す。 */
export function LineCommentComposer({ initialText = "", submitLabel = "コメント", placeholder = "この行へのコメント（Ctrl/Cmd+Enter で確定、Esc で取り消し）", onSubmit, onCancel }) {
  const [text, setText] = useState(initialText);
  const inputRef = useRef(null);
  useEffect(() => {
    inputRef.current?.focus();
  }, []);
  const canSubmit = text.trim().length > 0;
  return (
    <div className="line-comment-composer">
      <textarea
        ref={inputRef}
        value={text}
        placeholder={placeholder}
        onChange={(event) => setText(event.target.value)}
        onKeyDown={(event) => {
          if (event.key === "Escape") {
            event.preventDefault();
            event.stopPropagation();
            onCancel();
          } else if (event.key === "Enter" && (event.ctrlKey || event.metaKey) && canSubmit) {
            event.preventDefault();
            onSubmit(text.trim());
          }
        }}
      />
      <div className="line-comment-actions">
        <button type="button" className="btn btn-ghost" onClick={onCancel}>キャンセル</button>
        <button type="button" className="btn btn-primary" disabled={!canSubmit} onClick={() => onSubmit(text.trim())}>{submitLabel}</button>
      </div>
    </div>
  );
}

function LineCommentCard({ comment, readOnly, onUpdate, onDelete, withNumber = false }) {
  const [editing, setEditing] = useState(false);
  const resolved = comment.status === "resolved";
  if (editing) {
    return (
      <LineCommentComposer
        initialText={comment.text}
        submitLabel="保存"
        onCancel={() => setEditing(false)}
        onSubmit={(text) => {
          onUpdate(comment.id, { text });
          setEditing(false);
        }}
      />
    );
  }
  return (
    <article className={`line-comment ${resolved ? "resolved" : ""}`}>
      <header>
        <MessageSquare size={13} />
        <span className="line-comment-place">{lineCommentLabel(comment, { withNumber })}</span>
        {resolved && <span className="badge resolved-badge"><Check size={11} />解決済み</span>}
        {!readOnly && (
          <span className="line-comment-tools">
            <button type="button" className="btn btn-ghost btn-icon" title="編集" aria-label="コメントを編集" onClick={() => setEditing(true)}>
              <Pencil size={13} />
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-icon"
              title={resolved ? "未解決に戻す" : "解決済みにする"}
              aria-label={resolved ? "コメントを未解決に戻す" : "コメントを解決済みにする"}
              onClick={() => onUpdate(comment.id, { status: resolved ? "open" : "resolved" })}
            >
              {resolved ? <RotateCcw size={13} /> : <Check size={13} />}
            </button>
            <button
              type="button"
              className="btn btn-ghost btn-icon danger"
              title="削除"
              aria-label="コメントを削除"
              onClick={() => {
                if (window.confirm("このコメントを削除しますか？")) onDelete(comment.id);
              }}
            >
              <Trash2 size={13} />
            </button>
          </span>
        )}
      </header>
      <p>{comment.text}</p>
    </article>
  );
}

/** 行の下に置くスレッド（その行のコメントと、開いている入力欄）。差分の3列をまたいで置く。 */
export function LineCommentThread({ comments, composing, readOnly, onSubmit, onCancel, onUpdate, onDelete }) {
  return (
    <div className="line-comment-thread">
      {comments.map((comment) => (
        <LineCommentCard key={comment.id} comment={comment} readOnly={readOnly} onUpdate={onUpdate} onDelete={onDelete} />
      ))}
      {composing && <LineCommentComposer onSubmit={onSubmit} onCancel={onCancel} />}
    </div>
  );
}

/** 置ける行がなくなったコメント。編集でその行の内容を変えた・消したときに出る。 */
export function OutdatedLineComments({ comments, readOnly, onUpdate, onDelete }) {
  if (!comments.length) return null;
  return (
    <section className="line-comment-outdated" aria-label="行が変わったコメント">
      <strong>行が変わったコメント（{comments.length}）</strong>
      <span>コメントした行の内容が変わったため、差分の中に置けません。左はコメントしたときの行の内容です。</span>
      {comments.map((comment) => (
        <div key={comment.id} className="line-comment-outdated-item">
          <code title={comment.lineText}>{comment.lineText || "（空行）"}</code>
          <LineCommentCard comment={comment} readOnly={readOnly} onUpdate={onUpdate} onDelete={onDelete} withNumber />
        </div>
      ))}
    </section>
  );
}
