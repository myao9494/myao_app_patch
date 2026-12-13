"""
Vault の既存タグを、frontmatter の tags から集めて件数の多い順に出す。

使い方（Vault のルートで実行。Windows は python3 を python に読み替える）:
    python3 .agents/scripts/list_tags.py            # 全部
    python3 .agents/scripts/list_tags.py サーバ      # 名前に「サーバ」を含むタグだけ（大文字小文字は区別しない）

対象: Vault の中の .md すべて。ドットで始まるフォルダ（.obsidian など）、node_modules、00_templates は除く。
読み取りだけで、ファイルは変更しない。
"""
import collections
import os
import re
import sys

SKIP_DIRS = {"node_modules", "00_templates"}


def tags_in(text):
    m = re.match(r"---\r?\n(.*?)\r?\n---", text, re.S)
    if not m:
        return []
    tm = re.search(r"^tags:[ \t]*(.*)\n((?:[ \t]+-.*\n?)*)", m.group(1) + "\n", re.M)
    if not tm:
        return []
    values = re.findall(r"^[ \t]+-[ \t]*(.+)$", tm.group(2), re.M)
    inline = tm.group(1).strip()
    if inline:
        values += re.split(r"\s*,\s*", inline.strip("[]"))
    return [v.strip().strip("\"'").lstrip("#") for v in values if v.strip()]


def main():
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")  # Windows の標準出力の文字化けを防ぐ (tag_tool.py と同じ)
    keyword = sys.argv[1].lower() if len(sys.argv) > 1 else ""
    counts = collections.Counter()
    for dirpath, dirnames, filenames in os.walk("."):
        dirnames[:] = [d for d in dirnames if not d.startswith(".") and d not in SKIP_DIRS]
        for name in filenames:
            if not name.endswith(".md"):
                continue
            with open(os.path.join(dirpath, name), encoding="utf-8", errors="ignore") as f:
                counts.update(t for t in tags_in(f.read()) if t)
    for tag, n in counts.most_common():
        if keyword in tag.lower():
            print(f"{n}\t{tag}")


if __name__ == "__main__":
    main()
