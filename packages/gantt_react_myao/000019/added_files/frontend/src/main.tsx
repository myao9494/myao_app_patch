/**
 * アプリケーションエントリーポイント
 * PWA Service Workerの登録を含む
 */
import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { registerSW } from 'virtual:pwa-register'
import './index.css'
import App from './App.tsx'
import { installStaleTabReload } from './utils/staleTab.ts'

// Service Worker登録（自動更新）
registerSW({ immediate: true })
// ビルドし直したあとに開いたままのタブで部品を読み込めなかったら、読み込み直すか確かめる
installStaleTabReload()

createRoot(document.getElementById('root')!).render(
  <StrictMode>
    <App />
  </StrictMode>,
)
