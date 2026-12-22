/**
 * フォルダを開くボタンの文言。OS のファイルマネージャーの名前（Windows は Explorer、ほかは Finder）に合わせる。
 **/

export type OpenLocationLabel = "Explorerで開く" | "Finderで開く";

export function getOpenLocationLabel(): OpenLocationLabel {
  const isWindows = typeof navigator !== "undefined" && navigator.userAgent.toLowerCase().includes("windows");
  return isWindows ? "Explorerで開く" : "Finderで開く";
}
