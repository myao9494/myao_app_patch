/**
 * Markdown プレビューの Mermaid 図を描く
 * - .markdown-mermaid の枠にある元の文（.markdown-mermaid-source）を SVG にして差し込む
 * - mermaid は約1MBあるため、図があるときだけ読み込む（import("mermaid")）
 * - 同じ文・同じテーマの図はキャッシュから出す（入力のたびに描き直さない）
 * - 図にできない文は、元の文を残してエラーを添える
 * - テーマは画面の data-theme（dark / light）に合わせる
 */
import { errorMessage } from "./errorMessage";

type MermaidModule = typeof import("mermaid")["default"];

const svgCache = new Map<string, string>();
const CACHE_LIMIT = 100;
let mermaidPromise: Promise<MermaidModule> | null = null;
let initializedTheme: string | null = null;
let renderCount = 0;

function loadMermaid(): Promise<MermaidModule> {
  mermaidPromise ??= import("mermaid").then((module) => module.default);
  return mermaidPromise;
}

function currentTheme(): "dark" | "default" {
  return document.documentElement.dataset.theme === "light" ? "default" : "dark";
}

/** container の中の Mermaid の枠をすべて図にする。描いた枠の数を返す */
export async function renderMermaidDiagrams(container: HTMLElement, isCancelled: () => boolean): Promise<number> {
  const blocks = [...container.querySelectorAll<HTMLElement>(".markdown-mermaid:not([data-rendered])")];
  if (blocks.length === 0) return 0;

  const theme = currentTheme();
  const mermaid = await loadMermaid();
  if (isCancelled()) return 0;
  if (initializedTheme !== theme) {
    mermaid.initialize({ startOnLoad: false, theme, securityLevel: "strict" });
    initializedTheme = theme;
  }

  let rendered = 0;
  for (const block of blocks) {
    const source = block.querySelector(".markdown-mermaid-source")?.textContent ?? "";
    const key = `${theme}\n${source}`;
    let svg = svgCache.get(key);
    if (svg === undefined) {
      try {
        renderCount += 1;
        ({ svg } = await mermaid.render(`markdown-mermaid-${renderCount}`, source));
        if (svgCache.size >= CACHE_LIMIT) svgCache.delete(svgCache.keys().next().value as string);
        svgCache.set(key, svg);
      } catch (err) {
        if (isCancelled() || !block.isConnected) return rendered;
        block.dataset.rendered = "error";
        const message = document.createElement("div");
        message.className = "markdown-mermaid-error";
        message.textContent = `図を描けませんでした: ${errorMessage(err)}`;
        block.prepend(message);
        continue;
      }
    }
    if (isCancelled() || !block.isConnected) return rendered;
    block.dataset.rendered = "svg";
    block.innerHTML = svg;
    rendered += 1;
  }
  return rendered;
}
