/**
 * WIP ボードの設定画面（図面の隣の <図面名>.wip.json を編集する）
 *
 * 3 人共通の値だけを扱う。API トークンは各 PC の環境変数 REDMINE_API_KEY で、ここには出さない（「API キーを設定」で
 * この PC の環境変数に保存する画面を開く）。
 * 保存の前にバックエンドが形を確かめ、正しくなければ理由を出してファイルは変えない。
 * 「接続テスト」は接続確認スクリプトと同じ確認を、この PC の API キーで行う（読み取りだけ）。
 * 人の「Redmine のユーザー ID」は、開いたときに取り込むプロジェクトのメンバーを読み、名前で検索して選ぶ（UserIdPicker）。
 * 「名前」の欄でも候補を出し、選ぶと名前とユーザー ID の両方を入れる（MemberNameInput）。
 * メンバーを読めないとき（API キーがない・権限がない）は、今まで通り ID を数字で入れる。
 * 取り込むプロジェクトは、メイン（担当者を問わず全部取り込む）とサブ（ボードの人にアサインされたものだけ）に分けて、
 * 開いたときに読んだ Redmine の一覧から選ぶ（ProjectPicker。検索欄つき）。一覧を読めないときは識別子をカンマ区切りで入れる。
 */
import React, { useEffect, useState } from 'react';

import { ApiKeyDialog } from './ApiKeyDialog';
import { checkConnection, fetchProjectMembers, probeRedmine, saveWipConfig } from './api';
import { ProjectPicker } from './ProjectPicker';
import type { ProjectOption, UserOption } from './pickerSearch';
import { MemberNameInput } from './MemberNameInput';
import { UserIdPicker } from './UserIdPicker';
import { DEFAULT_START_SOON_DAYS } from './normalize';
import { DEFAULT_SYNC_TRACKERS, DEFAULT_UNIT_TRACKERS, syncTrackerOptions, unitTrackersNotSynced } from './setupConfig';
import { COLUMNS, type WipConfig, type WipMember } from './types';

interface Props {
  filepath: string;
  config: WipConfig;
  /** この PC に API キーがあるか（値は受け取らない） */
  tokenConfigured: boolean;
  onApiKeySaved: () => void;
  onSaved: (config: WipConfig) => void;
  onClose: () => void;
}

const STATUS_COLUMNS = COLUMNS.filter((column) => column.key !== 'pool');

const parseCustomFields = (text: string): Record<string, string> =>
  Object.fromEntries(
    text
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean)
      .map((line) => {
        const [id, ...rest] = line.split('=');
        return [id.trim(), rest.join('=').trim()];
      }),
  );

export const WipSettingsDialog: React.FC<Props> = ({ filepath, config, tokenConfigured, onApiKeySaved, onSaved, onClose }) => {
  const [url, setUrl] = useState(config.redmine.url);
  const [mainProjects, setMainProjects] = useState<string[]>(config.redmine.projects);
  const [subProjects, setSubProjects] = useState<string[]>(config.redmine.subProjects ?? []);
  // Redmine のプロジェクトの一覧（開いたときに読む）。null なら読めていない（識別子をカンマ区切りで入れる）
  const [remoteProjects, setRemoteProjects] = useState<ProjectOption[] | null>(null);
  // 一覧を読めないときに手で入れる欄の文字（入力中のカンマを消さないよう、文字のまま持つ）
  const [mainText, setMainText] = useState(config.redmine.projects.join(', '));
  const [subText, setSubText] = useState((config.redmine.subProjects ?? []).join(', '));
  const [defaultProject, setDefaultProject] = useState(config.redmine.defaultProject ?? '');
  const [trackerId, setTrackerId] = useState(config.redmine.trackerId?.toString() ?? '');
  const [customFields, setCustomFields] = useState(
    Object.entries(config.redmine.customFields).map(([id, value]) => `${id}=${value}`).join('\n'),
  );
  const [includeParents, setIncludeParents] = useState(Boolean(config.redmine.includeParentIssues));
  const [syncTrackers, setSyncTrackers] = useState<string[]>(config.redmine.syncTrackers ?? DEFAULT_SYNC_TRACKERS);
  const [unitTrackers, setUnitTrackers] = useState<string[]>(config.redmine.unitTrackers ?? DEFAULT_UNIT_TRACKERS);
  // Redmine のトラッカーの名前（開いたときに読む）。null なら読めていない
  const [remoteTrackers, setRemoteTrackers] = useState<string[] | null>(null);
  const [retention, setRetention] = useState(config.doneRetentionDays.toString());
  const [soonDays, setSoonDays] = useState((config.startSoonDays ?? DEFAULT_START_SOON_DAYS).toString());
  const [columns, setColumns] = useState<Record<string, string>>({ ...config.columns });
  const [members, setMembers] = useState<(WipMember & { isNew?: boolean })[]>(config.members.map((m) => ({ ...m })));
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [check, setCheck] = useState<{ ok: boolean; lines: string[] } | null>(null);
  const [checking, setChecking] = useState(false);
  const [settingApiKey, setSettingApiKey] = useState(false);
  const [apiKeyNote, setApiKeyNote] = useState<string | null>(null);
  // ユーザー ID を名前で選ぶための候補（取り込むプロジェクトのメンバー）。null なら読めていない（数字で入れる）
  const [candidates, setCandidates] = useState<UserOption[] | null>(null);
  const [candidatesNote, setCandidatesNote] = useState<string | null>(null);

  // 開いたときに 1 回、Redmine のプロジェクトの一覧と、保存してある URL・プロジェクトのメンバーを読む
  useEffect(() => {
    const configured = [...config.redmine.projects, ...(config.redmine.subProjects ?? [])];
    if (tokenConfigured && config.redmine.url) {
      probeRedmine(config.redmine.url)
        .then((result) => {
          setRemoteProjects(result.projects);
          setRemoteTrackers((result.trackers ?? []).map((tracker) => tracker.name));
        })
        .catch(() => setRemoteProjects(null));
    }
    if (!tokenConfigured || !config.redmine.url || !configured.length) {
      setCandidatesNote('Redmine のメンバーを読めないので、ユーザー ID は数字で入れてください（API キー・URL・プロジェクトを確かめてください）');
      return undefined;
    }
    let cancelled = false;
    fetchProjectMembers(config.redmine.url, configured)
      .then((members) => !cancelled && setCandidates(members))
      .catch((e: Error) => !cancelled && setCandidatesNote(`${e.message}（ユーザー ID は数字で入れてください）`));
    return () => {
      cancelled = true;
    };
    // 開いたときに 1 回だけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // Esc で閉じる（閉じるボタンと同じく、保存せずに閉じる）。どこにフォーカスがあっても効くよう window で受ける。
  // 候補の一覧・入力中の検索が先に Esc を使ったとき（preventDefault）は閉じない。API キーの画面が上にあれば、そちらだけ閉じる
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' || event.defaultPrevented || event.isComposing) return;
      event.preventDefault();
      if (settingApiKey) setSettingApiKey(false);
      else onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [settingApiKey, onClose]);

  const splitList = (text: string) => text.split(',').map((p) => p.trim()).filter(Boolean);
  const toggle = (list: string[], identifier: string) =>
    list.includes(identifier) ? list.filter((p) => p !== identifier) : [...list, identifier];
  const subList = subProjects.filter((p) => !mainProjects.includes(p)); // 重なればメイン
  const projectList = [...mainProjects, ...subList];
  const trackerOptions = syncTrackerOptions(remoteTrackers ?? [], syncTrackers);
  const unitTrackerOptions = syncTrackerOptions(remoteTrackers ?? [], unitTrackers);
  const unitsNotSynced = unitTrackersNotSynced(unitTrackers, syncTrackers);
  const updateMember = (index: number, changes: Partial<WipMember>) =>
    setMembers((list) => list.map((m, i) => (i === index ? { ...m, ...changes } : m)));

  const save = async () => {
    setError(null);
    const keys = members.map((m) => m.key.trim());
    if (keys.some((key) => !key)) return setError('人の ID（key）を入れてください');
    if (new Set(keys).size !== keys.length) return setError('人の ID（key）が重なっています');
    if (!projectList.length) return setError('取り込むプロジェクト（メインかサブ）を 1 つ以上入れてください');
    const next: WipConfig = {
      ...config,
      redmine: {
        url: url.trim(),
        projects: mainProjects,
        subProjects: subList,
        defaultProject: defaultProject && projectList.includes(defaultProject) ? defaultProject : null,
        trackerId: trackerId.trim() ? Number(trackerId) : null,
        customFields: parseCustomFields(customFields),
        includeParentIssues: includeParents,
        // Redmine の並びで保存する
        syncTrackers: trackerOptions.filter((name) => syncTrackers.includes(name)),
        unitTrackers: unitTrackerOptions.filter((name) => unitTrackers.includes(name)),
      },
      members: members.map(({ isNew: _isNew, ...m }) => ({
        ...m,
        key: m.key.trim(),
        name: m.name.trim(),
        redmineUserId: m.redmineUserId === null || Number.isNaN(m.redmineUserId) ? null : m.redmineUserId,
      })),
      columns,
      doneRetentionDays: Number(retention),
      startSoonDays: Math.max(0, Math.floor(Number(soonDays) || 0)),
    };
    setSaving(true);
    try {
      onSaved(await saveWipConfig(filepath, next));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const runCheck = async () => {
    setChecking(true);
    try {
      setCheck(await checkConnection(filepath));
    } catch (e) {
      setCheck({ ok: false, lines: [(e as Error).message] });
    } finally {
      setChecking(false);
    }
  };

  return (
    <div className="wip-dialog-backdrop">
      <div className="wip-dialog wip-settings" role="dialog" aria-modal="true" aria-label="WIP ボードの設定">
        <h2>WIP ボードの設定</h2>
        <p className="wip-dialog__note">3 人共通（図面の隣の .wip.json に保存）。API トークンは各 PC の環境変数 REDMINE_API_KEY です</p>
        <p className="wip-settings__apikey">
          <span>{apiKeyNote ?? (tokenConfigured ? 'この PC の API キー: 設定済み' : 'この PC の API キー: まだありません')}</span>
          <button type="button" onClick={() => setSettingApiKey(true)}>
            {tokenConfigured ? 'API キーを変更' : 'API キーを設定'}
          </button>
        </p>

        <section>
          <h3>Redmine</h3>
          <label>
            URL
            <input value={url} onChange={(e) => setUrl(e.target.value)} placeholder="http://redmine.example.local" />
          </label>
          <p className="wip-dialog__note">
            メイン: 担当者を問わず（担当者なし・ボードの人以外も）、すべてのタスクを取り込む。サブ: ボードの人それぞれにアサインされたタスクだけを取り込む
            （担当がボードの人でなくなったタスクは、同期で「管理対象外」の印を付ける）。同じプロジェクトは両方に入れられない（メインを優先）
          </p>
          {remoteProjects ? (
            <>
              <h4>メイン（担当者を問わず、すべてのタスク）</h4>
              <ProjectPicker
                label="メインのプロジェクト"
                projects={remoteProjects}
                selected={mainProjects}
                onToggle={(identifier) => {
                  setMainProjects((list) => toggle(list, identifier));
                  setSubProjects((list) => list.filter((p) => p !== identifier));
                }}
              />
              <h4>サブ（ボードの人のタスクだけ）</h4>
              <ProjectPicker
                label="サブのプロジェクト"
                projects={remoteProjects}
                selected={subList}
                onToggle={(identifier) => setSubProjects((list) => toggle(list, identifier))}
                blockedBy={new Map(mainProjects.map((identifier) => [identifier, 'メインで選択中']))}
              />
            </>
          ) : (
            <>
              <label>
                メインのプロジェクト（すべてのタスク。識別子をカンマ区切り）
                <input
                  aria-label="メインのプロジェクト（識別子）"
                  value={mainText}
                  onChange={(e) => {
                    setMainText(e.target.value);
                    setMainProjects(splitList(e.target.value));
                  }}
                  placeholder="team-tasks, quality"
                />
              </label>
              <label>
                サブのプロジェクト（ボードの人のタスクだけ。識別子をカンマ区切り）
                <input
                  aria-label="サブのプロジェクト（識別子）"
                  value={subText}
                  onChange={(e) => {
                    setSubText(e.target.value);
                    setSubProjects(splitList(e.target.value));
                  }}
                  placeholder="other-team"
                />
              </label>
            </>
          )}
          <label>
            ボードから登録するときの既定のプロジェクト
            <select value={defaultProject} onChange={(e) => setDefaultProject(e.target.value)}>
              <option value="">（メインの先頭。メインがなければサブの先頭）</option>
              {projectList.map((p) => (
                <option key={p} value={p}>
                  {mainProjects.includes(p) ? p : `${p}（サブ）`}
                </option>
              ))}
            </select>
          </label>
          <label>
            登録するときのトラッカー ID（空なら Redmine の既定）
            <input value={trackerId} onChange={(e) => setTrackerId(e.target.value)} inputMode="numeric" />
          </label>
          <label>
            登録するときのカスタムフィールドの既定値（1 行に「ID=値」）
            <textarea value={customFields} onChange={(e) => setCustomFields(e.target.value)} rows={2} placeholder="7=A-100" />
          </label>
          <fieldset className="wip-settings__trackers">
            <legend>同期の対象にするトラッカー（ボードに取り込むチケットの種類。選ばなければすべて）</legend>
            {trackerOptions.map((name) => (
              <label key={name} className="wip-settings__toggle">
                <input
                  type="checkbox"
                  checked={syncTrackers.includes(name)}
                  onChange={(e) =>
                    setSyncTrackers((list) => (e.target.checked ? [...list.filter((n) => n !== name), name] : list.filter((n) => n !== name)))
                  }
                />
                {name}
                {remoteTrackers && !remoteTrackers.includes(name) && '（Redmine にありません）'}
              </label>
            ))}
            {remoteTrackers === null && <p className="wip-dialog__note">Redmine のトラッカーの一覧を読めていません（選んであるものだけ出しています）</p>}
          </fieldset>
          <fieldset className="wip-settings__trackers">
            <legend>ユニットの領域に出す親のトラッカー（未完了の子を持てば、人の段ではなくユニットの領域に親子を階層で出す。いくつでも。選ばなければ出さない）</legend>
            {unitTrackerOptions.map((name) => (
              <label key={name} className="wip-settings__toggle">
                <input
                  type="checkbox"
                  checked={unitTrackers.includes(name)}
                  onChange={(e) =>
                    setUnitTrackers((list) => (e.target.checked ? [...list.filter((n) => n !== name), name] : list.filter((n) => n !== name)))
                  }
                />
                {name}
                {remoteTrackers && !remoteTrackers.includes(name) && '（Redmine にありません）'}
              </label>
            ))}
            {unitsNotSynced.length > 0 && (
              <p className="wip-dialog__note">
                {unitsNotSynced.join('・')} は同期の対象に入っていないので、ボードに取り込まれず、ユニットの領域にも出ません（上の「同期の対象にするトラッカー」でも選んでください）
              </p>
            )}
          </fieldset>
          <label className="wip-settings__toggle">
            <input type="checkbox" checked={includeParents} onChange={(e) => setIncludeParents(e.target.checked)} />
            子チケットのある親（まとめ役）も取り込む（既定は取り込まず、子の付箋で動かす。子と違うトラッカーの親（タスクの子を持つユニットなど）と、下の「ユニットの領域に出す親のトラッカー」の親は既定でも取り込む）
          </label>
        </section>

        <section>
          <h3>列と Redmine のステータス名</h3>
          {STATUS_COLUMNS.map((column) => (
            <label key={column.key} className="wip-settings__inline">
              <span>{column.label}</span>
              <input
                aria-label={`${column.label}のステータス名`}
                value={columns[column.key] ?? ''}
                onChange={(e) => setColumns((c) => ({ ...c, [column.key]: e.target.value }))}
              />
            </label>
          ))}
          <label className="wip-settings__inline">
            <span>Done を消すまでの日数</span>
            <input value={retention} onChange={(e) => setRetention(e.target.value)} inputMode="numeric" />
          </label>
          <label className="wip-settings__inline">
            <span>開始日の何日前から始める仕事にするか（それより前の付箋は斜線）</span>
            <input
              aria-label="始める仕事にする開始日の日数"
              value={soonDays}
              onChange={(e) => setSoonDays(e.target.value)}
              inputMode="numeric"
            />
          </label>
        </section>

        <section>
          <h3>人</h3>
          <table className="wip-settings__members">
            <thead>
              <tr>
                <th>名前</th>
                <th>ID（key）</th>
                <th>色</th>
                <th>Redmine のユーザー ID</th>
                <th>WIP 上限</th>
                <th />
              </tr>
            </thead>
            <tbody>
              {members.map((member, index) => (
                <tr key={index}>
                  <td>
                    {/* 名前を入れて候補から選ぶと、Redmine のユーザー ID も入る */}
                    <MemberNameInput
                      value={member.name}
                      candidates={candidates}
                      onChange={(name) => updateMember(index, { name })}
                      onPick={(user) => updateMember(index, { name: user.name, redmineUserId: user.id })}
                    />
                  </td>
                  <td>
                    {/* 段の要素 ID に使うので、今いる人の key は変えられない */}
                    <input
                      aria-label="ID（key）"
                      value={member.key}
                      readOnly={!member.isNew}
                      onChange={(e) => updateMember(index, { key: e.target.value })}
                    />
                  </td>
                  <td>
                    <input aria-label="色" type="color" value={member.color} onChange={(e) => updateMember(index, { color: e.target.value })} />
                  </td>
                  <td>
                    {candidates ? (
                      <UserIdPicker
                        value={member.redmineUserId}
                        candidates={candidates}
                        // 名前が空なら Redmine の名前も入れる
                        onChange={(id, user) =>
                          updateMember(index, { redmineUserId: id, ...(user && !member.name.trim() ? { name: user.name } : {}) })
                        }
                      />
                    ) : (
                      <input
                        aria-label="Redmine のユーザー ID"
                        value={member.redmineUserId ?? ''}
                        inputMode="numeric"
                        onChange={(e) => updateMember(index, { redmineUserId: e.target.value ? Number(e.target.value) : null })}
                      />
                    )}
                  </td>
                  <td>
                    <input
                      aria-label="WIP 上限"
                      value={member.wipLimit}
                      inputMode="numeric"
                      onChange={(e) => updateMember(index, { wipLimit: Number(e.target.value) || 0 })}
                    />
                  </td>
                  <td>
                    <button type="button" onClick={() => setMembers((list) => list.filter((_, i) => i !== index))}>
                      外す
                    </button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
          <button
            type="button"
            onClick={() =>
              setMembers((list) => [...list, { key: '', name: '', color: '#ffd8a8', redmineUserId: null, wipLimit: 2, isNew: true }])
            }
          >
            人を足す
          </button>
          {candidates ? (
            <p className="wip-dialog__note">Redmine のユーザーは、名前（またはユーザー ID）を入れて候補から選びます（取り込むプロジェクトのメンバー）</p>
          ) : (
            candidatesNote && <p className="wip-dialog__note">{candidatesNote}</p>
          )}
          <p className="wip-dialog__note">人を足したら、保存の後にパネルの「段を足す」でボードに段を足します。外した人の段は手で消してください</p>
        </section>

        <section>
          <h3>接続テスト</h3>
          <button type="button" onClick={() => void runCheck()} disabled={checking}>
            {checking ? '確認中…' : '接続テスト（この PC の API キーで、読み取りだけ）'}
          </button>
          {check && <pre className={check.ok ? 'wip-settings__check' : 'wip-settings__check wip-settings__check--ng'}>{check.lines.join('\n')}</pre>}
        </section>

        {error && <p className="wip-dialog__warning" role="alert">{error}</p>}
        <div className="wip-dialog__buttons">
          <button type="button" onClick={onClose}>
            閉じる
          </button>
          <button type="button" onClick={() => void save()} disabled={saving}>
            {saving ? '保存中…' : '保存'}
          </button>
        </div>
      </div>
      {settingApiKey && (
        <ApiKeyDialog
          url={url}
          onClose={() => setSettingApiKey(false)}
          onSaved={({ userName }) => {
            setSettingApiKey(false);
            setApiKeyNote(`この PC の API キー: 保存しました${userName ? `（${userName} さんのキー）` : ''}`);
            onApiKeySaved();
          }}
        />
      )}
    </div>
  );
};
