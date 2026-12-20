/**
 * Redmine の設定（ハンバーガーメニューから開く）。
 *
 * URL と API キーを入れて「接続して一覧を取る」と、Redmine から選べるプロジェクトとトラッカーを読む。
 * 登録に使うプロジェクト（複数）にチェックを入れ、既定のトラッカーと自動の確認の間隔を決めて保存する。
 * API キーは画面に戻ってこない（保存済みなら、変えるときだけ入れる）。
 * 社内の証明書で接続に失敗するときは「サーバー証明書を確かめる」を外す（接続の確認にも、その場で効く）。
 * Windows 認証（NTLM）の Redmine には、バックエンドが Windows のアカウントで認証を送る（requests-negotiate-sspi）。
 * 環境変数（REDMINE_URL・REDMINE_API_KEY・REDMINE_VERIFY_SSL。excalidraw の WIP ボードと共通）から読んでいる項目は、
 * 画面では変えられず、保存にも送らない（環境変数が優先されるため）。
 * プロジェクトの一覧は、検索欄の文字（名前・識別子の部分一致、大文字小文字を区別しない）で絞り込める。
 */
import { useEffect, useRef, useState } from 'react';
import * as api from '../../services/api';
import type { RedmineConnectResult, RedmineProject, RedmineStepMarker } from '../../types/gantt';
import { notify, showConfirm } from '../../utils/dialogs';
import { filterProjects } from '../../utils/projectSearch';
import { setRedmineSettings, useRedmineSettings } from '../../utils/redmineStore';
import { useModal } from '../../hooks/useModal';
import '../Header/Header.css';
import './Redmine.css';

interface RedmineSettingsModalProps {
  onClose: () => void;
}

/** 同期の対象にするトラッカーの既定（バックエンドの DEFAULT_SYNC_TRACKERS と同じ） */
const DEFAULT_SYNC_TRACKERS = ['タスク', 'ユニット'];
/** プロジェクトを登録するときのトラッカー（バックエンドの UNIT_TRACKER_NAME と同じ） */
const UNIT_TRACKER_NAME = 'ユニット';

export function RedmineSettingsModal({ onClose }: RedmineSettingsModalProps) {
  const modal = useModal(onClose, { label: 'Redmine の設定' });
  const settings = useRedmineSettings();
  const [url, setUrl] = useState(settings?.url ?? '');
  const [apiKey, setApiKey] = useState('');
  const [selected, setSelected] = useState<RedmineProject[]>(settings?.projects ?? []);
  const [trackerId, setTrackerId] = useState<number | null>(settings?.tracker_id ?? null);
  const [autoCheck, setAutoCheck] = useState(String(settings?.auto_check_minutes ?? 10));
  const [closedStatusId, setClosedStatusId] = useState<number | null>(settings?.closed_status_id ?? null);
  const [stepMarker, setStepMarker] = useState<RedmineStepMarker>(settings?.step_marker ?? 'bracket');
  const [verifySsl, setVerifySsl] = useState(settings?.verify_ssl ?? true);
  const [syncTrackers, setSyncTrackers] = useState<string[]>(settings?.sync_trackers ?? [...DEFAULT_SYNC_TRACKERS]);
  const [remote, setRemote] = useState<RedmineConnectResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [connectError, setConnectError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [projectQuery, setProjectQuery] = useState('');
  const fromEnv = settings?.from_env;
  // 保存した URL と別の Redmine にしたか（同じ Redmine の画面の URL を貼っただけなら変えたことにしない）。
  // 変えたら、前の Redmine 用の API キー（保存したもの・環境変数のもの）は使わないので、キーを入れてもらう
  const savedUrl = (settings?.url ?? '').replace(/\/+$/, '');
  const typedUrl = url.trim().replace(/\/+$/, '');
  const urlChanged = !fromEnv?.url && !!savedUrl && !!typedUrl && typedUrl !== savedUrl && !typedUrl.startsWith(`${savedUrl}/`);
  const keyFromEnv = !!fromEnv?.api_key && !urlChanged;

  const selectedIds = new Set(selected.map((project) => project.id));
  // 一覧を読んだら Redmine の並び。読む前は保存してあるものだけ
  const projectList = remote ? remote.projects : selected;
  const shownProjects = filterProjects(projectList, projectQuery);

  const toggleProject = (project: RedmineProject, checked: boolean) => {
    setSelected((current) =>
      checked ? [...current.filter((item) => item.id !== project.id), project] : current.filter((item) => item.id !== project.id),
    );
  };

  const handleConnect = async (target = url) => {
    setBusy(true);
    setConnectError(null);
    const result = await api.connectRedmine({ url: target.trim(), api_key: apiKey.trim() || undefined, verify_ssl: verifySsl });
    setBusy(false);
    if (!result.success || !result.data) {
      setRemote(null);
      setConnectError(result.error || 'Redmine につながりませんでした');
      return;
    }
    setRemote(result.data);
    if (result.data.url) setUrl(result.data.url);
    // Redmine の名前に合わせ直す（名前が変わっていることがある）
    const byId = new Map(result.data.projects.map((project) => [project.id, project]));
    setSelected((current) => current.map((project) => byId.get(project.id) ?? project));
  };

  // 保存してある設定で開いたら、一覧（プロジェクト・トラッカー・ステータスの名前）をすぐ読む
  const connectedOnOpen = useRef(false);
  useEffect(() => {
    if (connectedOnOpen.current || !settings?.url || !settings.has_api_key) return;
    connectedOnOpen.current = true;
    void handleConnect(settings.url);
    // 開いたときに1回だけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const handleSave = async () => {
    const minutes = Number(autoCheck);
    if (!Number.isInteger(minutes) || minutes < 0 || minutes > 1440) {
      setError('自動の確認の間隔は 0〜1440 分で入れてください');
      return;
    }
    if (selected.length === 0 && projectList.length > 0) {
      const ok = await showConfirm(
        '登録に使うプロジェクトが選ばれていません。このままだと、親が登録されていないタスクは Redmine に登録できません。保存しますか？',
        { okLabel: '保存する' },
      );
      if (!ok) return;
    }
    setBusy(true);
    // Redmine の並びで保存する（読んでいなければ選んだ順）
    const order = new Map(projectList.map((project, index) => [project.id, index]));
    const projects = [...selected].sort((a, b) => (order.get(a.id) ?? 0) - (order.get(b.id) ?? 0));
    const result = await api.updateRedmineSettings({
      // 環境変数から読んでいる項目は送らない（保存しても環境変数が優先される）
      ...(fromEnv?.url ? {} : { url: url.trim() }),
      ...(apiKey.trim() && !keyFromEnv ? { api_key: apiKey.trim() } : {}),
      projects,
      ...(trackerId === null ? { clear_tracker: true } : { tracker_id: trackerId }),
      ...(closedStatusId === null ? { clear_closed_status: true } : { closed_status_id: closedStatusId }),
      auto_check_minutes: minutes,
      step_marker: stepMarker,
      ...(fromEnv?.verify_ssl ? {} : { verify_ssl: verifySsl }),
      // Redmine の並びで保存する（一覧に無いものは後ろ）
      sync_trackers: syncTrackerNames.filter((name) => syncTrackers.includes(name)),
    });
    setBusy(false);
    if (!result.success || !result.data) {
      setError(result.error || '保存できませんでした');
      return;
    }
    setRedmineSettings(result.data);
    notify('Redmine の設定を保存しました', 'success');
    onClose();
  };

  const handleClearKey = async () => {
    const result = await api.updateRedmineSettings({ api_key: '' });
    if (result.success && result.data) {
      setRedmineSettings(result.data);
      notify('API キーを消しました', 'info');
    }
  };

  const trackers = remote?.trackers ?? [];
  // 同期の対象に選べるトラッカー: Redmine の一覧と、選んであるもの（一覧を読む前・Redmine に無くなったもの）
  const syncTrackerNames = [...new Set([...trackers.map((tracker) => tracker.name), ...syncTrackers])];
  const toggleSyncTracker = (name: string, checked: boolean) => {
    setSyncTrackers((current) => (checked ? [...current.filter((item) => item !== name), name] : current.filter((item) => item !== name)));
  };
  const closedStatuses = (remote?.statuses ?? []).filter((status) => status.is_closed);
  // 完了にしたときのステータスを選んでいなければ、すすめる（「終了」があればそれ）
  const suggestedClosed =
    closedStatusId === null ? closedStatuses.find((status) => status.name === '終了') ?? closedStatuses[0] ?? null : null;

  return (
    <div className="settings-modal-overlay" {...modal.overlayProps}>
      <div className="settings-modal redmine-settings" {...modal.dialogProps}>
        <div className="settings-modal-header">
          <h2>Redmine の設定</h2>
          <button className="close-btn" aria-label="閉じる" onClick={() => onClose()}>✕</button>
        </div>
        <div className="settings-modal-body">
          <div className="redmine-columns">
            <div className="redmine-column">
              <label className="settings-field">
                <span>URL</span>
                <input
                  className="settings-input"
                  placeholder="https://redmine.example.com"
                  value={url}
                  onChange={(event) => setUrl(event.target.value)}
                  readOnly={!!fromEnv?.url}
                  autoFocus
                />
              </label>
              {fromEnv?.url && <div className="settings-note">環境変数 REDMINE_URL の値を使っています（ここでは変えられません）。</div>}
              {keyFromEnv ? (
                <div className="settings-note">API キーは環境変数 REDMINE_API_KEY の値を使っています（ここでは変えられません）。</div>
              ) : (
                <label className="settings-field">
                  <span>API キー（個人設定の「API アクセスキー」）</span>
                  <input
                    className="settings-input"
                    type="password"
                    autoComplete="off"
                    placeholder={settings?.has_api_key && !urlChanged ? '保存済み（変えるときだけ入れる）' : 'API キー'}
                    value={apiKey}
                    onChange={(event) => setApiKey(event.target.value)}
                  />
                </label>
              )}
              {urlChanged && (
                <div className="settings-note">URL を変えたので、前の API キーは使いません。この Redmine の API キーを入れてください。</div>
              )}
              <label className="redmine-check">
                <input
                  type="checkbox"
                  checked={verifySsl}
                  disabled={!!fromEnv?.verify_ssl}
                  onChange={(event) => setVerifySsl(event.target.checked)}
                />
                <span>サーバー証明書を確かめる（社内の証明書でつながらないときは外す）</span>
              </label>
              {fromEnv?.verify_ssl && (
                <div className="settings-note">証明書の確認は環境変数 REDMINE_VERIFY_SSL の値を使っています（ここでは変えられません）。</div>
              )}
              {settings?.windows_auth && (
                <div className="settings-note">Windows 認証（NTLM）の Redmine には、この Windows のアカウントで認証します。</div>
              )}
              <div className="redmine-row">
                <button className="btn" disabled={busy || !url.trim()} onClick={() => void handleConnect()}>
                  接続して一覧を取る
                </button>
                {settings?.has_api_key && !keyFromEnv && (
                  <button className="btn danger" disabled={busy} onClick={() => void handleClearKey()}>API キーを消す</button>
                )}
                {busy && !remote && !connectError && <span className="redmine-muted">接続しています…</span>}
                {remote && <span className="redmine-ok">{remote.user_name || '（名前なし）'} として接続しました</span>}
              </div>
              {connectError && <div className="settings-error">{connectError}</div>}

              <div className="settings-field">
                <span>登録に使うプロジェクト（複数選べます）</span>
                {projectList.length === 0 ? (
                  <div className="settings-note">「接続して一覧を取る」で、Redmine のプロジェクトが出ます。</div>
                ) : (
                  <>
                    <input
                      type="search"
                      className="settings-input redmine-project-search"
                      aria-label="プロジェクトを検索"
                      placeholder="名前・識別子で絞り込む"
                      value={projectQuery}
                      onChange={(event) => setProjectQuery(event.target.value)}
                    />
                    {projectQuery.trim() && (
                      <div className="redmine-muted">
                        {projectList.length} 件中 {shownProjects.length} 件（選んだものは、絞り込みで隠れても選んだままです）
                      </div>
                    )}
                    {shownProjects.length === 0 ? (
                      <div className="settings-note">一致するプロジェクトはありません</div>
                    ) : (
                      <ul className="redmine-project-list">
                        {shownProjects.map((project) => (
                          <li key={project.id}>
                            <label className="redmine-check">
                              <input
                                type="checkbox"
                                checked={selectedIds.has(project.id)}
                                onChange={(event) => toggleProject(project, event.target.checked)}
                              />
                              <span>{project.name}</span>
                              {project.identifier && <span className="redmine-muted">{project.identifier}</span>}
                            </label>
                          </li>
                        ))}
                      </ul>
                    )}
                  </>
                )}
              </div>
            </div>
            <div className="redmine-column">
              <label className="settings-field">
                <span>登録するときのトラッカー</span>
                <select
                  className="settings-input"
                  value={trackerId ?? ''}
                  onChange={(event) => setTrackerId(Number(event.target.value) || null)}
                >
                  <option value="">プロジェクトの既定</option>
                  {trackerId !== null && !trackers.some((tracker) => tracker.id === trackerId) && (
                    <option value={trackerId}>ID {trackerId}（一覧を取ると名前が出ます）</option>
                  )}
                  {trackers.map((tracker) => (
                    <option key={tracker.id} value={tracker.id}>{tracker.name}</option>
                  ))}
                </select>
              </label>
              <div className="redmine-muted">プロジェクトは「{UNIT_TRACKER_NAME}」で登録します（Redmine に無ければ上のトラッカー）</div>

              <fieldset className="settings-field redmine-sync-trackers">
                <legend>同期の対象にするトラッカー（「自分のチケット」に出すもの。選ばなければすべて）</legend>
                {syncTrackerNames.map((name) => (
                  <label key={name} className="redmine-check">
                    <input
                      type="checkbox"
                      checked={syncTrackers.includes(name)}
                      onChange={(event) => toggleSyncTracker(name, event.target.checked)}
                    />
                    <span>{name}</span>
                    {remote && !trackers.some((tracker) => tracker.name === name) && (
                      <span className="redmine-muted">Redmine にありません</span>
                    )}
                  </label>
                ))}
              </fieldset>

              <label className="settings-field">
                <span>アプリで完了にしたものを送るとき、チケットのステータスを</span>
                <select
                  className="settings-input"
                  value={closedStatusId ?? ''}
                  onChange={(event) => setClosedStatusId(Number(event.target.value) || null)}
                >
                  <option value="">変えない（進捗率だけ 100% にする）</option>
                  {closedStatusId !== null && !closedStatuses.some((status) => status.id === closedStatusId) && (
                    <option value={closedStatusId}>ID {closedStatusId}（一覧を取ると名前が出ます）</option>
                  )}
                  {closedStatuses.map((status) => (
                    <option key={status.id} value={status.id}>{status.name} にする</option>
                  ))}
                </select>
              </label>
              {suggestedClosed && (
                <div className="redmine-suggest">
                  <span>
                    おすすめ: 選ぶと、アプリで完了にしたチケットが Redmine でも終わったことになります。
                    「変えない」のままだと、進捗率だけ 100% になり、ステータスは「新規」などのまま残ります。
                  </span>
                  <button type="button" className="btn" onClick={() => setClosedStatusId(suggestedClosed.id)}>
                    「{suggestedClosed.name}」にする
                  </button>
                </div>
              )}

              <label className="settings-field">
                <span>説明の工程の行の印（工程とチェックボックスを結び付けるため）</span>
                <select
                  className="settings-input"
                  value={stepMarker}
                  onChange={(event) => setStepMarker(event.target.value as RedmineStepMarker)}
                >
                  <option value="bracket">[g123] と書く（どの書式の Redmine でも使える）</option>
                  <option value="comment">&lt;!-- g123 --&gt; と書いて隠す（書式が CommonMark / Markdown の Redmine だけ）</option>
                </select>
              </label>
              <div className="settings-note">
                隠す書き方は、Redmine の書式が Textile だとそのまま文字で見えてしまいます。どちらの書き方でも読めるので、
                途中で変えても大丈夫です（次に工程を送ったときに書き直します）。
          </div>

              <label className="settings-field">
                <span>Redmine の変更を自動で確かめる間隔（分。0 なら確かめない）</span>
                <input
                  className="settings-input"
                  type="number"
                  min={0}
                  max={1440}
                  value={autoCheck}
                  onChange={(event) => setAutoCheck(event.target.value)}
                />
              </label>
              <div className="settings-note">
                自動の確認では、変更があると右下でお知らせし、ツールバーの「Redmine 同期」に件数を出します。
                取り込むかどうかは「Redmine 同期」で1件ずつ選びます（勝手には書き換えません）。
          </div>
            </div>
          </div>
          {error && <div className="settings-error">{error}</div>}
        </div>
        <div className="settings-modal-footer">
          <button className="btn" onClick={() => onClose()}>キャンセル</button>
          <button className="btn primary" disabled={busy} onClick={() => void handleSave()}>保存</button>
        </div>
      </div>
    </div>
  );
}
