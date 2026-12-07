/**
 * WIP ボード（Redmine 同期）プラグインの入口
 *
 * 本体の PluginHost（components/PluginHost.tsx）がビルドのときに自動で読み込み、
 * WipBoardPlugin に図面の操作（excalidrawAPI）・開いている図面のパス（currentFilePath）・
 * ハンバーガーメニューに項目を足す関数（setMenuItems）を渡す。説明・設定・外し方は README.md。
 */
import { WipBoardPlugin } from './WipBoardPlugin';

export default { id: 'wip-board', Component: WipBoardPlugin };
