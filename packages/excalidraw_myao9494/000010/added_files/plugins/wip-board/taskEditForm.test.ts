/**
 * 「タスクの編集」画面の入力欄 → Redmine に送る変更（taskEditForm.ts）
 */
import { describe, expect, it } from 'vitest';

import type { WipIssueDetail } from './api';
import { assigneeOptions, doneRatioOptions, initialEditForm, readEditForm } from './taskEditForm';
import { SAMPLE_CONFIG, makeIssue } from './testFixtures';

const ISSUE: WipIssueDetail = {
  ...makeIssue(12, '図面の確認', 5),
  statusId: 1,
  startDate: '2026-12-07',
  dueDate: '2026-12-11',
  doneRatio: 30,
  description: '手順:\r\n1. 図面を開く',
};
const TODAY = '2026-12-06';

describe('initialEditForm', () => {
  it('Redmine の値を欄に入れる（期間は開始日〜期日の暦の日数）', () => {
    expect(initialEditForm(ISSUE)).toEqual({
      subject: '図面の確認',
      startText: '2026-12-07',
      shiftText: '',
      durationText: '5',
      assigneeId: 5,
      statusId: 1,
      doneRatio: 30,
      description: '手順:\n1. 図面を開く', // Redmine の改行（CRLF）は LF にそろえる
    });
  });
});

describe('readEditForm', () => {
  it('何も変えなければ送るものはない', () => {
    expect(readEditForm(ISSUE, initialEditForm(ISSUE), TODAY)).toEqual({ ok: true, changes: {}, due: '2026-12-11' });
  });

  it('変えた項目だけを送る', () => {
    const form = {
      ...initialEditForm(ISSUE),
      subject: '  図面の確認（改訂）  ',
      assigneeId: 6,
      statusId: 2,
      doneRatio: 50,
      description: '新しい説明',
    };
    expect(readEditForm(ISSUE, form, TODAY)).toEqual({
      ok: true,
      changes: { subject: '図面の確認（改訂）', assigneeId: 6, statusId: 2, doneRatio: 50, description: '新しい説明' },
      due: '2026-12-11',
    });
  });

  it('開始日をずらすと、期間を保って期日も送る（土日も数える）', () => {
    const form = { ...initialEditForm(ISSUE), startText: '2026-12-10', shiftText: '3' };
    expect(readEditForm(ISSUE, form, TODAY)).toEqual({
      ok: true,
      changes: { startDate: '2026-12-10', dueDate: '2026-12-14' },
      due: '2026-12-14',
    });
  });

  it('期間だけを変えたら期日だけを送る', () => {
    const form = { ...initialEditForm(ISSUE), durationText: '3' };
    expect(readEditForm(ISSUE, form, TODAY)).toEqual({ ok: true, changes: { dueDate: '2026-12-09' }, due: '2026-12-09' });
  });

  it('担当者なし・期日なし', () => {
    const form = { ...initialEditForm(ISSUE), assigneeId: null, durationText: '' };
    expect(readEditForm(ISSUE, form, TODAY)).toEqual({ ok: true, changes: { assigneeId: null, dueDate: null }, due: null });
  });

  it('題名が空・日付が読めないときは理由を返す', () => {
    expect(readEditForm(ISSUE, { ...initialEditForm(ISSUE), subject: '  ' }, TODAY)).toEqual({ ok: false, message: '題名を入れてください' });
    expect(readEditForm(ISSUE, { ...initialEditForm(ISSUE), startText: 'abc' }, TODAY)).toMatchObject({ ok: false });
    expect(readEditForm(ISSUE, { ...initialEditForm(ISSUE), durationText: '0' }, TODAY)).toMatchObject({ ok: false });
  });

  it('説明の改行の違い（CRLF / LF）だけなら送らない', () => {
    const form = { ...initialEditForm(ISSUE), description: '手順:\n1. 図面を開く' };
    expect(readEditForm(ISSUE, form, TODAY)).toMatchObject({ ok: true, changes: {} });
  });
});

describe('assigneeOptions', () => {
  it('担当者なし・設定の人（Redmine のユーザー ID がある人）・今の担当がメンバー以外ならその人', () => {
    expect(assigneeOptions(SAMPLE_CONFIG, ISSUE)).toEqual([
      { id: null, label: '担当者なし' },
      { id: 5, label: '山田' },
      { id: 6, label: '佐藤' },
    ]);
    expect(assigneeOptions(SAMPLE_CONFIG, { ...ISSUE, assigneeId: 99, assigneeName: '他チームの人' })).toEqual([
      { id: null, label: '担当者なし' },
      { id: 5, label: '山田' },
      { id: 6, label: '佐藤' },
      { id: 99, label: '他チームの人（ボードのメンバー以外）' },
    ]);
  });
});

describe('doneRatioOptions', () => {
  it('0〜100 の 10 刻み。今の値が刻みにないときは足す', () => {
    expect(doneRatioOptions(30)).toEqual([0, 10, 20, 30, 40, 50, 60, 70, 80, 90, 100]);
    expect(doneRatioOptions(25)).toEqual([0, 10, 20, 25, 30, 40, 50, 60, 70, 80, 90, 100]);
  });
});
