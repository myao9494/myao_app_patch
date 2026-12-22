/**
 * WIP ボードの E2E 用の偽の Redmine（Node の http サーバー。テストごとに空いているポートで立てる）
 *
 * - X-Redmine-API-Key が E2E_REDMINE_KEY のときだけ答える（playwright.config.ts で FastAPI に同じ値を渡す）
 * - GET /issues.json（project_id・status_id=open|*・issue_id・parent_id=~ID・offset・limit。チケットのプロジェクトは project、なければ team）、GET /issue_statuses.json、PUT /issues/:id.json、
 *   GET /issues/:id.json（include=allowed_statuses なら、終了以外のステータスを選べるものとして返す。「タスクの編集」画面。
 *   include=children なら、parentId でつながった子の番号・題名を返す。関連タスクの強調）、
 *   POST /issues.json（チケットの作成。created に記録）、接続テスト用の GET（users/current・trackers・projects・memberships）
 * - 書き戻し（PUT）でチケットの状態を変え、本文を writes に記録する
 * - reject に入れたチケットへの PUT は 422（ワークフローの制限の再現）
 * - テストから issues を直接書き換えると「Redmine 側でだれかが変えた」ことになる
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export const E2E_REDMINE_KEY = 'e2eRedmineKey2026';

export const STATUSES = [
  { id: 1, name: '新規', is_closed: false },
  { id: 2, name: '進行中', is_closed: false },
  { id: 4, name: 'フィードバック', is_closed: false },
  { id: 5, name: '終了', is_closed: true },
];
/** 優先度（低い順。既定は「通常」） */
export const PRIORITIES = [
  { id: 1, name: '低め', is_default: false },
  { id: 2, name: '通常', is_default: true },
  { id: 3, name: '高め', is_default: false },
  { id: 4, name: '急いで', is_default: false },
];
const USERS: Record<number, string> = { 5: '山田', 6: '佐藤', 7: '鈴木', 99: '他チームの人' };
/** プロジェクトの識別子 → ID と名前 */
const PROJECTS: Record<string, { id: number; name: string }> = {
  team: { id: 1, name: 'チーム' },
  quality: { id: 2, name: '品質' },
  other: { id: 3, name: '他部署' },
};

export interface FakeIssue {
  id: number;
  subject: string;
  assigneeId: number | null;
  statusId: number;
  startDate?: string;
  dueDate?: string;
  updatedOn?: string;
  /** 優先度の ID（PRIORITIES。なければ通常） */
  priorityId?: number;
  /** 進捗率（なければ 0） */
  doneRatio?: number;
  description?: string;
  /** プロジェクトの識別子（PROJECTS。なければ team） */
  project?: string;
  /** 親チケットの番号 */
  parentId?: number;
  /** トラッカー（なければ タスク。ユニットは { id: 5, name: 'ユニット' }） */
  tracker?: { id: number; name: string };
  /** 注記のある履歴（古い順） */
  comments?: { author: string; text: string; createdOn: string; private?: boolean }[];
}

export class FakeRedmine {
  readonly issues = new Map<number, FakeIssue>();
  readonly writes: { id: number; issue: Record<string, unknown> }[] = [];
  readonly reject = new Set<number>();
  /**
   * このチケットへのステータスの変更を、エラーにせず黙って無視する（204 で何も変えない）。
   * 本物の Redmine で、ワークフローが許さない変更を送ったときの動き
   */
  readonly ignoreStatus = new Set<number>();
  /** POST /issues.json で作られたチケットの本文 */
  readonly created: Record<string, unknown>[] = [];
  /** true ならプロジェクトのメンバー一覧を 403 にする（メンバーを読めない Redmine の再現） */
  failMemberships = false;
  /** このチケットの履歴（include=journals）は 500 にする */
  readonly failJournals = new Set<number>();
  /** 履歴を読まれたチケットの番号（読まれた順） */
  readonly journalReads: number[] = [];
  /**
   * true なら作成時の status_id を無視して新規で作る（本物の Redmine で「新規作成 → そのステータス」の
   * ワークフローがないときの動き）
   */
  ignoreStatusOnCreate = false;
  private nextId = 1000;
  url = '';
  private server = http.createServer((req, res) => this.handle(req, res));

  constructor(issues: FakeIssue[]) {
    for (const issue of issues) this.issues.set(issue.id, { ...issue });
  }

  async start() {
    await new Promise<void>((resolve) => this.server.listen(0, '127.0.0.1', resolve));
    this.url = `http://127.0.0.1:${(this.server.address() as AddressInfo).port}`;
    return this;
  }

  close() {
    return new Promise<void>((resolve) => this.server.close(() => resolve()));
  }

  change(id: number, changes: Partial<FakeIssue>) {
    Object.assign(this.issues.get(id)!, changes);
  }

  private toJson(issue: FakeIssue) {
    const status = STATUSES.find((s) => s.id === issue.statusId)!;
    return {
      id: issue.id,
      subject: issue.subject,
      project: PROJECTS[issue.project ?? 'team'],
      status: { id: status.id, name: status.name },
      // 本物の Redmine は必ずトラッカーを返す（ボードは同期の対象にするトラッカー＝既定はタスク・ユニットだけを取り込む）
      tracker: issue.tracker ?? { id: 1, name: 'タスク' },
      priority: (({ id, name }) => ({ id, name }))(PRIORITIES.find((p) => p.id === (issue.priorityId ?? 2))!),
      ...(issue.parentId ? { parent: { id: issue.parentId } } : {}),
      ...(issue.assigneeId ? { assigned_to: { id: issue.assigneeId, name: USERS[issue.assigneeId] } } : {}),
      ...(issue.startDate ? { start_date: issue.startDate } : {}),
      ...(issue.dueDate ? { due_date: issue.dueDate } : {}),
      // 初めて読まれた時刻を覚えて、書くまで同じ値を返す（本物と同じく、読むだけでは変わらない）
      updated_on: (issue.updatedOn ??= new Date().toISOString()),
      done_ratio: issue.doneRatio ?? 0,
      description: issue.description ?? '',
    };
  }

  private send(res: http.ServerResponse, status: number, body?: unknown) {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(body === undefined ? '' : JSON.stringify(body));
  }

  private handle(req: http.IncomingMessage, res: http.ServerResponse) {
    if (req.headers['x-redmine-api-key'] !== E2E_REDMINE_KEY) return this.send(res, 401, {});
    const url = new URL(req.url ?? '/', this.url);
    if (req.method === 'GET' && url.pathname === '/enumerations/issue_priorities.json') {
      return this.send(res, 200, { issue_priorities: PRIORITIES });
    }
    if (req.method === 'GET' && url.pathname === '/issue_statuses.json') {
      return this.send(res, 200, { issue_statuses: STATUSES });
    }
    if (req.method === 'GET' && url.pathname === '/issues.json') {
      let items = Array.from(this.issues.values()).sort((a, b) => a.id - b.id);
      const ids = url.searchParams.get('issue_id');
      if (ids) {
        const wanted = new Set(ids.split(',').map(Number));
        items = items.filter((issue) => wanted.has(issue.id));
      }
      const project = url.searchParams.get('project_id');
      if (project) items = items.filter((issue) => (issue.project ?? 'team') === project);
      // parent_id=~ID: 子・孫…（何段下でも。ゴミ箱の子孫）
      const ancestor = url.searchParams.get('parent_id');
      if (ancestor) {
        const root = Number(ancestor.replace(/^~/, ''));
        const descends = (issue: FakeIssue): boolean => {
          let parent = issue.parentId;
          for (let hops = 0; parent !== undefined && hops < 50; hops += 1) {
            if (parent === root) return true;
            parent = this.issues.get(parent)?.parentId;
          }
          return false;
        };
        items = items.filter(descends);
      }
      if (url.searchParams.get('status_id') === 'open') {
        items = items.filter((issue) => !STATUSES.find((s) => s.id === issue.statusId)!.is_closed);
      }
      const offset = Number(url.searchParams.get('offset') ?? 0);
      const limit = Number(url.searchParams.get('limit') ?? 25);
      return this.send(res, 200, {
        issues: items.slice(offset, offset + limit).map((issue) => this.toJson(issue)),
        total_count: items.length,
      });
    }
    if (req.method === 'GET' && url.pathname === '/users/current.json') {
      return this.send(res, 200, { user: { id: 5, login: 'yamada', firstname: '太郎', lastname: '山田', admin: false } });
    }
    if (req.method === 'GET' && url.pathname === '/trackers.json') {
      // 本物の Redmine と同じく「バグ」が先頭（既定）。始める画面は「タスク」を下書きにする
      return this.send(res, 200, { trackers: [{ id: 3, name: 'バグ' }, { id: 1, name: 'タスク' }] });
    }
    if (req.method === 'GET' && url.pathname === '/projects.json') {
      return this.send(res, 200, {
        projects: [
          { id: 1, identifier: 'team', name: '設計チーム' },
          { id: 2, identifier: 'quality', name: '品質' },
          { id: 3, identifier: 'other', name: '他部署' },
        ],
        total_count: 3,
      });
    }
    const project = url.pathname.match(/^\/projects\/([\w-]+)\.json$/);
    if (req.method === 'GET' && project) {
      return this.send(res, 200, { project: { id: 1, name: project[1], identifier: project[1], trackers: [{ id: 1, name: 'タスク' }], issue_custom_fields: [] } });
    }
    const memberships = url.pathname.match(/^\/projects\/([\w-]+)\/memberships\.json$/);
    if (req.method === 'GET' && memberships) {
      if (this.failMemberships) return this.send(res, 403, { errors: ['forbidden'] });
      const users = memberships[1] === 'quality' ? [6, 7] : [5, 6];
      return this.send(res, 200, {
        memberships: [...users.map((id) => ({ user: { id, name: USERS[id] } })), { group: { id: 50, name: '設計グループ' } }],
        total_count: users.length + 1,
      });
    }
    if (req.method === 'POST' && url.pathname === '/issues.json') {
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        const body = JSON.parse(raw).issue as Record<string, unknown>;
        this.created.push(body);
        this.nextId += 1;
        const issue: FakeIssue = {
          id: this.nextId,
          subject: String(body.subject),
          assigneeId: body.assigned_to_id ? Number(body.assigned_to_id) : null,
          statusId: body.status_id && !this.ignoreStatusOnCreate ? Number(body.status_id) : 1,
          ...(body.due_date ? { dueDate: String(body.due_date) } : {}),
        };
        this.issues.set(issue.id, issue);
        this.send(res, 201, { issue: this.toJson(issue) });
      });
      return undefined;
    }
    const match = url.pathname.match(/^\/issues\/(\d+)\.json$/);
    if (req.method === 'GET' && match) {
      const issue = this.issues.get(Number(match[1]));
      if (!issue) return this.send(res, 404, { errors: ['Not found'] });
      const withJournals = url.searchParams.get('include') === 'journals';
      if (withJournals) {
        this.journalReads.push(issue.id);
        if (this.failJournals.has(issue.id)) return this.send(res, 500, {});
      }
      const journals = withJournals
        ? {
            journals: (issue.comments ?? []).map((c, i) => ({
              id: i + 1, user: { id: 6, name: c.author }, notes: c.text, private_notes: c.private ?? false, created_on: c.createdOn, details: [],
            })),
          }
        : {};
      const allowed = url.searchParams.get('include') === 'allowed_statuses'
        ? { allowed_statuses: STATUSES.filter((s) => !s.is_closed).map(({ id, name }) => ({ id, name })) }
        : {};
      const children = url.searchParams.get('include') === 'children'
        ? {
            children: Array.from(this.issues.values())
              .filter((child) => child.parentId === issue.id)
              .map((child) => ({ id: child.id, tracker: child.tracker ?? { id: 1, name: 'タスク' }, subject: child.subject })),
          }
        : {};
      return this.send(res, 200, { issue: { ...this.toJson(issue), ...allowed, ...children, ...journals } });
    }
    if (req.method === 'PUT' && match) {
      const issue = this.issues.get(Number(match[1]));
      if (!issue) return this.send(res, 404, { errors: ['Not found'] });
      let raw = '';
      req.on('data', (chunk) => (raw += chunk));
      req.on('end', () => {
        const body = JSON.parse(raw).issue as Record<string, unknown>;
        if (this.reject.has(issue.id)) return this.send(res, 422, { errors: ['ステータス は不正な値です'] });
        this.writes.push({ id: issue.id, issue: body });
        if ('assigned_to_id' in body) issue.assigneeId = body.assigned_to_id === '' ? null : Number(body.assigned_to_id);
        if ('status_id' in body && !this.ignoreStatus.has(issue.id)) issue.statusId = Number(body.status_id);
        if ('subject' in body) issue.subject = String(body.subject);
        // 空文字は期日なし（本物の Redmine と同じ）
        if ('due_date' in body) issue.dueDate = body.due_date ? String(body.due_date) : undefined;
        if ('start_date' in body) issue.startDate = body.start_date ? String(body.start_date) : undefined;
        if ('done_ratio' in body) issue.doneRatio = Number(body.done_ratio);
        if ('description' in body) issue.description = String(body.description);
        // 書いたら更新日時が変わる（「タスクの編集」画面の、開いた後の変更の確かめに使う）
        issue.updatedOn = new Date(Date.now() + 1000).toISOString();
        this.send(res, 204);
      });
      return undefined;
    }
    return this.send(res, 404, { errors: ['Not found'] });
  }
}
