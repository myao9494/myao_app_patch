/** タスクの種類 */
export type TaskKind = 1 | 2 | 3 | 4; // 1: task, 2: project, 3: MS (milestone), 4: 工程行

/** オーナーID（owners テーブルのID。既定は 0: 自分, 10: 待, 20: サイン取, 30: 他） */
export type OwnerId = number;

/** オーナー（担当）。画面から追加・名前の変更・色の変更・並べ替えができる */
export interface Owner {
  id: OwnerId;
  label: string;
  color: string | null; // 工程のバーの既定の色（#RRGGBBAA）
  sortorder: number;
}

/** テンプレートの工程1つ分。duration は稼働日数、gap は前の工程との間隔（稼働日数） */
export interface TemplateStep {
  text: string;
  owner_id: OwnerId;
  duration: number;
  gap: number;
  /** 前の工程との間に出す文字（前の工程 → この工程 のリンクの label になる） */
  gap_label?: string | null;
}

/** 工程行のテンプレート */
export interface TaskTemplate {
  id: number;
  name: string;
  steps: TemplateStep[];
  created_at?: string | null;
  updated_at?: string | null;
}

/** テンプレートから工程行を作るときの入力 */
export interface TemplateInstantiateRequest {
  text: string;
  start_date: string; // YYYY-MM-DD
  parent?: number;
  sortorder?: number;
}

/** テンプレートから作った工程行・工程・工程同士のリンク */
export interface TemplateInstantiateResponse {
  task: Task;
  children: Task[];
  links: Link[];
}

/** 工程の追加。after_step_id の直後に挟む（省略時は末尾）。duration は稼働日数 */
export interface StepInsertRequest {
  after_step_id?: number | null;
  text: string;
  owner_id?: OwnerId;
  duration?: number;
  /** 前の工程との間隔（稼働日数） */
  gap?: number;
  /** その間の名前（前の工程 → この工程 のリンクの文字） */
  gap_label?: string | null;
}

/** 工程行の操作の結果。tasks は工程行と、その全工程（操作のあとの値） */
export interface ProcessRowChange {
  tasks: Task[];
  links: Link[];
  deleted_task_ids: number[];
  deleted_link_ids: number[];
  /** 工程を消したときの、ゴミ箱の控えの ID */
  trash_id?: number | null;
}

/** ゴミ箱の1件（削除1回分。タスクと、一緒に消えた子孫・親子の関係・リンク） */
export interface TrashEntry {
  id: number;
  deleted_at: string;
  root_id: number;
  text: string | null;
  task_count: number;
}

/** タスクデータ */
export interface Task {
  id: number;
  text: string;
  start_date: string; // "YYYY-MM-DD HH:mm:ss"
  end_date: string;
  duration: number;
  progress: number; // 0.0 ~ 1.0
  parent: number; // 0 = トップレベル
  kind_task: TaskKind;
  owner_id: OwnerId;
  sortorder: number;
  color?: string; // "#RRGGBBAA"
  textColor?: string;
  ToDo?: string;
  task_schedule?: string;
  folder?: string;
  url_adress?: string;
  mail?: string;
  memo?: string;
  hyperlink?: string;
  edit_date?: string; // カンマ区切りの編集日履歴
  is_pinned?: boolean;
  // フロントエンド専用（グリッドのタスク名の装飾に使う。UniverSheet/gridRows.ts で付ける）
  open?: boolean; // 子があるか（開いたフォルダーのアイコンにする）
  indent?: number; // 階層の深さ
}

/** リンク（依存関係） */
export interface Link {
  id: number;
  source: number; // 元タスクID
  target: number; // 先タスクID
  type: 0 | 1 | 2 | 3; // 0:FS, 1:SS, 2:FF, 3:SF
  /** 工程と工程の間に出す文字（例: 設計レビュー中）。空なら出さない */
  label?: string | null;
}

/** APIレスポンス */
export interface ApiResponse<T> {
  success: boolean;
  data?: T;
  error?: string;
}

/** フィルター条件 */
export type TaskAttentionMode = 'all' | 'overdue' | 'waiting';

export interface TaskFilter {
  searchText?: string;
  searchProject?: string;
  showCompleted: boolean; // true: 全て, false: 未完了のみ
  /**
   * 完了工程表示: 完了した工程も絞り込みに数えるか。オフ（省略）なら、工程行の表示期間の判定を未完了の工程だけで行う
   * （完了した工程しか今日以前にない工程行は「今日以前」に出さない）
   */
  showDoneSteps?: boolean;
  showType: 'all' | 'task' | 'project';
  pinnedMode?: 'all' | 'pinned' | 'unpinned';
  owner?: string; // オーナーの表示名（空なら全員）
  periodMode: 'all' | 'before_today' | 'limited'; // 表示期間モード
  /** 気にかけるもの: 遅れ（予定の終わりを過ぎて完了していない）・人待ち（今の担当が自分以外）。省略は全件 */
  attention?: TaskAttentionMode;
  dateRangeStart?: number; // 日数（今日からの相対）- limitedモード時のみ使用
  dateRangeEnd?: number;
}

/**
 * オカレンス（親子の関係）。1つのタスクは複数の親の下に置ける。
 * is_primary は主の親（tasks.parent と同じ親）
 */
export interface Occurrence {
  id: number;
  parent_id: number;
  child_id: number;
  sortorder: number;
  find_no: string | null; // 番号（人が付ける番号）
  note: string | null; // この親から見たメモ
  is_primary: boolean;
}

/** ガントチャートデータ */
export interface GanttData {
  tasks: Task[];
  links: Link[];
  occurrences?: Occurrence[];
  /** Redmine のチケットとつながっているタスク */
  redmine_issues?: RedmineIssueRef[];
}

// --- Redmine ---

/** タスクと Redmine のチケットのつながり */
export interface RedmineIssueRef {
  task_id: number;
  issue_id: number;
  project_id: number | null;
  /** チケットのステータスの名前（チケットを読んだときに控えたもの。まだ読んでいなければ null） */
  status_name?: string | null;
}

/** API キーの本人が担当のチケット（自分のチケットの取り込みの一覧）。task_id は取り込み済みならそのタスク */
export interface RedmineMyIssue {
  issue_id: number;
  subject: string;
  project_id: number | null;
  project_name: string;
  status_name: string;
  is_closed: boolean;
  start_date: string | null;
  due_date: string | null;
  done_ratio: number;
  url: string;
  task_id: number | null;
  /** トラッカー名（タスク・ユニットなど） */
  tracker_name?: string;
}

export interface RedmineMyIssues {
  user_name: string;
  issues: RedmineMyIssue[];
}

export interface RedmineImportResult {
  imported: RedmineIssueRef[];
  /** 取り込まなかった数（取り込み済み・見つからない） */
  skipped: number;
  /** 取り込んだタスクを置いたプロジェクト */
  parent_task_id: number | null;
}

export interface RedmineProject {
  id: number;
  identifier: string;
  name: string;
}

/** Redmine の設定（API キーそのものは返ってこない） */
export interface RedmineSettings {
  url: string;
  has_api_key: boolean;
  /** 登録先に選べるプロジェクト */
  projects: RedmineProject[];
  /** 登録するときのトラッカー（null ならプロジェクトの既定） */
  tracker_id: number | null;
  /** Redmine の変更を自動で確かめる間隔（分。0 なら確かめない） */
  auto_check_minutes: number;
  /** アプリで完了（100%）にしたものを送るときのステータス（null なら変えない） */
  closed_status_id: number | null;
  /** 説明の工程の行の印。bracket: [g101] / comment: <!-- g101 -->（CommonMark / Markdown の Redmine なら隠れる） */
  step_marker?: RedmineStepMarker;
  /** サーバー証明書を確かめるか（社内の証明書で失敗するなら false） */
  verify_ssl?: boolean;
  /** 同期の対象にするトラッカー（名前。「自分のチケット」の一覧に出すもの）。空ならすべて */
  sync_trackers?: string[];
  /** Windows 認証（requests-negotiate-sspi）をいっしょに送れるか（バックエンドの環境で決まる。読むだけ） */
  windows_auth?: boolean;
  /** 環境変数（REDMINE_URL・REDMINE_API_KEY・REDMINE_VERIFY_SSL）から読んでいる項目（読むだけ。環境変数が優先） */
  from_env?: { url: boolean; api_key: boolean; verify_ssl: boolean };
}

/** 送った項目だけを変える。api_key は空文字で消す */
export type RedmineStepMarker = 'bracket' | 'comment';

export interface RedmineSettingsUpdate {
  url?: string;
  api_key?: string;
  projects?: RedmineProject[];
  tracker_id?: number;
  clear_tracker?: boolean;
  auto_check_minutes?: number;
  closed_status_id?: number;
  clear_closed_status?: boolean;
  step_marker?: RedmineStepMarker;
  verify_ssl?: boolean;
  sync_trackers?: string[];
}

export interface RedmineConnectResult {
  /** そろえた URL（Redmine の画面の URL を貼られたら、トップの URL） */
  url?: string;
  user_name: string;
  projects: RedmineProject[];
  trackers: { id: number; name: string }[];
  statuses: { id: number; name: string; is_closed: boolean }[];
}

/** 登録するときの行き先（登録済みの祖先があれば、そのチケットの子・そのプロジェクト） */
export interface RedmineTarget {
  parent_task_id: number | null;
  parent_issue_id: number | null;
  project_id: number | null;
  /** 工程（工程行の子）。登録しない */
  is_step: boolean;
  /** 「子孫もまとめて登録」で登録する件数（登録済みは数えない） */
  subtree_count: number;
}

export interface RedmineRegisterResult {
  registered: RedmineIssueRef[];
  skipped: number;
  /** まとめて登録の途中で失敗したときの理由 */
  error: string | null;
}

/** app: アプリで変わった / redmine: Redmine で変わった / conflict: 両方 / missing: チケットが見つからない */
export type RedmineDiffState = 'app' | 'redmine' | 'conflict' | 'missing';

export interface RedmineDiffItem {
  task_id: number;
  issue_id: number;
  task_text: string;
  issue_url: string;
  field: string;
  label: string;
  state: RedmineDiffState;
  app_display: string;
  redmine_display: string;
  can_pull: boolean;
  can_push: boolean;
  /** 項目の補足（親チケットの計算された値など） */
  note?: string | null;
}

/** 前回そろえてから Redmine のチケットに付いたコメント */
export interface RedmineComment {
  task_id: number;
  issue_id: number;
  author: string;
  /** このパソコンの時刻（YYYY-MM-DD HH:mm:ss） */
  created_on: string;
  notes: string;
}

export interface RedmineDiff {
  items: RedmineDiffItem[];
  checked_at: string;
  linked_count: number;
  /** getRedmineDiff(true) のときだけ（Redmine 側に変更があるチケットの、新しいコメント。新しい順） */
  comments?: RedmineComment[];
}

/** pull: 取り込む / push: 送る / accept: このままにする / unlink: つながりを外す */
export type RedmineSyncAction = 'pull' | 'push' | 'accept' | 'unlink';

export interface RedmineApplyResult {
  pulled: number;
  pushed: number;
  accepted: number;
  unlinked: number;
  errors: string[];
}

/** タスク作成リクエスト */
export interface CreateTaskRequest {
  id?: number;
  text: string;
  start_date: string;
  end_date: string;
  duration?: number;
  parent?: number;
  kind_task?: TaskKind;
  owner_id?: OwnerId;
  progress?: number;
  color?: string;
  textColor?: string;
  ToDo?: string;
  task_schedule?: string;
  folder?: string;
  url_adress?: string;
  mail?: string;
  memo?: string;
  hyperlink?: string;
  edit_date?: string;
  sortorder?: number;
  is_pinned?: boolean;
}

/** タスク更新リクエスト */
export interface UpdateTaskRequest {
  text?: string;
  start_date?: string;
  end_date?: string;
  duration?: number;
  progress?: number;
  parent?: number;
  kind_task?: TaskKind;
  owner_id?: OwnerId;
  sortorder?: number;
  color?: string;
  textColor?: string;
  ToDo?: string;
  task_schedule?: string;
  folder?: string;
  url_adress?: string;
  mail?: string;
  memo?: string;
  hyperlink?: string;
  edit_date?: string;
  is_pinned?: boolean;
}

export interface TaskOpenInputRequest {
  request_id: number;
  task_id: number;
  created_at: string;
}

/** グリッド差分1件 */
export interface GridDiffItem {
  id: number;
  /** occurrences は親子の関係（グリッドで変えられるのは番号 find_no とメモ note だけ） */
  table: 'tasks' | 'links' | 'occurrences';
  field: string;
  original: string | null;
  current: string | null;
}

export interface CsvDiffExample {
  id: string;
  label: string;
  changed_fields: string[];
}

export interface CsvDiffSection {
  added_count: number;
  deleted_count: number;
  modified_count: number;
  unchanged_count: number;
  added_examples: CsvDiffExample[];
  deleted_examples: CsvDiffExample[];
  modified_examples: CsvDiffExample[];
}

export interface ObsidianCsvSyncHistoryEntry {
  exists: boolean;
  status: 'initial_save' | 'updated' | 'unchanged';
  checked_at: string;
  saved_at: string | null;
  output_dir: string;
  task_csv_path: string;
  link_csv_path: string;
  summary_json_path: string;
  summary_markdown_path: string;
  tasks: CsvDiffSection;
  links: CsvDiffSection;
  /** オカレンス（親子の関係）。後から足した項目なので、古い履歴にはない */
  occurrence_csv_path?: string | null;
  occurrences?: CsvDiffSection | null;
}

/** 工程行のノート（Obsidian のタスクリスト）と工程の同期の結果（POST /api/obsidian/steps/sync） */
export interface ObsidianStepSyncResult {
  changed_step_ids: number[];
  written_notes: number;
  created_list_note: string | null;
}

export interface ObsidianCsvSyncSummary {
  exists: boolean;
  status: 'initial_save' | 'updated' | 'unchanged';
  checked_at: string;
  saved_at: string | null;
  output_dir: string;
  task_csv_path: string;
  link_csv_path: string;
  summary_json_path: string;
  summary_markdown_path: string;
  tasks: CsvDiffSection;
  links: CsvDiffSection;
  occurrence_csv_path?: string | null;
  occurrences?: CsvDiffSection | null;
  history: ObsidianCsvSyncHistoryEntry[];
}

export interface ObsidianCsvSyncSummaryNotFound {
  exists: false;
  output_dir: string;
  summary_json_path: string;
  summary_markdown_path: string;
}

export interface ResolvedTaskLink {
  task_id: number;
  hyperlink: string;
  updated: boolean;
}

export interface HolidaySettings {
  holidays: string[];
  raw_text: string;
  file_path: string;
}

export type BusinessTripType = 'normal_trip' | 'day_trip';

export interface BusinessTripEntry {
  date: string;
  type: BusinessTripType;
}

export interface BusinessTripSettings {
  business_trips: BusinessTripEntry[];
  raw_text: string;
  file_path: string;
}
