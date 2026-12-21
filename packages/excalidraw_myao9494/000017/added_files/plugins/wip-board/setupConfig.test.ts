import { afterEach, describe, expect, it } from 'vitest';

import {
  buildSetupConfig,
  DEFAULT_SYNC_TRACKERS,
  DEFAULT_UNIT_TRACKERS,
  defaultColumns,
  defaultTracker,
  draftUrlOnOpen,
  loadLastUrl,
  orderWithMeFirst,
  saveLastUrl,
  SETUP_COLORS,
  setupProblems,
  syncTrackerOptions,
  sameTracker,
  unitTrackersNotSynced,
  type SetupInput,
} from './setupConfig';

const input = (overrides: Partial<SetupInput> = {}): SetupInput => ({
  url: ' https://redmine.example.co.jp/ ',
  projects: ['team', 'quality'],
  members: [
    { id: 5, name: '山田 太郎', wipLimit: 2 },
    { id: 6, name: '佐藤 花子', wipLimit: 3 },
  ],
  columns: { todo: '新規', wip: '進行中', pending: 'フィードバック', done: '終了' },
  ...overrides,
});

describe('buildSetupConfig（設定画面の値から .wip.json の中身を作る）', () => {
  it('選んだ順に人の段を作り、色を順に割り当て、最初のプロジェクトを登録の既定にする', () => {
    const config = buildSetupConfig(input());
    expect(config).toEqual({
      version: 1,
      redmine: {
        url: 'https://redmine.example.co.jp',
        projects: ['team', 'quality'],
        subProjects: [],
        defaultProject: 'team',
        trackerId: null,
        customFields: {},
        syncTrackers: ['タスク', 'ユニット'],
        unitTrackers: ['ユニット'],
      },
      members: [
        { key: 'u5', name: '山田 太郎', color: SETUP_COLORS[0], redmineUserId: 5, wipLimit: 2 },
        { key: 'u6', name: '佐藤 花子', color: SETUP_COLORS[1], redmineUserId: 6, wipLimit: 3 },
      ],
      columns: { todo: '新規', wip: '進行中', pending: 'フィードバック', done: '終了' },
      doneRetentionDays: 7,
    });
  });

  it('人が色の数より多くても色を使い回す。ID を手で入れた人（同じ ID なし）も段になる', () => {
    const many = Array.from({ length: SETUP_COLORS.length + 1 }, (_, i) => ({ id: 100 + i, name: `人${i}`, wipLimit: 2 }));
    const config = buildSetupConfig(input({ members: many }));
    expect(config.members[SETUP_COLORS.length].color).toBe(SETUP_COLORS[0]);
    expect(new Set(config.members.map((m) => m.key)).size).toBe(many.length);
  });
});

describe('同期の対象にするトラッカー', () => {
  it('Redmine の一覧の順に、選んであるのに一覧に無いものを後ろに足す', () => {
    expect(syncTrackerOptions(['バグ', 'タスク', 'ユニット'], ['ユニット', 'タスク'])).toEqual(['バグ', 'タスク', 'ユニット']);
    expect(syncTrackerOptions([], DEFAULT_SYNC_TRACKERS)).toEqual(['タスク', 'ユニット']);
    expect(syncTrackerOptions(['バグ'], ['タスク'])).toEqual(['バグ', 'タスク']);
  });
});

describe('トラッカー（ボードから登録するチケットの種類）', () => {
  it('選んだトラッカーを設定に入れる。選ばなければ Redmine の既定（null）', () => {
    expect(buildSetupConfig(input({ trackerId: 4 })).redmine.trackerId).toBe(4);
    expect(buildSetupConfig(input({ trackerId: null })).redmine.trackerId).toBeNull();
  });

  it('下書き: 「タスク」→「機能」の順に名前で選ぶ。どちらもなければ Redmine の既定（「バグ」を勝手に選ばない）', () => {
    const bug = { id: 1, name: 'バグ' };
    const feature = { id: 2, name: '機能' };
    const task = { id: 4, name: 'タスク' };
    expect(defaultTracker([bug, feature, task])).toBe(4);
    expect(defaultTracker([bug, feature])).toBe(2);
    expect(defaultTracker([{ id: 7, name: 'Task' }, { id: 8, name: 'Feature' }])).toBe(7);
    expect(defaultTracker([bug, { id: 3, name: 'サポート' }])).toBeNull();
    expect(defaultTracker([])).toBeNull();
  });
});

describe('setupProblems（作成の前に足りないものを知らせる）', () => {
  it('そろっていれば空', () => {
    expect(setupProblems(input())).toEqual([]);
  });

  it('URL・プロジェクト・人・列のステータス・ID の重なり・WIP 上限を確かめる', () => {
    const problems = setupProblems(
      input({
        url: ' ',
        projects: [],
        members: [
          { id: 5, name: '山田', wipLimit: 0 },
          { id: 5, name: '', wipLimit: 2 },
        ],
        columns: { todo: '新規', wip: '', pending: 'フィードバック', done: '終了' },
      }),
    );
    expect(problems).toEqual([
      'Redmine の URL を入れてください',
      '取り込むプロジェクト（メインかサブ）を 1 つ以上選んでください',
      '名前のない人がいます',
      'Redmine のユーザー ID が重なっています（5）',
      'WIP 上限は 1 以上にしてください',
      'WIP の列の Redmine のステータスを選んでください',
    ]);
    expect(setupProblems(input({ members: [] }))).toEqual(['人を 1 人以上選んでください']);
  });

  it('サブのプロジェクトも入れる。メインと重なればメイン、メインがなければサブの先頭を登録の既定にする', () => {
    const both = buildSetupConfig(input({ projects: ['team'], subProjects: ['other', 'team'] }));
    expect(both.redmine).toMatchObject({ projects: ['team'], subProjects: ['other'], defaultProject: 'team' });
    const subOnly = buildSetupConfig(input({ projects: [], subProjects: ['other'] }));
    expect(subOnly.redmine).toMatchObject({ projects: [], subProjects: ['other'], defaultProject: 'other' });
    expect(setupProblems(input({ projects: [], subProjects: ['other'] }))).toEqual([]);
  });

  it('ユーザー ID が数でない人（手で入れ間違えた）を知らせる', () => {
    expect(setupProblems(input({ members: [{ id: Number.NaN, name: '鈴木', wipLimit: 2 }] }))).toEqual([
      '鈴木さんの Redmine のユーザー ID を数で入れてください',
    ]);
  });
});

describe('defaultColumns（列とステータスの下書き）', () => {
  it('既定の名前（新規・進行中・フィードバック・終了）が Redmine にあればそれを使い、なければ空にする', () => {
    expect(defaultColumns(['新規', '進行中', 'フィードバック', '終了', '却下'])).toEqual({
      todo: '新規',
      wip: '進行中',
      pending: 'フィードバック',
      done: '終了',
    });
    expect(defaultColumns(['New', 'In Progress', '終了'])).toEqual({ todo: '', wip: '', pending: '', done: '終了' });
  });
});

describe('orderWithMeFirst', () => {
  it('API キーの持ち主をいちばん上にし、ほかは Redmine の順のまま', () => {
    const members = [
      { id: 6, name: '佐藤' },
      { id: 5, name: '山田' },
      { id: 7, name: '鈴木' },
    ];
    expect(orderWithMeFirst(members, 5).map((m) => m.id)).toEqual([5, 6, 7]);
    expect(orderWithMeFirst(members, 99).map((m) => m.id)).toEqual([6, 5, 7]);
  });
});

describe('前回の URL（このブラウザに覚える）', () => {
  afterEach(() => localStorage.clear());
  it('作成したときの URL を覚え、次の下書きに使う', () => {
    expect(loadLastUrl()).toBe('');
    saveLastUrl('https://redmine.example.co.jp');
    expect(loadLastUrl()).toBe('https://redmine.example.co.jp');
  });
});

describe('ユニットの領域に出す親のトラッカー', () => {
  it('既定は今までどおり「ユニット」（バックエンドの DEFAULT_UNIT_TRACKERS と同じ）', () => {
    expect(DEFAULT_UNIT_TRACKERS).toEqual(['ユニット']);
  });

  it('名前は大文字小文字・全角半角・前後の空白を区別しない（バックエンドと同じ）', () => {
    expect(sameTracker('unit', 'Unit')).toBe(true);
    expect(sameTracker('ＵＮＩＴ', ' unit ')).toBe(true);
    expect(sameTracker('unit', 'ユニット')).toBe(false);
  });

  it('同期の対象に入っていないもの（取り込まれないのでユニットの領域にも出ない）を知らせる', () => {
    expect(unitTrackersNotSynced(['unit', 'タスク'], ['タスク', 'ユニット'])).toEqual(['unit']);
    expect(unitTrackersNotSynced(['Unit'], ['タスク', 'unit'])).toEqual([]);
    expect(unitTrackersNotSynced(['unit'], [])).toEqual([]); // 同期の対象が空ならすべて取り込む
  });
});

describe('開いたときの下書きの URL', () => {
  it('まだ何も入れていなければ、前回の URL、なければこの PC の REDMINE_URL を下書きにする', () => {
    expect(draftUrlOnOpen({ typed: false, lastUrl: 'https://last.example', defaultUrl: 'https://env.example' })).toBe('https://last.example');
    expect(draftUrlOnOpen({ typed: false, lastUrl: '', defaultUrl: 'https://env.example' })).toBe('https://env.example');
    expect(draftUrlOnOpen({ typed: false, lastUrl: '', defaultUrl: '' })).toBe('');
  });

  it('下書きが届く前に URL を入れていたら、入れたものを消さない（null = 変えない）', () => {
    expect(draftUrlOnOpen({ typed: true, lastUrl: '', defaultUrl: '' })).toBeNull();
    expect(draftUrlOnOpen({ typed: true, lastUrl: 'https://last.example', defaultUrl: 'https://env.example' })).toBeNull();
  });
});
