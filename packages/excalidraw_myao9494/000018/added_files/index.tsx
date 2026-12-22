import React, { StrictMode } from "react";
import { createRoot } from "react-dom/client";

import "@excalidraw/excalidraw/index.css";

import App from "./components/App";
import { installStaleTabReload } from "./utils/staleTab";

// ビルドし直したあとに開いたままのタブで部品を読み込めなかったら、読み込み直すか確かめる
installStaleTabReload();

createRoot(document.getElementById("root")!).render(
  <StrictMode>
    <App />
  </StrictMode>,
);
