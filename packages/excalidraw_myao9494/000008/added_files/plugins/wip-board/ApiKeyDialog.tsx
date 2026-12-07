/**
 * Redmine の API キーを、この PC の環境変数 REDMINE_API_KEY に保存する画面（パネル・始める画面・設定画面の「API キーを設定」）
 *
 * - Windows はユーザー環境変数、Mac はシェルの設定ファイル（~/.zshrc など）に書く（バックエンドが OS で決める）
 * - Redmine の URL が分かっていれば、保存の前にそのキーで Redmine に問い合わせ、受け付けてもらえないキーは保存しない
 * - 動いているサーバーにもすぐ効くので、起動し直さなくてよい。キーは図面・設定ファイル・画面のどこにも残さない
 */
import React, { useEffect, useState } from 'react';

import { fetchApiKeyInfo, saveApiKey, type ApiKeyInfo } from './api';

interface Props {
  /** 試しに問い合わせる Redmine の URL（なければ試さずに保存する） */
  url: string | null;
  onSaved: (result: { target: string; userName: string | null }) => void;
  onClose: () => void;
}

const describe = (info: ApiKeyInfo) => {
  if (info.platform === 'windows') {
    return 'Windows のユーザー環境変数 REDMINE_API_KEY に保存します。動いているサーバーにはすぐ効き、次からは start_servers.bat をそのまま起動すれば使えます';
  }
  if (info.platform === 'mac') {
    return `${info.target} に「export REDMINE_API_KEY=…」の行を書きます（今の行があれば書き換え）。動いているサーバーにはすぐ効き、次からはターミナルで start_servers.sh を起動すれば使えます`;
  }
  return 'この OS では画面から保存できません。環境変数 REDMINE_API_KEY を手で設定して、サーバーを起動し直してください';
};

export const ApiKeyDialog: React.FC<Props> = ({ url, onSaved, onClose }) => {
  const [info, setInfo] = useState<ApiKeyInfo | null>(null);
  const [key, setKey] = useState('');
  const [reveal, setReveal] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const base = url?.trim().replace(/\/+$/, '') || null;

  useEffect(() => {
    let cancelled = false;
    fetchApiKeyInfo()
      .then((result) => !cancelled && setInfo(result))
      .catch((e: Error) => !cancelled && setError(e.message));
    return () => {
      cancelled = true;
    };
  }, []);

  const save = async () => {
    setError(null);
    if (!key.trim()) return setError('API キーを貼り付けてください');
    setSaving(true);
    try {
      onSaved(await saveApiKey(key.trim(), base));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setSaving(false);
    }
  };

  const canSave = info !== null && info.platform !== 'other' && !saving;
  return (
    <div className="wip-dialog-backdrop wip-dialog-backdrop--top">
      <div className="wip-dialog wip-settings wip-apikey" role="dialog" aria-modal="true" aria-label="API キーを設定">
        <h2>Redmine の API キーを設定</h2>
        <p className="wip-dialog__note">
          Redmine の右上「個人設定」→ 右の「API アクセスキー」の「表示」で出る値を貼り付けます
          {base && (
            <>
              （
              <a href={`${base}/my/account`} target="_blank" rel="noreferrer">
                個人設定を開く
              </a>
              ）
            </>
          )}
          。キーはこの PC だけに保存し、図面や共有フォルダには書きません
        </p>
        <label className="wip-apikey__input">
          API キー
          <input
            aria-label="API キー"
            type={reveal ? 'text' : 'password'}
            value={key}
            autoComplete="off"
            spellCheck={false}
            onChange={(e) => setKey(e.target.value)}
            onKeyDown={(e) => e.key === 'Enter' && canSave && void save()}
            autoFocus
          />
        </label>
        <label className="wip-settings__toggle">
          <input type="checkbox" checked={reveal} onChange={(e) => setReveal(e.target.checked)} />
          キーを表示する
        </label>
        {info && <p className={info.platform === 'other' ? 'wip-dialog__warning' : 'wip-dialog__note'} aria-label="保存先">{describe(info)}</p>}
        {error && (
          <p className="wip-dialog__warning" role="alert">
            {error}
          </p>
        )}
        <div className="wip-dialog__buttons">
          <button type="button" onClick={onClose}>
            キャンセル
          </button>
          <button type="button" onClick={() => void save()} disabled={!canSave}>
            {saving ? (base ? 'Redmine で確かめています…' : '保存中…') : base ? 'Redmine で確かめて保存' : '保存'}
          </button>
        </div>
      </div>
    </div>
  );
};
