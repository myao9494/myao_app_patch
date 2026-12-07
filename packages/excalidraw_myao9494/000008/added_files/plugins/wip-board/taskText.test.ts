import { describe, expect, it } from 'vitest';

import { formatTaskText, headingOf, parseTaskText, replaceHeading, setDueLine, setHeadingLine } from './taskText';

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

  it('期日は件名の次の行', () => {
    expect(formatTaskText(1280, '治具の手配', '業者', null, '12/10(木)')).toBe('#1280\n治具の手配\n期日: 12/10(木)\n待ち: 業者');
  });
});

describe('期日の行', () => {
  it('「期日:」の行は件名に含めない（全角のコロンも可）。行がなければ due は undefined、空なら空文字', () => {
    expect(parseTaskText('#1\n治具の手配\n期日: 12/10(木)\n待ち: 業者')).toEqual({ subject: '治具の手配', reason: '業者', due: '12/10(木)' });
    expect(parseTaskText('#1\n治具の手配\n期日：1/5')).toEqual({ subject: '治具の手配', reason: '', due: '1/5' });
    expect(parseTaskText('#1\n治具の手配\n期日:')).toEqual({ subject: '治具の手配', reason: '', due: '' });
    expect(parseTaskText('#1\n治具の手配').due).toBeUndefined();
  });

  it('setDueLine: 書き換える・件名の次に足す・消す（ほかの行と件名の改行はそのまま）', () => {
    expect(setDueLine('#1\n治具の\n手配\n期日: 12/10(木)\n待ち: 業者', '12/15(火)')).toBe('#1\n治具の\n手配\n期日: 12/15(火)\n待ち: 業者');
    expect(setDueLine('#1\n治具の\n手配\n待ち: 業者', '12/15(火)')).toBe('#1\n治具の\n手配\n期日: 12/15(火)\n待ち: 業者');
    expect(setDueLine('#1\n治具の手配', '12/15(火)')).toBe('#1\n治具の手配\n期日: 12/15(火)');
    expect(setDueLine('#1\n治具の手配\n期日: 12/10(木)\n待ち: 業者', null)).toBe('#1\n治具の手配\n待ち: 業者');
  });
});

describe('見出しのプロジェクト名（プロジェクトが 2 つ以上のとき）', () => {
  it('見出しの行に「・ プロジェクト名」を付ける', () => {
    expect(formatTaskText(26, '出図', '', '設計チーム')).toBe('#26 ・ 設計チーム\n出図');
    expect(formatTaskText(26, '出図', '業者', null)).toBe('#26\n出図\n待ち: 業者');
  });

  it('プロジェクト名の付いた見出しも見出しとして読む（件名に混ぜない）', () => {
    expect(parseTaskText('#26 ・ 設計チーム\n出図\n待ち: 業者')).toEqual({ subject: '出図', reason: '業者' });
    expect(headingOf('#26 ・ 設計チーム\n出図')).toBe('#26 ・ 設計チーム');
    expect(headingOf('出図')).toBeNull();
  });

  it('見出しの行だけを差し替える（コピーで未登録にするときはプロジェクト名も外れる）', () => {
    expect(replaceHeading('#26 ・ 設計チーム\n出図', null)).toBe('未登録\n出図');
    expect(setHeadingLine('#26\n出図\n待ち: 業者', '#26 ・ 品質')).toBe('#26 ・ 品質\n出図\n待ち: 業者');
    expect(setHeadingLine('出図', '#26')).toBe('#26\n出図');
  });
});
