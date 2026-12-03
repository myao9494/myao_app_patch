/**
 * WIP ボード（Redmine 同期）プラグインの入口
 *
 * 本体の PluginHost（components/PluginHost.tsx）がビルドのときに自動で読み込み、
 * WipBoardPanel に図面の操作（excalidrawAPI）と開いている図面のパス（currentFilePath）を渡す。
 * 説明・設定・外し方は README.md。
 */
import { WipBoardPanel } from './WipBoardPanel';

export default { id: 'wip-board', Component: WipBoardPanel };
