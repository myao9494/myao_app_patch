r"""
Excalidraw の JSON（.excalidraw。excalidraw-diagram スキルの出力）を、Obsidian の Excalidraw プラグインで開ける
.excalidraw.md に変える。Vault の scratch/generate_flow_chart.py と同じ形式（Drawing は圧縮しない json）で書く。
Obsidian で開いて保存すると、プラグインが圧縮した形式に書き直す。

使い方（Vault のルートで実行）:
    python .agents/scripts/excalidraw_to_md.py <入力.excalidraw> <出力の図_話題.excalidraw.md> [--ai-generated claude-code]

- 出力先に同名のファイルがあれば、上書きせずに止める（終了コード 1）。
- テキストの id は、すべて8文字にそろえる（normalize_text_ids）。参照（containerId・boundElements・矢印の結び付き）も直す。
- 最後に、ノートへ貼る埋め込みの行を表示する。
- 貼るリンク（Excalidraw アプリ http://localhost:3001/?filepath=…）は、ホームの下なら `~/…` の形にする（open_url）。
  Mac（/Users/<名前>/…）と Windows（C:\Users\<名前>\…）でホームの場所が違っても、同じノートのリンクで開ける。
  `~` は Excalidraw アプリ（backend/portable_path.py）がそのマシンのホームに読み替える。

なぜ id を8文字にそろえるか:
  Excalidraw プラグインは「## Text Elements」の各行の末尾の ` ^id` を、ちょうど8文字のものだけ読む
  （`/\s\^(.{8})[\n]+/`）。しかも8文字の id は、ひとつ前の8文字の id の後ろからそこまでを丸ごと自分の文字とみなす。
  8文字とそれ以外が混ざると、8文字の要素に、前にある他の要素の文字（` ^id` ごと）が積み重なって表示される。
  すべてを8文字にすれば、各行がその要素の文字として正しく読まれる。
"""
import argparse
import hashlib
import json
import os
import sys
import urllib.parse

HEADER_NOTICE = (
    "==⚠  Switch to EXCALIDRAW VIEW in the MORE OPTIONS menu of this document. ⚠== "
    "You can decompress Drawing data with the command palette: 'Decompress current Excalidraw file'. "
    "For more info check in plugin settings under 'Saving'"
)


EXCALIDRAW_APP_URL = "http://localhost:3001/?filepath="


def open_url(dest: str, home: str | None = None) -> str:
    """Excalidraw アプリで図を開く URL。ホームの下は ~/（区切りは /）、それ以外は絶対パスのまま"""
    path = os.path.abspath(dest)
    home = os.path.abspath(home or os.path.expanduser("~"))
    try:
        rel = os.path.relpath(path, home)
    except ValueError:  # Windows でドライブが違う
        rel = os.pardir
    if rel != os.pardir and not rel.startswith(os.pardir + os.sep) and not os.path.isabs(rel):
        path = "~/" + rel.replace(os.sep, "/")
    return EXCALIDRAW_APP_URL + urllib.parse.quote(path)


ID_LEN = 8
_ALPHABET = "0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz"


def _short_id(seed: str) -> str:
    n = int.from_bytes(hashlib.sha1(seed.encode("utf-8")).digest(), "big")
    out = ""
    for _ in range(ID_LEN):
        n, r = divmod(n, len(_ALPHABET))
        out += _ALPHABET[r]
    return out


def normalize_text_ids(data: dict) -> dict:
    """テキスト要素の id のうち8文字でないものを、重ならない8文字の id に変える（data をその場で書き換える）。
    参照している containerId・boundElements の id・矢印の startBinding/endBinding の elementId・frameId も直す。
    変えた id の対応（古い id → 新しい id）を返す。同じ入力なら同じ id になる。"""
    elements = data.get("elements", [])
    used = {e.get("id") for e in elements if e.get("id")}
    mapping: dict = {}
    for e in elements:
        old = e.get("id")
        if e.get("type") != "text" or not old or len(old) == ID_LEN:
            continue
        k = 0
        new = _short_id(old)
        while new in used:
            k += 1
            new = _short_id(f"{old}#{k}")
        used.add(new)
        mapping[old] = new
    if not mapping:
        return mapping
    for e in elements:
        if e.get("id") in mapping:
            e["id"] = mapping[e["id"]]
        for key in ("containerId", "frameId"):
            if e.get(key) in mapping:
                e[key] = mapping[e[key]]
        for b in e.get("boundElements") or []:
            if isinstance(b, dict) and b.get("id") in mapping:
                b["id"] = mapping[b["id"]]
        for key in ("startBinding", "endBinding"):
            b = e.get(key)
            if isinstance(b, dict) and b.get("elementId") in mapping:
                b["elementId"] = mapping[b["elementId"]]
    return mapping


def main():
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")  # Windows の標準出力の文字化けを防ぐ (tag_tool.py と同じ)
    parser = argparse.ArgumentParser()
    parser.add_argument("src")
    parser.add_argument("dest")
    parser.add_argument("--ai-generated", default="", help="claude-code / codex / gemini-cli / opencode")
    args = parser.parse_args()

    if not args.dest.endswith(".excalidraw.md"):
        sys.exit("出力のファイル名は .excalidraw.md で終える（例: 図_話題.excalidraw.md）")
    if os.path.exists(args.dest):
        print(f"既にある: {args.dest}（上書きしない。別の名前にする）", file=sys.stderr)
        sys.exit(1)

    with open(args.src, encoding="utf-8") as f:
        data = json.load(f)
    renamed = normalize_text_ids(data)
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
    url = open_url(args.dest)
    print(f"書いた: {args.dest}（テキスト {len(texts)} 個）")
    if renamed:
        print(f"テキストの id を8文字にそろえた: {len(renamed)} 個（Excalidraw プラグインが読める形）")
    print("ノートに貼る行:")
    print(f"[{name[: -len('.excalidraw')]}]({url})")
    print(f"![[{name}|1475]]")


if __name__ == "__main__":
    main()
