import type {
  CsvDiffExample,
  CsvDiffSection,
  ObsidianCsvSyncSummary,
  ObsidianCsvSyncSummaryNotFound,
} from '../../types/gantt';
import { useModal } from '../../hooks/useModal';
import './Header.css';

interface CsvSyncSummaryModalProps {
  summary: ObsidianCsvSyncSummary | ObsidianCsvSyncSummaryNotFound | null;
  error: string | null;
  onClose: () => void;
}

function renderExamples(title: string, examples: CsvDiffExample[]) {
  if (examples.length === 0) return null;

  return (
    <div className="csv-summary-examples">
      <div className="csv-summary-subtitle">{title}</div>
      <ul className="csv-summary-example-list">
        {examples.map((example) => (
          <li key={`${title}-${example.id}`}>
            <strong>{example.label}</strong>
            <span className="csv-summary-example-id">ID: {example.id}</span>
            {example.changed_fields.length > 0 && (
              <span className="csv-summary-example-fields">
                変更: {example.changed_fields.join(', ')}
              </span>
            )}
          </li>
        ))}
      </ul>
    </div>
  );
}

function renderSection(title: string, section: CsvDiffSection) {
  return (
    <section className="csv-summary-section">
      <h3>{title}</h3>
      <div className="csv-summary-counts">
        <span>追加 {section.added_count}</span>
        <span>削除 {section.deleted_count}</span>
        <span>変更 {section.modified_count}</span>
        <span>変更なし {section.unchanged_count}</span>
      </div>
      {renderExamples('追加', section.added_examples)}
      {renderExamples('削除', section.deleted_examples)}
      {renderExamples('変更', section.modified_examples)}
    </section>
  );
}

function getStatusLabel(status: ObsidianCsvSyncSummary['status']) {
  switch (status) {
    case 'initial_save':
      return '初回保存';
    case 'updated':
      return '差分ありで保存';
    case 'unchanged':
      return '差分なし';
    default:
      return status;
  }
}

export function CsvSyncSummaryModal({
  summary,
  error,
  onClose,
}: CsvSyncSummaryModalProps) {
  const modal = useModal(onClose, { label: 'Obsidian CSV差分サマリ' });
  return (
    <div className="csv-summary-overlay" {...modal.overlayProps}>
      <div className="csv-summary-modal" {...modal.dialogProps}>
        <div className="csv-summary-header">
          <h2>Obsidian CSV差分サマリ</h2>
          <button className="close-btn" aria-label="閉じる" onClick={onClose}>✕</button>
        </div>

        {error && <div className="csv-summary-error">{error}</div>}

        {!error && summary?.exists === false && (
          <div className="csv-summary-empty">
            <p>まだ差分サマリは保存されていません。</p>
            <p>保存先: {summary.output_dir}</p>
          </div>
        )}

        {!error && summary?.exists && (
          <div className="csv-summary-body">
            <div className="csv-summary-meta">
              <div>状態: {getStatusLabel(summary.status)}</div>
              <div>最終チェック: {summary.checked_at}</div>
              <div>最終保存: {summary.saved_at || '-'}</div>
              <div>保存先: {summary.output_dir}</div>
              <div>履歴件数: {summary.history.length}</div>
            </div>
            {renderSection('Tasks', summary.tasks)}
            {renderSection('Links', summary.links)}
            {summary.occurrences && renderSection('親子の関係（Occurrences）', summary.occurrences)}
          </div>
        )}
      </div>
    </div>
  );
}
