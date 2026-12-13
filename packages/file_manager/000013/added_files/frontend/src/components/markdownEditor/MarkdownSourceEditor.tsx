/**
 * Markdown エディタの編集欄（行番号・色分け付き）
 * - 透明な文字のテキストエリアの後ろに、色分けした同じ文字（utils/markdownSourceHighlight.ts）を重ねる。
 *   入力・日本語変換・選択・元に戻す（Cmd/Ctrl+Z）はテキストエリアのまま使える（FileEditorModal と同じ方式）
 * - 重ねた文字とテキストエリアは、字体・大きさ・余白・折り返しを同じにして位置を揃える。
 *   色分けで変えるのは色と背景だけ（幅が変わるとカーソルがずれる）
 * - 行番号は左の余白に CSS で出す（行が折り返すと、その行の先頭にだけ出る）
 * - スクロールはテキストエリアに合わせて、重ねた側も動かす
 * - 検索の該当箇所（matches）を重ねた側に色で出す。今の該当（activeMatchIndex）は濃い色
 * - とても大きな文書（PLAIN_TEXT_LIMIT 文字を超える）は、入力が重くならないよう色分けせず普通のテキストエリアにする
 * - overlayRef の各行（.md-src-line）の位置は、スクロール同期・目次・検索の移動で行の高さとして使う
 */
import { useLayoutEffect, useMemo, type CSSProperties, type RefObject } from "react";
import { renderMarkdownSourceLines } from "../../utils/markdownSourceHighlight";
import type { TextMatch } from "../../utils/markdownSearch";

const PLAIN_TEXT_LIMIT = 300_000;

interface MarkdownSourceEditorProps {
  textareaRef: RefObject<HTMLTextAreaElement | null>;
  overlayRef: RefObject<HTMLDivElement | null>;
  value: string;
  onChange: (value: string) => void;
  onScroll: () => void;
  matches: TextMatch[];
  activeMatchIndex: number;
}

export function MarkdownSourceEditor({
  textareaRef,
  overlayRef,
  value,
  onChange,
  onScroll,
  matches,
  activeMatchIndex,
}: MarkdownSourceEditorProps) {
  const plain = value.length > PLAIN_TEXT_LIMIT;
  // 同じ内容なら同じオブジェクトにする（新しいオブジェクトだと、再描画のたびに innerHTML を入れ直してしまう）
  const innerHtml = useMemo(
    () => ({ __html: plain ? "" : renderMarkdownSourceLines(value, matches, activeMatchIndex) }),
    [plain, value, matches, activeMatchIndex],
  );

  // 行番号の桁数に合わせて左の余白を決める（最低2桁分）
  const digits = Math.max(2, String(value.split("\n").length).length);
  const style = { "--md-gutter-digits": digits } as CSSProperties;

  const syncOverlayScroll = () => {
    const textarea = textareaRef.current;
    const overlay = overlayRef.current;
    if (textarea && overlay) overlay.scrollTop = textarea.scrollTop;
  };

  // 内容が変わって高さが変わったとき（末尾の削除などでテキストエリアのスクロールが戻ったとき）も揃える
  useLayoutEffect(syncOverlayScroll);

  return (
    <div className={`md-src-editor${plain ? " md-src-plain" : ""}`} style={style}>
      {!plain && (
        <div
          ref={overlayRef}
          className="md-src-overlay"
          aria-hidden="true"
          dangerouslySetInnerHTML={innerHtml}
        />
      )}
      <textarea
        ref={textareaRef}
        className="markdown-editor-textarea md-src-textarea"
        value={value}
        onChange={(event) => onChange(event.target.value)}
        onScroll={() => {
          syncOverlayScroll();
          onScroll();
        }}
        spellCheck={false}
      />
    </div>
  );
}

