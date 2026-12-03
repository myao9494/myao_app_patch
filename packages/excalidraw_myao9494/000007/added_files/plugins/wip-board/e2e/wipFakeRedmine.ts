/**
 * WIP ボードの E2E 用の偽の Redmine（Node の http サーバー。テストごとに空いているポートで立てる）
 *
 * - X-Redmine-API-Key が E2E_REDMINE_KEY のときだけ答える（playwright.config.ts で FastAPI に同じ値を渡す）
 * - GET /issues.json（status_id=open|*・issue_id・offset・limit）、GET /issue_statuses.json、PUT /issues/:id.json、
 *   POST /issues.json（チケットの作成。created に記録）、接続テスト用の GET（users/current・trackers・projects・memberships）
 * - 書き戻し（PUT）でチケットの状態を変え、本文を writes に記録する
 * - reject に入れたチケットへの PUT は 422（ワークフローの制限の再現）
 * - テストから issues を直接書き換えると「Redmine 側でだれかが変えた」ことになる
 */
import http from 'node:http';
import type { AddressInfo } from 'node:net';

export const E2E_REDMINE_KEY = 'e2e-redmine-key';

export const STATUSES = [
  { id: 1, name: '新規', is_closed: false },
  { id: 2, name: '進行中', is_closed: false },
  { id: 4, name: 'フィードバック', is_closed: false },
  { id: 5, name: '終了', is_closed: true },
];
const USERS: Record<number, string> = { 5: '山田', 6: '佐藤', 7: '鈴木', 99: '他チームの人' };

export interface FakeIssue {
  id: number;
  subject: string;
  assigneeId: number | null;
  statusId: number;
  startDate?: string;
  dueDate?: string;
  updatedOn?: string;
}

export class FakeRedmine {
  readonly issues = new Map<number, FakeIssue>();
  readonly writes: { id: number; issue: Record<string, unknown> }[] = [];
  readonly reject = new Set<number>();
  /** POST /issues.json で作られたチケットの本文 */
  readonly created: Record<string, unknown>[] = [];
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
      project: { id: 1, name: 'チーム' },
      status: { id: status.id, name: status.name },
      ...(issue.assigneeId ? { assigned_to: { id: issue.assigneeId, name: USERS[issue.assigneeId] } } : {}),
      ...(issue.startDate ? { start_date: issue.startDate } : {}),
      ...(issue.dueDate ? { due_date: issue.dueDate } : {}),
      updated_on: issue.updatedOn ?? new Date().toISOString(),
    };
  }

  private send(res: http.ServerResponse, status: number, body?: unknown) {
    res.writeHead(status, { 'Content-Type': 'application/json' });
    res.end(body === undefined ? '' : JSON.stringify(body));
  }

  private handle(req: http.IncomingMessage, res: http.ServerResponse) {
    if (req.headers['x-redmine-api-key'] !== E2E_REDMINE_KEY) return this.send(res, 401, {});
    const url = new URL(req.url ?? '/', this.url);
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
      return this.send(res, 200, { trackers: [{ id: 1, name: 'タスク' }] });
    }
    const project = url.pathname.match(/^\/projects\/([\w-]+)\.json$/);
    if (req.method === 'GET' && project) {
      return this.send(res, 200, { project: { id: 1, name: project[1], identifier: project[1], trackers: [{ id: 1, name: 'タスク' }], issue_custom_fields: [] } });
    }
    if (req.method === 'GET' && /^\/projects\/[\w-]+\/memberships\.json$/.test(url.pathname)) {
      return this.send(res, 200, { memberships: [{ user: { id: 5, name: '山田' } }, { user: { id: 6, name: '佐藤' } }] });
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
          statusId: body.status_id ? Number(body.status_id) : 1,
        };
        this.issues.set(issue.id, issue);
        this.send(res, 201, { issue: this.toJson(issue) });
      });
      return undefined;
    }
    const match = url.pathname.match(/^\/issues\/(\d+)\.json$/);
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
        if ('status_id' in body) issue.statusId = Number(body.status_id);
        if ('subject' in body) issue.subject = String(body.subject);
        this.send(res, 204);
      });
      return undefined;
    }
    return this.send(res, 404, { errors: ['Not found'] });
  }
}
