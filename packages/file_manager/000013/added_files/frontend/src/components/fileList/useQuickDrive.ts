/**
 * ツールバーの「ネットワークドライブ」ボタン（サーバーの OS で行き先を切り替える）
 * - サーバーが Windows: 従来どおりネットワークドライブ（VITE_NETWORK_DRIVE_PATH_WINDOWS）
 * - サーバーが Mac: iCloud Drive（他の Mac〔Mac mini など〕とのデータ受け渡し用）
 *   場所と有無は押したときに GET /api/icloud-drive で確かめ、無い・読めないときは理由を表示して移動しない
 * - OS の判定はブラウザではなく、ファイルを実際に読むサーバー側（/api/config の platform）で行う
 */
import { useEffect, useState } from "react";
import { getICloudDrive } from "../../api/files";
import { getConfig, getQuickDriveTarget, getServerPlatform, type ServerPlatform } from "../../config";
import { errorMessage } from "../../utils/errorMessage";

interface QuickDriveOptions {
  navigateToFolder: (path: string) => void | Promise<void>;
  showError: (message: string) => void;
}

export function useQuickDrive({ navigateToFolder, showError }: QuickDriveOptions) {
  const [platform, setPlatform] = useState<ServerPlatform>(getServerPlatform);

  useEffect(() => {
    let cancelled = false;
    void getConfig().then((config) => {
      if (!cancelled) setPlatform(config.platform);
    });
    return () => {
      cancelled = true;
    };
  }, []);

  const target = getQuickDriveTarget(platform);

  const open = async () => {
    if (target.kind === "network") {
      await navigateToFolder(target.path);
      return;
    }
    try {
      const state = await getICloudDrive();
      if (state.status !== "ok") {
        showError(state.message || "iCloud Drive を開けませんでした");
        return;
      }
      await navigateToFolder(state.path);
    } catch (e) {
      showError(`iCloud Drive を開けませんでした: ${errorMessage(e)}`);
    }
  };

  return { kind: target.kind, open };
}
