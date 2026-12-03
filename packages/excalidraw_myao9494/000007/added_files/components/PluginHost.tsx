/**
 * 追加機能（プラグイン）を読み込んで表示する
 *
 * plugins/<名前>/index.tsx の default（{ id, Component }）をビルドのときに自動で読み込み、
 * 各 Component に DrawPluginProps（図面の操作・開いている図面のパス）を渡して表示する。
 * 本体はプラグインの名前を知らない。外すときはフォルダを消してビルドし直すだけ。
 * 1 つのプラグインの画面でエラーが起きても、そのプラグインだけを止め、本体とほかのプラグインは動かす。
 */
import React from 'react';

import { collectPlugins, type DrawPluginProps } from './pluginRegistry';

const PLUGINS = collectPlugins(import.meta.glob('../plugins/*/index.tsx', { eager: true, import: 'default' }));

interface BoundaryProps {
  id: string;
  children: React.ReactNode;
}

class PluginBoundary extends React.Component<BoundaryProps, { failed: boolean }> {
  declare readonly props: Readonly<BoundaryProps>;

  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidCatch(error: unknown) {
    console.error(`[plugin] ${this.props.id} でエラーが起きたので止めました`, error);
  }

  render() {
    return this.state.failed ? null : this.props.children;
  }
}

export const PluginHost: React.FC<DrawPluginProps> = (props) => (
  <>
    {PLUGINS.map(({ id, Component }) => (
      <PluginBoundary key={id} id={id}>
        <Component {...props} />
      </PluginBoundary>
    ))}
  </>
);
