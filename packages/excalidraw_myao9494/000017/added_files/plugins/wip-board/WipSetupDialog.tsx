/**
 * 「WIP ボードを始める」画面（ハンバーガーメニューから開く。設定のない図面だけ）
 *
 * Redmine から読んだ値を下書きにして、確認して「作成してボードを描く」を押すだけにする。
 * - URL: 前回作ったときの値（このブラウザ）→ 各 PC の環境変数 REDMINE_URL の順に下書きにし、開いたらすぐ接続を確かめる
 * - プロジェクト: Redmine の一覧から、メイン（担当者を問わず全部取り込む）とサブ（ボードの人にアサインされたものだけ）を
 *   それぞれ複数選ぶ（ProjectPicker。検索欄つき）。最初に選んだメインが登録の既定（メインがなければサブの先頭）。
 *   メインに選んだものはサブでは選べない
 * - 人: 選んだプロジェクトのメンバーから選ぶ（API キーの持ち主がいちばん上で、最初から選んである）。
 *   メンバーにいない人は「人を手で足す」で足し、ユーザー ID は名前で検索して選ぶ（メンバーを読めない Redmine では数字で入れる）
 * - 列とステータス: Redmine のステータス一覧から選ぶ（既定の名前があれば下書き）
 * - 登録のトラッカー: Redmine の一覧から選ぶ（「タスク」「機能」があれば下書き。なければ Redmine の既定）
 * 作るのは図面の隣の .wip.json だけ（すでにあれば上書きしない）。API キーは書かない。
 */
import React, { useEffect, useMemo, useRef, useState } from 'react';

import {
  createWipConfig,
  fetchProjectMembers,
  fetchSetupDefaults,
  probeRedmine,
  type SetupMember,
  type SetupProbe,
} from './api';
import {
  buildSetupConfig,
  defaultColumns,
  defaultTracker,
  draftUrlOnOpen,
  loadLastUrl,
  orderWithMeFirst,
  saveLastUrl,
  SETUP_COLORS,
  setupProblems,
  STATUS_COLUMNS,
  type SetupInput,
} from './setupConfig';
import { ProjectPicker } from './ProjectPicker';
import { MemberNameInput } from './MemberNameInput';
import { UserIdPicker } from './UserIdPicker';
import type { WipConfig } from './types';
import { ApiKeyDialog } from './ApiKeyDialog';

interface Props {
  filepath: string;
  onCreated: (config: WipConfig) => void;
  onClose: () => void;
}

interface ManualMember {
  name: string;
  id: string;
  wipLimit: number;
}

const fileName = (path: string) => path.split(/[\\/]/).pop() ?? path;
const configName = (path: string) => fileName(path).replace(/(\.excalidraw\.md|\.excalidraw|\.md)$/, '') + '.wip.json';

export const WipSetupDialog: React.FC<Props> = ({ filepath, onCreated, onClose }) => {
  const [url, setUrl] = useState('');
  const [tokenConfigured, setTokenConfigured] = useState(true);
  const [settingApiKey, setSettingApiKey] = useState(false);
  const [probing, setProbing] = useState(false);
  // 下書きが届く前に URL を入れたか（入れていたら下書きで上書きしない）
  const urlTyped = useRef(false);
  const [probe, setProbe] = useState<SetupProbe | null>(null);
  const [probeError, setProbeError] = useState<string | null>(null);
  const [projects, setProjects] = useState<string[]>([]);
  const [subProjects, setSubProjects] = useState<string[]>([]);
  const [candidates, setCandidates] = useState<SetupMember[]>([]);
  const [membersError, setMembersError] = useState<string | null>(null);
  const [checked, setChecked] = useState<number[]>([]);
  const [limits, setLimits] = useState<Record<number, number>>({});
  const [manual, setManual] = useState<ManualMember[]>([]);
  const [columns, setColumns] = useState<Record<string, string>>({});
  const [trackerId, setTrackerId] = useState<number | null>(null);
  const [problems, setProblems] = useState<string[]>([]);
  const [creating, setCreating] = useState(false);

  const connect = async (target: string) => {
    if (!target.trim()) return;
    setProbing(true);
    setProbeError(null);
    try {
      const result = await probeRedmine(target);
      setProbe(result);
      setColumns(defaultColumns(result.statuses));
      setTrackerId(defaultTracker(result.trackers ?? []));
      setChecked([result.me.id]);
      // 見えるプロジェクトが 1 つだけなら、それを選んでおく
      setProjects(result.projects.length === 1 ? [result.projects[0].identifier] : []);
      setSubProjects([]);
    } catch (error) {
      setProbe(null);
      setProbeError((error as Error).message);
    } finally {
      setProbing(false);
    }
  };

  // 開いたら下書きの URL を決めて、すぐ接続を確かめる
  useEffect(() => {
    let cancelled = false;
    fetchSetupDefaults()
      .then((defaults) => {
        if (cancelled) return;
        setTokenConfigured(defaults.tokenConfigured);
        const first = draftUrlOnOpen({ typed: urlTyped.current, lastUrl: loadLastUrl(), defaultUrl: defaults.url });
        if (first === null) return;
        setUrl(first);
        if (first && defaults.tokenConfigured) void connect(first);
      })
      .catch((error: Error) => !cancelled && setProbeError(error.message));
    return () => {
      cancelled = true;
    };
    // 開いたときに 1 回だけ
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  // プロジェクト（メイン・サブ）を選んだら、そのメンバーを読む
  const allProjects = useMemo(() => [...projects, ...subProjects], [projects, subProjects]);
  useEffect(() => {
    if (!probe) return undefined;
    if (!allProjects.length) {
      setCandidates(orderWithMeFirst([{ id: probe.me.id, name: probe.me.name }], probe.me.id));
      return undefined;
    }
    let cancelled = false;
    setMembersError(null);
    fetchProjectMembers(url, allProjects)
      .then((members) => {
        if (cancelled) return;
        const withMe = members.some((m) => m.id === probe.me.id) ? members : [{ id: probe.me.id, name: probe.me.name }, ...members];
        setCandidates(orderWithMeFirst(withMe, probe.me.id));
      })
      .catch((error: Error) => {
        if (cancelled) return;
        setMembersError(error.message);
        setCandidates([{ id: probe.me.id, name: probe.me.name }]);
      });
    return () => {
      cancelled = true;
    };
    // url は接続し直したときに probe ごと変わる
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [probe, allProjects]);

  const input: SetupInput = useMemo(
    () => ({
      url,
      projects,
      subProjects,
      members: [
        ...candidates
          .filter((member) => checked.includes(member.id))
          .map((member) => ({ id: member.id, name: member.name, wipLimit: limits[member.id] ?? 2 })),
        ...manual.map((member) => ({ id: member.id.trim() ? Number(member.id) : Number.NaN, name: member.name, wipLimit: member.wipLimit })),
      ],
      columns,
      trackerId,
    }),
    [url, projects, subProjects, candidates, checked, limits, manual, columns, trackerId],
  );
  const colorOf = (index: number) => SETUP_COLORS[index % SETUP_COLORS.length];
  const selectedIndex = (id: number) => input.members.findIndex((member) => member.id === id);

  const toggle = (list: string[], identifier: string) =>
    list.includes(identifier) ? list.filter((p) => p !== identifier) : [...list, identifier];
  const toggleProject = (identifier: string) => {
    setProjects((list) => toggle(list, identifier));
    setSubProjects((list) => list.filter((p) => p !== identifier)); // メインに選んだらサブからは外す
  };
  const blockedInSub = new Map(projects.map((identifier) => [identifier, 'メインで選択中']));
  const toggleMember = (id: number) =>
    setChecked((list) => (list.includes(id) ? list.filter((m) => m !== id) : [...list, id]));

  const create = async () => {
    const found = setupProblems(input);
    setProblems(found);
    if (found.length) return;
    setCreating(true);
    try {
      const config = await createWipConfig(filepath, buildSetupConfig(input));
      saveLastUrl(url);
      onCreated(config);
    } catch (error) {
      setProblems([(error as Error).message]);
    } finally {
      setCreating(false);
    }
  };

  return (
    <div className="wip-dialog-backdrop">
      <div className="wip-dialog wip-settings wip-setup" role="dialog" aria-modal="true" aria-label="WIP ボードを始める">
        <h2>WIP ボードを始める</h2>
        <p className="wip-dialog__note">
          {fileName(filepath)} の隣に <code>{configName(filepath)}</code> を作ります（3 人共通）。API キーは各 PC の環境変数
          REDMINE_API_KEY で、ファイルには書きません
        </p>

        <section>
          <h3>Redmine</h3>
          <div className="wip-setup__url">
            <input
              aria-label="Redmine の URL"
              value={url}
              onChange={(e) => {
                urlTyped.current = true;
                setUrl(e.target.value);
              }}
              onKeyDown={(e) => e.key === 'Enter' && void connect(url)}
              placeholder="https://redmine.example.co.jp"
            />
            <button type="button" onClick={() => void connect(url)} disabled={probing}>
              {probing ? '確認中…' : '接続'}
            </button>
          </div>
          {!tokenConfigured && (
            <p className="wip-dialog__warning" role="alert">
              この PC に Redmine の API キー（環境変数 REDMINE_API_KEY）がありません
              <button type="button" onClick={() => setSettingApiKey(true)}>
                API キーを設定
              </button>
            </p>
          )}
          {probeError && (
            <p className="wip-dialog__warning" role="alert">
              {probeError}
              {/* この PC の REDMINE_URL と違う・まだ無いときは、キーを入れ直すと URL もいっしょに保存できる */}
              {tokenConfigured && probeError.includes('REDMINE_URL') && (
                <button type="button" onClick={() => setSettingApiKey(true)}>
                  API キーを設定
                </button>
              )}
            </p>
          )}
          {probe && (
            <p className="wip-setup__ok" aria-label="接続の結果">
              接続できました（{probe.me.name} さんの API キー）
            </p>
          )}
        </section>

        {probe && (
          <>
            <section>
              <h3>取り込むプロジェクト</h3>
              <p className="wip-dialog__note">
                メイン: 担当者を問わず（担当者なし・ボードの人以外も）、すべてのタスクを取り込む。サブ: ボードの人それぞれにアサインされたタスクだけを取り込む
                （担当がボードの人でなくなったタスクは、同期で「管理対象外」の印を付ける）
              </p>
              <h4>メイン（担当者を問わず、すべてのタスク）</h4>
              <ProjectPicker
                label="メインのプロジェクト"
                projects={probe.projects}
                selected={projects}
                onToggle={toggleProject}
                tagFor={(identifier) => (projects[0] === identifier ? '登録の既定' : null)}
              />
              <h4>サブ（ボードの人のタスクだけ）</h4>
              <ProjectPicker
                label="サブのプロジェクト"
                projects={probe.projects}
                selected={subProjects}
                onToggle={(identifier) => setSubProjects((list) => toggle(list, identifier))}
                blockedBy={blockedInSub}
                tagFor={(identifier) => (!projects.length && subProjects[0] === identifier ? '登録の既定' : null)}
              />
              <label className="wip-settings__inline">
                <span>登録するときのトラッカー</span>
                <select
                  aria-label="登録するときのトラッカー"
                  value={trackerId ?? ''}
                  onChange={(e) => setTrackerId(e.target.value ? Number(e.target.value) : null)}
                >
                  <option value="">（Redmine の既定）</option>
                  {(probe.trackers ?? []).map((tracker) => (
                    <option key={tracker.id} value={tracker.id}>
                      {tracker.name}
                    </option>
                  ))}
                </select>
              </label>
            </section>

            <section>
              <h3>人（上から段の順）</h3>
              {membersError && <p className="wip-dialog__warning" role="alert">{membersError}</p>}
              <table className="wip-settings__members">
                <thead>
                  <tr>
                    <th />
                    <th>名前</th>
                    <th>Redmine のユーザー ID</th>
                    <th>色</th>
                    <th>WIP 上限</th>
                  </tr>
                </thead>
                <tbody>
                  {candidates.map((member) => {
                    const index = selectedIndex(member.id);
                    return (
                      <tr key={member.id}>
                        <td>
                          <input
                            type="checkbox"
                            aria-label={`${member.name}を段にする`}
                            checked={checked.includes(member.id)}
                            onChange={() => toggleMember(member.id)}
                          />
                        </td>
                        <td>
                          {member.name}
                          {member.id === probe.me.id && <span className="wip-setup__tag">あなた</span>}
                        </td>
                        <td>{member.id}</td>
                        <td>{index >= 0 && <span className="wip-panel__swatch" style={{ background: colorOf(index) }} />}</td>
                        <td>
                          {index >= 0 && (
                            <input
                              aria-label={`${member.name}の WIP 上限`}
                              value={limits[member.id] ?? 2}
                              inputMode="numeric"
                              onChange={(e) => setLimits((all) => ({ ...all, [member.id]: Number(e.target.value) || 0 }))}
                            />
                          )}
                        </td>
                      </tr>
                    );
                  })}
                  {manual.map((member, row) => {
                    const index = candidates.filter((c) => checked.includes(c.id)).length + row;
                    const update = (changes: Partial<ManualMember>) =>
                      setManual((list) => list.map((m, i) => (i === row ? { ...m, ...changes } : m)));
                    return (
                      <tr key={`manual-${row}`}>
                        <td>
                          <button type="button" aria-label="この人を外す" onClick={() => setManual((list) => list.filter((_, i) => i !== row))}>
                            ×
                          </button>
                        </td>
                        <td>
                          <MemberNameInput
                            value={member.name}
                            candidates={membersError ? null : candidates}
                            onChange={(name) => update({ name })}
                            onPick={(user) => update({ name: user.name, id: String(user.id) })}
                          />
                        </td>
                        <td>
                          {membersError ? (
                            <input aria-label="Redmine のユーザー ID" value={member.id} inputMode="numeric" onChange={(e) => update({ id: e.target.value })} />
                          ) : (
                            <UserIdPicker
                              value={member.id.trim() ? Number(member.id) : null}
                              candidates={candidates}
                              onChange={(id, user) =>
                                update({ id: id === null ? '' : String(id), ...(user && !member.name.trim() ? { name: user.name } : {}) })
                              }
                            />
                          )}
                        </td>
                        <td>
                          <span className="wip-panel__swatch" style={{ background: colorOf(index) }} />
                        </td>
                        <td>
                          <input aria-label="WIP 上限" value={member.wipLimit} inputMode="numeric" onChange={(e) => update({ wipLimit: Number(e.target.value) || 0 })} />
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
              <button type="button" onClick={() => setManual((list) => [...list, { name: '', id: '', wipLimit: 2 }])}>
                人を手で足す
              </button>
            </section>

            <section>
              <h3>列と Redmine のステータス</h3>
              {STATUS_COLUMNS.map((column) => (
                <label key={column.key} className="wip-settings__inline">
                  <span>{column.label}</span>
                  <select
                    aria-label={`${column.label}のステータス`}
                    value={columns[column.key] ?? ''}
                    onChange={(e) => setColumns((all) => ({ ...all, [column.key]: e.target.value }))}
                  >
                    <option value="">（選ぶ）</option>
                    {probe.statuses.map((status) => (
                      <option key={status} value={status}>
                        {status}
                      </option>
                    ))}
                  </select>
                </label>
              ))}
            </section>
          </>
        )}

        {problems.length > 0 && (
          <ul className="wip-dialog__warning" role="alert">
            {problems.map((problem) => (
              <li key={problem}>{problem}</li>
            ))}
          </ul>
        )}
        <div className="wip-dialog__buttons">
          <button type="button" onClick={onClose}>
            キャンセル
          </button>
          <button type="button" onClick={() => void create()} disabled={!probe || creating}>
            {creating ? '作成中…' : '作成してボードを描く'}
          </button>
        </div>
      </div>
      {settingApiKey && (
        <ApiKeyDialog
          url={url.trim() || null}
          onClose={() => setSettingApiKey(false)}
          onSaved={() => {
            setSettingApiKey(false);
            setTokenConfigured(true);
            void connect(url);
          }}
        />
      )}
    </div>
  );
};
