import { describe, expect, it } from 'vitest';

import { formatTaskText, parseTaskText } from './taskText';

describe('parseTaskText', () => {
  it('1 行目の #ID / 未登録 は見出し、残りが件名', () => {
    expect(parseTaskText('#1301\n試験データ作成')).toEqual({ subject: '試験データ作成', reason: '' });
    expect(parseTaskText('未登録\n手順書の誤記修正')).toEqual({ subject: '手順書の誤記修正', reason: '' });
  });

  it('「待ち:」の行はペンディングの理由（全角のコロンも可）', () => {
    expect(parseTaskText('#1280\n治具の手配\n待ち: 業者の見積り')).toEqual({ subject: '治具の手配', reason: '業者の見積り' });
    expect(parseTaskText('#1280\n治具の手配\n待ち：経理')).toEqual({ subject: '治具の手配', reason: '経理' });
  });

  it('件名が複数行なら 1 行にまとめる。見出しを消されていても読める', () => {
    expect(parseTaskText('#1\n顧客Xの\n見積り確認')).toEqual({ subject: '顧客Xの 見積り確認', reason: '' });
    expect(parseTaskText('見出しなしの件名')).toEqual({ subject: '見出しなしの件名', reason: '' });
  });
});

describe('formatTaskText', () => {
  it('見出し・件名・待ちの理由の順に並べる', () => {
    expect(formatTaskText(1280, '治具の手配', '業者の見積り')).toBe('#1280\n治具の手配\n待ち: 業者の見積り');
    expect(formatTaskText(null, '手順書')).toBe('未登録\n手順書');
  });
});
