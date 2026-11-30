/**
 * 差分比較の、親子の関係（オカレンス）の差分のテスト
 **/
import JSZip from 'jszip';
import { describe, expect, it } from 'vitest';
import type { Occurrence } from '../../types/gantt';
import { compareOccurrences, parseCSVToOccurrences, parseFileToOccurrences } from '../occurrenceDiff';

const CSV = '﻿id,parent_id,child_id,sortorder,find_no,note,is_primary\r\n'
  + '1,10,20,0,A-1,,1\r\n'
  + '2,11,20,3,,"改行の\r\nあるメモ",0\r\n'
  + 'x,11,21,0,,,0\r\n';

function occurrence(id: number, parentId: number, childId: number, overrides: Partial<Occurrence> = {}): Occurrence {
  return { id, parent_id: parentId, child_id: childId, sortorder: 0, find_no: null, note: null, is_primary: false, ...overrides };
}

describe('parseCSVToOccurrences', () => {
  it('BOM と CRLF を除いて読み、数でない行は飛ばすこと', () => {
    expect(parseCSVToOccurrences(CSV)).toEqual([
      occurrence(1, 10, 20, { find_no: 'A-1', is_primary: true }),
      occurrence(2, 11, 20, { sortorder: 3, note: '改行の\nあるメモ' }),
    ]);
  });
});

describe('parseFileToOccurrences', () => {
  it('エクスポートの ZIP から gantt_occurrences の CSV を読むこと', async () => {
    const zip = new JSZip();
    zip.file('gantt_tasks_20261128.csv', 'id,text\n1,A\n');
    zip.file('gantt_occurrences_20261128.csv', CSV);
    const blob = await zip.generateAsync({ type: 'arraybuffer' });

    const result = await parseFileToOccurrences(new File([blob], 'gantt_data.zip'));

    expect(result?.map((item) => item.id)).toEqual([1, 2]);
  });

  it('CSV や、親子の関係のファイルがない古い ZIP では null を返すこと', async () => {
    const zip = new JSZip();
    zip.file('gantt_tasks.csv', 'id,text\n1,A\n');
    const blob = await zip.generateAsync({ type: 'arraybuffer' });

    expect(await parseFileToOccurrences(new File([blob], 'old.zip'))).toBeNull();
    expect(await parseFileToOccurrences(new File(['id,text\n'], 'tasks.csv'))).toBeNull();
  });
});

describe('compareOccurrences', () => {
  it('親と子の組み合わせで突き合わせ、追加・削除・番号とメモの変更を返すこと', () => {
    const file = [
      occurrence(1, 10, 20, { find_no: 'A-1' }),
      occurrence(2, 11, 20, { note: '古いメモ' }),
      occurrence(3, 12, 21),
    ];
    const current = [
      occurrence(1, 10, 20, { find_no: 'A-1', sortorder: 5, is_primary: true }), // 並び順・主の親の違いは比べない
      occurrence(9, 11, 20, { note: '新しいメモ', find_no: '7' }), // ID が変わっても同じ組み合わせなら同じもの
      occurrence(4, 13, 21),
    ];

    expect(compareOccurrences(current, file).map((diff) => [diff.type, diff.parentId, diff.childId, diff.changes])).toEqual([
      ['added', 13, 21, []],
      ['deleted', 12, 21, []],
      ['modified', 11, 20, ['find_no', 'note']],
    ]);
  });
});
