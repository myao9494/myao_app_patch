/**
 * quickアプリ エントリーポイント
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { installStaleTabReload } from './utils/staleTab';
import './index.css';

// ビルドし直したあとに開いたままのタブで部品を読み込めなかったら、読み込み直すか確かめる
installStaleTabReload();

const rootElement = document.getElementById('root');
if (rootElement) {
  createRoot(rootElement).render(
    <StrictMode>
      <App />
    </StrictMode>
  );
}
