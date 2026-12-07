/**
 * Redmine の変更の自動の確認。
 *
 * 設定の間隔（分。0 ならしない）ごとに、つながっているチケットと比べ、Redmine 側で変わった項目
 * （Redmine だけ・両方・チケットが見つからない）を数える。件数が増えたら右下でお知らせする。
 * 取り込みはしない（「Redmine 同期」の画面で1件ずつ選ぶ）。
 */
import { useCallback, useEffect, useRef, useState } from 'react';
import * as api from '../services/api';
import { notify } from '../utils/dialogs';
import { useLatestRef } from './useLatestRef';
import { isRedmineConfigured, useRedmineIssues, useRedmineSettings } from '../utils/redmineStore';

/** 開いてすぐは確かめず、少し待ってから（起動直後の読み込みと重ならないように） */
const FIRST_CHECK_DELAY_MS = 5000;

interface RedmineAutoCheckOptions {
  /** お知らせの「開く」ボタンで、Redmine 同期の画面を開く */
  onOpenSync?: () => void;
}

export function useRedmineAutoCheck({ onOpenSync }: RedmineAutoCheckOptions = {}) {
  const onOpenSyncRef = useLatestRef(onOpenSync);
  const settings = useRedmineSettings();
  const issues = useRedmineIssues();
  const [pendingCount, setPendingCount] = useState(0);
  const lastCountRef = useRef(0);

  const minutes = isRedmineConfigured(settings) ? settings?.auto_check_minutes ?? 0 : 0;
  const hasLinks = issues.size > 0;

  /** 比べて件数を数える。notifyIncrease なら、増えたときにお知らせする */
  const check = useCallback(async (notifyIncrease: boolean) => {
    const result = await api.getRedmineDiff();
    if (!result.success || !result.data) return;
    const count = result.data.items.filter((item) => item.state !== 'app').length;
    if (notifyIncrease && count > lastCountRef.current) {
      const open = onOpenSyncRef.current;
      notify(
        `Redmine で ${count} 件の変更があります。`,
        'info',
        open ? { label: 'Redmine 同期を開く', onClick: () => onOpenSyncRef.current?.() } : undefined,
      );
    }
    lastCountRef.current = count;
    setPendingCount(count);
  }, [onOpenSyncRef]);

  useEffect(() => {
    if (minutes <= 0 || !hasLinks) return;
    const first = window.setTimeout(() => void check(true), FIRST_CHECK_DELAY_MS);
    const timer = window.setInterval(() => void check(true), minutes * 60 * 1000);
    return () => {
      window.clearTimeout(first);
      window.clearInterval(timer);
    };
  }, [check, minutes, hasLinks]);

  const recheck = useCallback(() => check(false), [check]);
  return { pendingCount: minutes > 0 && hasLinks ? pendingCount : 0, recheck };
}
