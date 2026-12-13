"""
自作の RAG（Local-fulltext-search）で、Vault の関連ノートを探す。読み取りだけで、ノートは変更しない。

使い方（Vault のルートで実行。Windows は python3 を python に読み替える）:
    python3 .agents/scripts/rag_search.py "Tailscale サーバー 運用"
    python3 .agents/scripts/rag_search.py "優待 クロス" --limit 15 --all-vault

- 検索先: Local-fulltext-search の API（既定 http://127.0.0.1:8079。環境変数 LFS_URL で変える）。
- 方式: hybrid（キーワード検索とベクトル検索を合成。アプリの既定）。
- 範囲: 既定は Vault の 01_data。--all-vault で Vault 全体。
- skip_refresh=true で呼ぶ（インデックスを作り直さず、今あるインデックスから探す。作ったばかりのノートは出ないことがある）。
- アプリが動いていないときは終了コード 2 で止まる。起動方法は ~/000_work/app/Local-fulltext-search/README.md（mac は start_dev.sh、Windows は start_windows.bat）。
"""
import argparse
import json
import os
import sys
import urllib.error
import urllib.parse
import urllib.request

VAULT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
BASE_URL = os.environ.get("LFS_URL", "http://127.0.0.1:8079").rstrip("/")


def main():
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")  # Windows の標準出力の文字化けを防ぐ (tag_tool.py と同じ)
    parser = argparse.ArgumentParser()
    parser.add_argument("query")
    parser.add_argument("--limit", type=int, default=10)
    parser.add_argument("--all-vault", action="store_true", help="01_data だけでなく Vault 全体を探す")
    args = parser.parse_args()

    scope = VAULT if args.all_vault else os.path.join(VAULT, "01_data")
    params = urllib.parse.urlencode({
        "q": args.query,
        "full_path": scope,
        "skip_refresh": "true",
        "search_type": "hybrid",
        "limit": max(1, min(args.limit, 100)),
    })
    try:
        with urllib.request.urlopen(f"{BASE_URL}/api/search?{params}", timeout=60) as res:
            data = json.load(res)
    except (urllib.error.URLError, TimeoutError) as e:
        print(f"RAG（Local-fulltext-search）に接続できない: {BASE_URL} ({e})", file=sys.stderr)
        print("アプリを起動してから、もう一度実行する（~/000_work/app/Local-fulltext-search/README.md）。", file=sys.stderr)
        sys.exit(2)

    items = data.get("items", [])
    print(f"# 検索: {args.query}（{len(items)} 件 / 全 {data.get('total', 0)} 件、方式: {data.get('search_type')}）")
    for i, it in enumerate(items, 1):
        path = it.get("full_path", "")
        rel = os.path.relpath(path, VAULT) if path.startswith(VAULT) else path
        name = os.path.basename(path)
        for ext in (".excalidraw.md", ".md"):
            if name.endswith(ext):
                name = name[: -len(ext)] + (".excalidraw" if ext == ".excalidraw.md" else "")
                break
        snippet = " ".join((it.get("salient_sentence") or it.get("snippet") or "").split())
        snippet = snippet.replace("<mark>", "").replace("</mark>", "")[:160]
        score = it.get("hybrid_score")
        score_text = f"{score:.3f}" if isinstance(score, (int, float)) else "-"
        print(f"{i}. [[{name}]]  ({it.get('match_type') or '-'}, score {score_text})")
        print(f"   path: {rel}")
        if snippet:
            print(f"   抜粋: {snippet}")


if __name__ == "__main__":
    main()
