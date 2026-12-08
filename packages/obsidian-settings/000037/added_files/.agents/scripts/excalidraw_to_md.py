"""
Excalidraw の JSON（.excalidraw。excalidraw-diagram スキルの出力）を、Obsidian の Excalidraw プラグインで開ける
.excalidraw.md に変える。Vault の scratch/generate_flow_chart.py と同じ形式（Drawing は圧縮しない json）で書く。
Obsidian で開いて保存すると、プラグインが圧縮した形式に書き直す。

使い方（Vault のルートで実行。Windows は python3 を python に読み替える）:
    python3 .agents/scripts/excalidraw_to_md.py <入力.excalidraw> <出力の図_話題.excalidraw.md> [--ai-generated claude-code]

- 出力先に同名のファイルがあれば、上書きせずに止める（終了コード 1）。
- 最後に、ノートへ貼る埋め込みの行を表示する。
"""
import argparse
import json
import os
import sys
import urllib.parse

HEADER_NOTICE = (
    "==⚠  Switch to EXCALIDRAW VIEW in the MORE OPTIONS menu of this document. ⚠== "
    "You can decompress Drawing data with the command palette: 'Decompress current Excalidraw file'. "
    "For more info check in plugin settings under 'Saving'"
)


def main():
    parser = argparse.ArgumentParser()
    parser.add_argument("src")
    parser.add_argument("dest")
    parser.add_argument("--ai-generated", default="", help="claude-code / codex / gemini-cli")
    args = parser.parse_args()

    if not args.dest.endswith(".excalidraw.md"):
        sys.exit("出力のファイル名は .excalidraw.md で終える（例: 図_話題.excalidraw.md）")
    if os.path.exists(args.dest):
        print(f"既にある: {args.dest}（上書きしない。別の名前にする）", file=sys.stderr)
        sys.exit(1)

    with open(args.src, encoding="utf-8") as f:
        data = json.load(f)
    elements = data.get("elements", [])
    texts = [
        f"{e.get('text', '').strip()} ^{e['id']}"
        for e in elements
        if e.get("type") == "text" and not e.get("isDeleted") and e.get("id") and e.get("text", "").strip()
    ]

    front = ["---", "excalidraw-plugin: parsed"]
    if args.ai_generated:
        front += [f"ai_generated: {args.ai_generated}", "ai_reviewed: false"]
    front += ["tags: [excalidraw]", "---"]

    body = "\n".join(front) + "\n" + HEADER_NOTICE + "\n\n# Excalidraw Data\n\n## Text Elements\n"
    body += "\n\n".join(texts) + ("\n\n" if texts else "\n")
    body += "%%\n## Drawing\n```json\n" + json.dumps(data, indent=2, ensure_ascii=False) + "\n```\n%%\n"

    os.makedirs(os.path.dirname(os.path.abspath(args.dest)), exist_ok=True)
    with open(args.dest, "w", encoding="utf-8", newline="\n") as f:
        f.write(body)

    name = os.path.basename(args.dest)[: -len(".md")]
    url = "http://localhost:3001/?filepath=" + urllib.parse.quote(os.path.abspath(args.dest))
    print(f"書いた: {args.dest}（テキスト {len(texts)} 個）")
    print("ノートに貼る行:")
    print(f"[{name[: -len('.excalidraw')]}]({url})")
    print(f"![[{name}|1475]]")


if __name__ == "__main__":
    main()
