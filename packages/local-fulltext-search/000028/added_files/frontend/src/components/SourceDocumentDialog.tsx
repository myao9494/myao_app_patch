/**
 * 追加の検索対象で開いた文書（メール・OneNote のページ）を出す画面。
 * 題名・詳しい情報（差出人・場所・ID など）・本文を出す。リンクがあれば外のアプリ（OneNote）で開ける。
 */
import type { UseSearchSourcesResult } from "../hooks/useSearchSources";

type SourceDocumentDialogProps = {
  searchSources: UseSearchSourcesResult;
};

function openLinkLabel(url: string, sourceLabel: string): string {
  return url.startsWith("onenote:") ? "OneNote で開く" : `${sourceLabel} で開く`;
}

export function SourceDocumentDialog({ searchSources }: SourceDocumentDialogProps) {
  const { openedDocument, closeSourceDocument } = searchSources;
  if (!openedDocument) {
    return null;
  }
  const { document } = openedDocument;
  return (
    <div className="rule-add-modal-backdrop" onClick={closeSourceDocument}>
      <div
        className="rule-add-modal source-document-dialog"
        role="dialog"
        aria-modal="true"
        aria-label={`${openedDocument.sourceLabel} の内容`}
        onClick={(event) => event.stopPropagation()}
      >
        <h2>{document?.title || openedDocument.sourceLabel}</h2>
        {openedDocument.status === "loading" ? <p>読み込み中...</p> : null}
        {openedDocument.status === "error" ? <p className="source-results-error">{openedDocument.error}</p> : null}
        {document?.detail ? <pre className="source-document-detail">{document.detail}</pre> : null}
        {document ? <pre className="source-document-body">{document.body}</pre> : null}
        <div className="rule-add-modal-actions">
          {document?.url ? (
            <a className="secondary-button" href={document.url} target="_blank" rel="noreferrer">
              {openLinkLabel(document.url, openedDocument.sourceLabel)}
            </a>
          ) : null}
          <button className="secondary-button" onClick={closeSourceDocument} type="button">
            閉じる
          </button>
        </div>
      </div>
    </div>
  );
}
