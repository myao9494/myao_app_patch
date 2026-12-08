/**
 * WIP ボードの図面の、保存のたびの人ごとの控え（バックアップ）
 *
 * 図面はファイルサーバー（共有フォルダ）にあり、サーバーが不安定なときにも保存する。万一に備えて、本体が図面を書く直前
 * （DrawPluginProps.subscribeSave。書き込みが失敗しても呼ばれる）に、書こうとした内容をこの PC のローカルのフォルダへ控える
 * （バックエンドの backend/plugins/wip_board/backup.py。人ごと・図面ごとに 20 ファイルまで）。
 * - WIP の設定（<図面名>.wip.json）がある図面だけ。無い図面では何もしない（今まで通り）
 * - 人は /api/wip/me の memberKey（API キーの持ち主）。わかったら図面ごとに localStorage に覚え、Redmine や共有フォルダに
 *   つながらないときもそれを使う。一度もわからなければ null（バックエンドがこの PC のログイン名にする）
 * - 控えの失敗は、本来の保存を止めない（コンソールに出すだけ）
 */
import { useEffect, useRef } from 'react';

import { fetchMe, postBackup } from './api';

/** 本体の PluginSaveEvent と同じ形（本体のコードは import しない） */
export interface SaveEvent {
  filePath: string;
  data: unknown;
}

export type SubscribeSave = (listener: (event: SaveEvent) => void) => () => void;

const memberStorageKey = (filepath: string) => `wip-backup-member:${filepath}`;

export const rememberedMember = (filepath: string): string | null => {
  try {
    return window.localStorage.getItem(memberStorageKey(filepath));
  } catch {
    return null;
  }
};

const rememberMember = (filepath: string, member: string) => {
  try {
    window.localStorage.setItem(memberStorageKey(filepath), member);
  } catch {
    // 覚えられなくても、次の保存でまた聞く
  }
};

export const useSaveBackup = (
  subscribeSave: SubscribeSave | undefined,
  currentFilePath: string | null,
  enabled: boolean,
): void => {
  const memberRef = useRef<string | null>(null);

  // 人を覚えておく（前に覚えたものをすぐ使い、つながれば聞き直す）
  useEffect(() => {
    if (!enabled || !currentFilePath) return undefined;
    let cancelled = false;
    memberRef.current = rememberedMember(currentFilePath);
    fetchMe(currentFilePath)
      .then((me) => {
        if (cancelled || !me.memberKey) return;
        memberRef.current = me.memberKey;
        rememberMember(currentFilePath, me.memberKey);
      })
      .catch(() => {
        // Redmine・共有フォルダにつながらない。覚えている人（無ければ PC のログイン名）で控える
      });
    return () => {
      cancelled = true;
    };
  }, [enabled, currentFilePath]);

  useEffect(() => {
    if (!subscribeSave || !enabled || !currentFilePath) return undefined;
    return subscribeSave((event) => {
      if (event.filePath !== currentFilePath) return;
      postBackup(event.filePath, memberRef.current, event.data).catch((error: Error) => {
        console.warn('[wip-board] 保存の控えを作れませんでした（保存は続けます）', error.message);
      });
    });
  }, [subscribeSave, enabled, currentFilePath]);
};
