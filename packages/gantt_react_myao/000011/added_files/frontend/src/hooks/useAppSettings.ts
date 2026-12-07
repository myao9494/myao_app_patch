/**
 * バックエンドから取得するアプリ設定系データのフック
 * - 休日・出張日（タイムラインの背景色に使う）と、休日の追加/解除
 * - オーナー（担当）の一覧と、その追加・変更・並べ替え・削除
 * - 検索用の同義語グループ
 * - Obsidian Vault へのCSV定期保存と、その差分サマリ
 * - 工程行のノート（Obsidian のタスクリスト）と工程の同期（画面を開いたとき）
 */
import { useCallback, useEffect, useState } from 'react';
import * as api from '../services/api';
import { setOwners, useOwners } from '../utils/ownerStore';
import { getWeekendsOff, setWeekendsOff } from '../utils/workdays';
import type {
  BusinessTripSettings,
  HolidaySettings,
  ObsidianCsvSyncSummary,
  ObsidianCsvSyncSummaryNotFound,
} from '../types/gantt';
import { notify } from '../utils/dialogs';

const OBSIDIAN_CSV_SYNC_INTERVAL_MS = 30 * 60 * 1000;

/**
 * 画面を開いたとき（と Vault の場所を変えたとき）に1回、工程行のノートと工程を合わせる。
 * Obsidian で入れたチェックは、普段は Obsidian の専用プラグインが知らせてくるので、これはガントを
 * 起動していない間のチェックの取りこぼしを拾うため。取り込んだ変更は、自動更新で画面に出る。
 */
export function useObsidianStepSync(obsidianHome: string) {
  const targetHome = obsidianHome.trim();
  useEffect(() => {
    void api.syncObsidianSteps(targetHome);
  }, [targetHome]);
}

/**
 * 休日・出張日と、土日を休みにするかの設定。holidays は右クリックメニューからも追加/解除できる。
 * 土日の設定は utils/workdays.ts にも入れる（ドラッグ・自動移動の稼働日の計算に使う）。
 */
export function useCalendarSettings() {
  const [holidaySettings, setHolidaySettings] = useState<HolidaySettings | null>(null);
  const [businessTripSettings, setBusinessTripSettings] = useState<BusinessTripSettings | null>(null);
  const [weekendsOff, setWeekendsOffState] = useState(getWeekendsOff);

  useEffect(() => {
    void api.getWorkdaySettings().then((result) => {
      if (result.success && result.data) {
        setWeekendsOff(result.data.weekends_off);
        setWeekendsOffState(result.data.weekends_off);
      }
    });
    void api.getHolidays().then((result) => {
      if (result.success && result.data) setHolidaySettings(result.data);
    });
    void api.getBusinessTrips().then((result) => {
      if (result.success && result.data) setBusinessTripSettings(result.data);
    });
  }, []);

  const addHoliday = useCallback(async (dateStr: string) => {
    const result = await api.addHoliday(dateStr);
    if (result.success && result.data) {
      setHolidaySettings(result.data);
    } else {
      notify(result.error || '休日の追加に失敗しました', 'error');
    }
  }, []);

  const removeHoliday = useCallback(async (dateStr: string) => {
    const result = await api.deleteHoliday(dateStr);
    if (result.success && result.data) {
      setHolidaySettings(result.data);
    } else {
      notify(result.error || '休日の解除に失敗しました', 'error');
    }
  }, []);

  /** 土日を休みにするかを変える（「土日も稼働日にする」のオン = false） */
  const changeWeekendsOff = useCallback(async (value: boolean) => {
    const result = await api.updateWorkdaySettings(value);
    if (result.success && result.data) {
      setWeekendsOff(result.data.weekends_off);
      setWeekendsOffState(result.data.weekends_off);
    } else {
      notify(result.error || '稼働日の設定を変えられませんでした', 'error');
    }
  }, []);

  return {
    holidaySettings,
    setHolidaySettings,
    weekendsOff,
    changeWeekendsOff,
    businessTripSettings,
    setBusinessTripSettings,
    addHoliday,
    removeHoliday,
  };
}

/**
 * オーナー（担当）の一覧。起動時にバックエンドから取り、ownerStore に入れる（列・メニュー・絞り込みが使う）。
 * 追加・変更・並べ替え・削除は、成功したら一覧を取り直す。失敗したらエラーを表示して false を返す。
 */
export function useOwnerSettings() {
  const owners = useOwners();

  const reload = useCallback(async () => {
    const result = await api.getOwners();
    if (result.success && result.data) setOwners(result.data);
  }, []);

  useEffect(() => {
    void reload();
  }, [reload]);

  const run = useCallback(async (call: () => Promise<{ success: boolean; error?: string }>, failure: string) => {
    const result = await call();
    if (!result.success) {
      notify(result.error || failure, 'error');
      return false;
    }
    await reload();
    return true;
  }, [reload]);

  const addOwner = useCallback(
    (label: string) => run(() => api.createOwner(label), 'オーナーの追加に失敗しました'),
    [run],
  );
  const updateOwner = useCallback(
    (id: number, fields: { label?: string; color?: string | null }) =>
      run(() => api.updateOwner(id, fields), 'オーナーの変更に失敗しました'),
    [run],
  );
  const reorderOwners = useCallback(
    (ids: number[]) => run(() => api.reorderOwners(ids), 'オーナーの並べ替えに失敗しました'),
    [run],
  );
  const deleteOwner = useCallback(
    (id: number) => run(() => api.deleteOwner(id), 'オーナーの削除に失敗しました'),
    [run],
  );

  return { owners, addOwner, updateOwner, reorderOwners, deleteOwner };
}

export type OwnerSettings = ReturnType<typeof useOwnerSettings>;

/** 検索語の同義語グループ。外部の同義語APIが使えない場合は空のまま（通常の検索になる） */
export function useSynonyms(): string[][] {
  const [synonyms, setSynonyms] = useState<string[][]>([]);

  useEffect(() => {
    void api.getSynonyms().then((result) => {
      if (result.success && result.data) setSynonyms(result.data.groups || []);
    });
  }, []);

  return synonyms;
}

/**
 * Obsidian Vault へのCSV保存。
 * Obsidianホームが設定されていれば、起動時と30分ごとに現在のデータを保存し、差分サマリを保持する。
 */
export function useObsidianCsvSync(obsidianHome: string) {
  const [summary, setSummary] = useState<ObsidianCsvSyncSummary | ObsidianCsvSyncSummaryNotFound | null>(null);
  const [error, setError] = useState<string | null>(null);
  const targetHome = obsidianHome.trim();

  useEffect(() => {
    if (!targetHome) return;

    let cancelled = false;
    const runSync = async () => {
      const result = await api.syncObsidianCsv(targetHome);
      if (cancelled) return;
      if (result.success && result.data) {
        setSummary(result.data);
        setError(null);
      } else {
        setError(result.error || 'Obsidian CSV同期に失敗しました');
      }
    };

    void runSync();
    const timerId = window.setInterval(runSync, OBSIDIAN_CSV_SYNC_INTERVAL_MS);
    return () => {
      cancelled = true;
      window.clearInterval(timerId);
    };
  }, [targetHome]);

  /** 保存済みの最新サマリを取得し直す。Obsidianホーム未設定の場合は false を返す */
  const reloadSummary = useCallback(async (): Promise<boolean> => {
    if (!targetHome) return false;

    const result = await api.getObsidianCsvSyncSummary(targetHome);
    if (result.success && result.data) {
      setSummary(result.data);
      setError(null);
    } else {
      setError(result.error || '差分サマリの取得に失敗しました');
    }
    return true;
  }, [targetHome]);

  // Obsidianホームが未設定の間は、以前の結果を見せない
  return {
    summary: targetHome ? summary : null,
    error: targetHome ? error : null,
    reloadSummary,
  };
}
