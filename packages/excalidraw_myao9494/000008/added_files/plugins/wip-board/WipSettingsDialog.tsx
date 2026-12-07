/**
 * WIP ボードの設定画面（図面の隣の <図面名>.wip.json を編集する）
 *
 * 3 人共通の値だけを扱う。API トークンは各 PC の環境変数 REDMINE_API_KEY で、ここには出さない（「API キーを設定」で
 * この PC の環境変数に保存する画面を開く）。
 * 保存の前にバックエンドが形を確かめ、正しくなければ理由を出してファイルは変えない。
 * 「接続テスト」は接続確認スクリプトと同じ確認を、この PC の API キーで行う（読み取りだけ）。
 */
import React, { useState } from 'react';

import { ApiKeyDialog } from './ApiKeyDialog';
import { checkConnection, saveWipConfig } from './api';
import { DEFAULT_START_SOON_DAYS } from './normalize';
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
  const [projects, setProjects] = useState(config.redmine.projects.join(', '));
  const [defaultProject, setDefaultProject] = useState(config.redmine.defaultProject ?? '');
  const [trackerId, setTrackerId] = useState(config.redmine.trackerId?.toString() ?? '');
  const [customFields, setCustomFields] = useState(
    Object.entries(config.redmine.customFields).map(([id, value]) => `${id}=${value}`).join('\n'),
  );
  const [includeParents, setIncludeParents] = useState(Boolean(config.redmine.includeParentIssues));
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

  const projectList = projects.split(',').map((p) => p.trim()).filter(Boolean);
  const updateMember = (index: number, changes: Partial<WipMember>) =>
    setMembers((list) => list.map((m, i) => (i === index ? { ...m, ...changes } : m)));

  const save = async () => {
    setError(null);
    const keys = members.map((m) => m.key.trim());
    if (keys.some((key) => !key)) return setError('人の ID（key）を入れてください');
    if (new Set(keys).size !== keys.length) return setError('人の ID（key）が重なっています');
    if (!projectList.length) return setError('取り込むプロジェクトを 1 つ以上入れてください');
    const next: WipConfig = {
      ...config,
      redmine: {
        url: url.trim(),
        projects: projectList,
        defaultProject: defaultProject || null,
        trackerId: trackerId.trim() ? Number(trackerId) : null,
        customFields: parseCustomFields(customFields),
        includeParentIssues: includeParents,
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
          <label>
            取り込むプロジェクト（識別子をカンマ区切り）
            <input value={projects} onChange={(e) => setProjects(e.target.value)} placeholder="team-tasks, quality" />
          </label>
          <label>
            ボードから登録するときの既定のプロジェクト
            <select value={defaultProject} onChange={(e) => setDefaultProject(e.target.value)}>
              <option value="">（先頭のプロジェクト）</option>
              {projectList.map((p) => (
                <option key={p} value={p}>
                  {p}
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
          <label className="wip-settings__toggle">
            <input type="checkbox" checked={includeParents} onChange={(e) => setIncludeParents(e.target.checked)} />
            子チケットのある親（まとめ役）も取り込む（既定は取り込まず、子の付箋で動かす）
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
                    <input aria-label="名前" value={member.name} onChange={(e) => updateMember(index, { name: e.target.value })} />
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
                    <input
                      aria-label="Redmine のユーザー ID"
                      value={member.redmineUserId ?? ''}
                      inputMode="numeric"
                      onChange={(e) => updateMember(index, { redmineUserId: e.target.value ? Number(e.target.value) : null })}
                    />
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
