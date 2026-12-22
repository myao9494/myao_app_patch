/**
 * エントリポイント。URLに応じてメイン画面・差分メモ画面・API説明ページを切り替える。
 */
import React, { useEffect, useState } from "react";
import { createRoot } from "react-dom/client";
import "./theme.css";
import "./styles.css";
import { ApiGuideApp } from "./api-guide/ApiGuideApp.jsx";
import { App } from "./app/App.jsx";
import { ErrorBoundary, GlobalErrorNotice } from "./components/ErrorBoundary.jsx";
import { installStaleTabReload } from "./lib/staleTab.js";
import { MemoDiffApp } from "./memo/MemoDiffApp.jsx";

// ビルドし直したあとに開いたままのタブで部品（3D 表示など）を読み込めなかったら、読み込み直すか確かめる
installStaleTabReload();

function Root() {
  const [route, setRoute] = useState({ hash: window.location.hash, pathname: window.location.pathname });
  useEffect(() => {
    const updateRoute = () => setRoute({ hash: window.location.hash, pathname: window.location.pathname });
    const originalPushState = window.history.pushState;
    const originalReplaceState = window.history.replaceState;
    window.history.pushState = function pushState(...args) {
      originalPushState.apply(this, args);
      updateRoute();
    };
    window.history.replaceState = function replaceState(...args) {
      originalReplaceState.apply(this, args);
      updateRoute();
    };
    const onHashChange = updateRoute;
    const onPopState = updateRoute;
    window.addEventListener("hashchange", onHashChange);
    window.addEventListener("popstate", onPopState);
    return () => {
      window.history.pushState = originalPushState;
      window.history.replaceState = originalReplaceState;
      window.removeEventListener("hashchange", onHashChange);
      window.removeEventListener("popstate", onPopState);
    };
  }, []);
  if (route.pathname === "/api-guide") return <ApiGuideApp />;
  return route.hash.startsWith("#diff-memo") ? <MemoDiffApp /> : <App />;
}

createRoot(document.getElementById("root")).render(
  <>
    <ErrorBoundary fullPage title="画面の表示中に問題が発生しました">
      <Root />
    </ErrorBoundary>
    <GlobalErrorNotice />
  </>,
);
