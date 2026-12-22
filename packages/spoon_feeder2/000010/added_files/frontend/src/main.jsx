import React from 'react';
import { createRoot } from 'react-dom/client';
import App from './App';
import { installStaleTabReload } from './lib/staleTab';
import './styles.css';

// ビルドし直したあとに開いたままのタブで部品を読み込めなかったら、読み込み直すか確かめる
installStaleTabReload();

createRoot(document.getElementById('root')).render(<React.StrictMode><App /></React.StrictMode>);
