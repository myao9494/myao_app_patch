/**
 * Markdown エディタの目次（見出しの一覧）
 * - 見出しを階層に合わせて字下げして並べる。押すと onSelect でその見出しへ移動する
 * - 今読んでいる所の見出し（activeLine）を aria-current で示し、目次の中で見える位置に保つ
 */
import { useEffect, useRef } from "react";
import type { MarkdownHeading } from "../../utils/markdownSourceHighlight";

interface MarkdownOutlineProps {
  headings: MarkdownHeading[];
  activeLine: number | null;
  onSelect: (heading: MarkdownHeading) => void;
}

export function MarkdownOutline({ headings, activeLine, onSelect }: MarkdownOutlineProps) {
  const navRef = useRef<HTMLElement | null>(null);
  const minLevel = Math.min(...headings.map((heading) => heading.level));

  // 今の見出しが目次の外にあれば、目次だけをスクロールして見せる（モーダルや画面はスクロールしない）
  useEffect(() => {
    const nav = navRef.current;
    const active = nav?.querySelector<HTMLElement>("[aria-current='true']");
    if (!nav || !active) return;
    const top = active.offsetTop - nav.offsetTop;
    if (top < nav.scrollTop) nav.scrollTop = top - 8;
    else if (top + active.offsetHeight > nav.scrollTop + nav.clientHeight) {
      nav.scrollTop = top + active.offsetHeight - nav.clientHeight + 8;
    }
  }, [activeLine]);

  return (
    <nav ref={navRef} className="md-outline" aria-label="目次">
      <ul>
        {headings.map((heading) => (
          <li key={heading.line}>
            <button
              type="button"
              className={`md-outline-item level-${heading.level}`}
              style={{ paddingLeft: `${8 + (heading.level - minLevel) * 12}px` }}
              aria-current={heading.line === activeLine ? "true" : undefined}
              title={heading.text}
              onClick={() => onSelect(heading)}
            >
              {heading.text}
            </button>
          </li>
        ))}
      </ul>
    </nav>
  );
}
