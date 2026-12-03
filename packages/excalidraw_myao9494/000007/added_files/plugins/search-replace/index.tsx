/**
 * 検索・置換プラグインの入口
 *
 * 本体の PluginHost（components/PluginHost.tsx）がビルドのときに自動で読み込み、
 * SearchReplacePanel に図面の操作（excalidrawAPI）とリンクの開き方（openLink）を渡す。説明は README.md。
 */
import { SearchReplacePanel } from './SearchReplacePanel';

export default { id: 'search-replace', Component: SearchReplacePanel };
