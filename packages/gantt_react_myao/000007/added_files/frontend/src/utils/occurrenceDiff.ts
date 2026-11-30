/**
 * 差分比較（DiffViewer）の、親子の関係（オカレンス）の差分。
 *
 * - エクスポートの ZIP にある gantt_occurrences_*.csv を読む（CSV 1つだけを選んだときや、
 *   親子の関係のファイルがない古い ZIP では比べない）。
 * - 親と子の組み合わせで突き合わせ、今だけにあるもの（追加）・ファイルだけにあるもの（削除）・
 *   番号（find_no）かメモ（note）が違うもの（変更）を返す。並び順と「主の親」の違いは比べない
 *   （主の親が変わったことはタスクの「親タスク」の差分に出る）。
 */
import JSZip from 'jszip';
import type { Occurrence } from '../types/gantt';
import { parseCSVRecords } from './diffUtils';

export type OccurrenceField = 'find_no' | 'note';

export interface OccurrenceDiff {
  type: 'added' | 'deleted' | 'modified';
  parentId: number;
  childId: number;
  /** 今の値（削除ならファイルの値） */
  current: Occurrence;
  /** ファイルの値（変更のときだけ） */
  original?: Occurrence;
  changes: OccurrenceField[];
}

export const OCCURRENCE_FIELD_LABELS: Record<OccurrenceField, string> = { find_no: '番号', note: 'メモ' };

const blankToNull = (value: string | undefined) => (value ?? '').trim() || null;

/** gantt_occurrences.csv の中身を読む（id・parent_id・child_id が数でない行は飛ばす） */
export function parseCSVToOccurrences(csvText: string): Occurrence[] {
  const text = (csvText.charCodeAt(0) === 0xfeff ? csvText.slice(1) : csvText).replace(/\r\n?/g, '\n');
  const records = parseCSVRecords(text);
  if (records.length < 2) return [];
  const headers = records[0].map((header) => header.trim());
  const occurrences: Occurrence[] = [];
  for (const values of records.slice(1)) {
    const row = Object.fromEntries(headers.map((header, index) => [header, values[index] ?? '']));
    const id = Number.parseInt(row.id, 10);
    const parentId = Number.parseInt(row.parent_id, 10);
    const childId = Number.parseInt(row.child_id, 10);
    if ([id, parentId, childId].some(Number.isNaN)) continue;
    occurrences.push({
      id,
      parent_id: parentId,
      child_id: childId,
      sortorder: Number.parseInt(row.sortorder, 10) || 0,
      find_no: blankToNull(row.find_no),
      note: blankToNull(row.note),
      is_primary: ['1', 'true', 'True'].includes((row.is_primary ?? '').trim()),
    });
  }
  return occurrences;
}

/** ファイル（ZIP）から親子の関係を読む。CSV や、親子の関係のファイルがない ZIP なら null */
export async function parseFileToOccurrences(file: File): Promise<Occurrence[] | null> {
  if (!file.name.toLowerCase().endsWith('.zip')) return null;
  const zip = await JSZip.loadAsync(await file.arrayBuffer());
  const path = Object.keys(zip.files).find((name) => /occurrence[^/]*\.csv$/i.test(name));
  const entry = path ? zip.file(path) : null;
  return entry ? parseCSVToOccurrences(await entry.async('text')) : null;
}

/** 今の親子の関係と、ファイルの親子の関係を比べる */
export function compareOccurrences(current: readonly Occurrence[], file: readonly Occurrence[]): OccurrenceDiff[] {
  const keyOf = (occurrence: Occurrence) => `${occurrence.parent_id}>${occurrence.child_id}`;
  const fileByKey = new Map(file.map((occurrence) => [keyOf(occurrence), occurrence]));
  const currentKeys = new Set(current.map(keyOf));
  const diffs: OccurrenceDiff[] = [];

  for (const occurrence of current) {
    const original = fileByKey.get(keyOf(occurrence));
    const base = { parentId: occurrence.parent_id, childId: occurrence.child_id, current: occurrence };
    if (!original) {
      diffs.push({ ...base, type: 'added', changes: [] });
      continue;
    }
    const changes = (['find_no', 'note'] as const).filter(
      (field) => (occurrence[field] ?? null) !== (original[field] ?? null),
    );
    if (changes.length > 0) diffs.push({ ...base, type: 'modified', original, changes });
  }
  for (const occurrence of file) {
    if (!currentKeys.has(keyOf(occurrence))) {
      diffs.push({ type: 'deleted', parentId: occurrence.parent_id, childId: occurrence.child_id, current: occurrence, changes: [] });
    }
  }
  const order = { added: 0, deleted: 1, modified: 2 };
  return diffs.sort((a, b) => order[a.type] - order[b.type] || a.parentId - b.parentId || a.childId - b.childId);
}
