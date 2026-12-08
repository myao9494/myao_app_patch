/**
 * WIP ボードの入口の部品（本体の PluginHost が読み込む）
 *
 * - ハンバーガーメニューの項目を決める: 設定のない図面では「WIP ボードを始める」、WIP ボードの図面では「WIP の設定を開く」
 *   （ブラウザ保存の図面・設定を読めないときは出さない）
 * - 「WIP ボードを始める」画面（WipSetupDialog）を出し、作ったら設定を読み直してボードを描く
 * - WIP ボードの画面そのものは WipBoardPanel
 * - WIP の設定がある図面では、保存のたびに人ごとの控えを作る（saveBackup.ts）
 * 本体のコードは import しない（メニュー項目の形はここで同じものを書く）。
 */
import React, { useCallback, useEffect, useState } from 'react';
import type { ExcalidrawImperativeAPI } from '@excalidraw/excalidraw/types';

import { useSaveBackup, type SubscribeSave } from './saveBackup';
import { WipBoardPanel, type ConfigState } from './WipBoardPanel';
import { WipSetupDialog } from './WipSetupDialog';

interface MenuItem {
  id: string;
  label: string;
  onSelect: () => void;
}

interface Props {
  excalidrawAPI: ExcalidrawImperativeAPI | null;
  currentFilePath: string | null;
  setMenuItems?: (items: MenuItem[]) => void;
  /** 図面をすぐ保存する（本体の DrawPluginProps.requestSave） */
  requestSave?: () => Promise<boolean>;
  /** 図面を書く直前の知らせ（本体の DrawPluginProps.subscribeSave。保存のたびの控えに使う） */
  subscribeSave?: SubscribeSave;
}

export const WipBoardPlugin: React.FC<Props> = ({ excalidrawAPI, currentFilePath, setMenuItems, requestSave, subscribeSave }) => {
  const [configState, setConfigState] = useState<ConfigState>('unknown');
  // WIP の設定がある図面だけ、保存のたびに人ごとの控えを作る
  useSaveBackup(subscribeSave, currentFilePath, configState === 'exists');
  const [setupOpen, setSetupOpen] = useState(false);
  const [reloadKey, setReloadKey] = useState(0);
  const [settingsRequest, setSettingsRequest] = useState(0);
  const [drawBoardRequest, setDrawBoardRequest] = useState(0);

  useEffect(() => setSetupOpen(false), [currentFilePath]);

  useEffect(() => {
    if (!setMenuItems) return;
    if (!currentFilePath || configState === 'unknown') {
      setMenuItems([]);
    } else if (configState === 'exists') {
      setMenuItems([{ id: 'settings', label: 'WIP の設定を開く', onSelect: () => setSettingsRequest((n) => n + 1) }]);
    } else {
      setMenuItems([{ id: 'start', label: 'WIP ボードを始める', onSelect: () => setSetupOpen(true) }]);
    }
  }, [currentFilePath, configState, setMenuItems]);

  // 外れるときはメニューの項目も消す
  useEffect(() => () => setMenuItems?.([]), [setMenuItems]);

  const handleCreated = useCallback(() => {
    setSetupOpen(false);
    setDrawBoardRequest((n) => n + 1);
    setReloadKey((n) => n + 1);
  }, []);

  return (
    <>
      <WipBoardPanel
        excalidrawAPI={excalidrawAPI}
        currentFilePath={currentFilePath}
        reloadKey={reloadKey}
        settingsRequest={settingsRequest}
        drawBoardRequest={drawBoardRequest}
        onConfigState={setConfigState}
        requestSave={requestSave}
      />
      {setupOpen && currentFilePath && (
        <WipSetupDialog filepath={currentFilePath} onCreated={handleCreated} onClose={() => setSetupOpen(false)} />
      )}
    </>
  );
};
