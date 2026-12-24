"""
ノートへのユーザーの指摘を反映するときの、機械でできる部分（note-feedback スキル）。

使い方（Vault のルートで実行）:
    python .agents/skills/note-feedback/scripts/feedback_tool.py review   "01_data/2026/12/12/ノート.md"          # 未対応のコメント（--all で全部）
    python .agents/skills/note-feedback/scripts/feedback_tool.py resolve  "01_data/…/ノート.md" --id rv-… --status 対応済み --reply "何をしたか"
    python .agents/skills/note-feedback/scripts/feedback_tool.py search   --query "RAG の言い方" --keyword 語 --exclude "01_data/…/ノート.md"
    python .agents/skills/note-feedback/scripts/feedback_tool.py snapshot "01_data/…/古いノート.md"             # 直す前の写しを .handoff/ に取る
    python .agents/skills/note-feedback/scripts/feedback_tool.py mark-edited "01_data/…/古いノート.md"         # ai_edited・ai_reviewed: false を足す
    python .agents/skills/note-feedback/scripts/feedback_tool.py verify   "01_data/…/古いノート.md" --target "01_data/…/ノート.md" --gone "古い記述"
    python .agents/skills/note-feedback/scripts/feedback_tool.py rules                                          # note-create に足した注意点の一覧
    python .agents/skills/note-feedback/scripts/feedback_tool.py add-rule "注意点の文" --source "どのノートの指摘か"   # 了承された注意点だけ

- 標準ライブラリだけで動く。ノートの本文は書き換えない（本文は AI が直す）。書くのは、レビューファイルの状態と返答、
  frontmatter の ai_edited・ai_reviewed、.handoff/note-feedback/ の写し、note-create の「指摘から足した注意点」の節だけ。
- 終了コード: 0 = 問題なし、1 = verify で NG、2 = 扱えない入力（Vault の外、図、触らない場所など）か RAG に接続できない（search は
  キーワード検索の結果だけは出す）。
"""
from __future__ import annotations

import argparse
import difflib
import datetime as dt
import json
import os
import re
import shutil
import subprocess
import sys
import urllib.error
import urllib.parse
import urllib.request
from pathlib import Path
from typing import Callable, TextIO

JST = dt.timezone(dt.timedelta(hours=9))
LFS_URL = os.environ.get("LFS_URL", "http://127.0.0.1:8079").rstrip("/")
SKIP_DIRS = {"node_modules"}  # ドットで始まるフォルダ（.obsidian、.git、.handoff、.trash）も見ない
# AGENTS.md の「触らないもの」（探す対象にも、直す対象にもしない）
PROTECTED_DIRS = {"00_templates", "03_Dataview", "04_pptx", "11_common_prompt", "70_gantt_csv", "80_script", "90_batch",
                  "Excalidraw", "Analysis", "Parts", "Media"}
PROTECTED_PATHS = ("01_data/common_image/",)
STATUSES = ("未対応", "対応済み", "見送り")
RULES_HEADING = "## 指摘から足した注意点"
EDIT_KEYS = {"modified", "ai_edited", "ai_reviewed"}  # 直したときに値が変わってよいキー
DATETIME_RE = re.compile(r"^\d{4}-\d{2}-\d{2} \d{2}:\d{2}:\d{2}$")


class Refused(Exception):
    """扱えない入力。終了コード 2。"""


# ---------------------------------------------------------------- 共通

def stamp(now: dt.datetime) -> str:
    return now.strftime("%Y-%m-%d %H:%M:%S")


def find_vault(start: Path) -> Path:
    for p in [start, *start.parents]:
        if (p / ".obsidian").is_dir() or (p / "AGENTS.md").is_file():
            return p
    raise Refused(f"Vault（.obsidian か AGENTS.md のあるフォルダ）の中で実行していない: {start}")


def read_text(path: Path) -> str:
    with open(path, encoding="utf-8", newline="") as f:
        return f.read()


def write_text(path: Path, text: str) -> None:
    with open(path, "w", encoding="utf-8", newline="") as f:
        f.write(text)


def split_front(text: str) -> tuple[str | None, str]:
    """(frontmatter の中身, 本文)。BOM は外して数えない。"""
    body = text[1:] if text.startswith("﻿") else text
    m = re.match(r"---\r?\n(.*?)\r?\n---[ \t]*(?:\r?\n|$)", body, re.S)
    if not m:
        return None, body
    return m.group(1), body[m.end():]


def front_keys(front: str | None) -> dict[str, str]:
    """トップレベルのキーと、その値（続くリストの行も含めた文字列）。"""
    keys: dict[str, str] = {}
    if not front:
        return keys
    current = None
    for line in front.splitlines():
        m = re.match(r"^([^\s:#][^:]*):(.*)$", line)
        if m and not line.startswith((" ", "\t", "-")):
            current = m.group(1).strip()
            keys[current] = m.group(2).strip()
        elif current is not None:
            keys[current] += "\n" + line.rstrip()
    return keys


def note_path(raw: str, cwd: Path, vault: Path) -> tuple[Path, str]:
    """ノートの絶対パスと Vault からのパス（/ 区切り）。"""
    path = Path(raw).expanduser()
    if not path.is_absolute():
        path = cwd / path
    path = path.resolve()
    try:
        rel = path.relative_to(vault).as_posix()
    except ValueError:
        raise Refused(f"Vault の中のノートではない: {path}")
    return path, rel


def is_protected(rel: str) -> str | None:
    """直してはいけない場所なら理由を返す。"""
    parts = rel.split("/")
    if any(p.startswith(".") for p in parts[:-1]):
        return "ドットで始まるフォルダの中"
    if parts[0] in PROTECTED_DIRS or rel.startswith(PROTECTED_PATHS):
        return f"AGENTS.md の「触らないもの」（{parts[0]}/）"
    if rel.endswith(".excalidraw.md"):
        return "図（.excalidraw.md）は文章として編集しない。直すときは新しい図として作り直す"
    if not rel.endswith(".md"):
        return "Markdown のノート（.md）ではない"
    return None


def editable_note(raw: str, cwd: Path, vault: Path) -> tuple[Path, str]:
    path, rel = note_path(raw, cwd, vault)
    reason = is_protected(rel)
    if reason:
        raise Refused(f"{rel}: {reason}")
    if not path.is_file():
        raise Refused(f"ノートが無い: {rel}")
    return path, rel


# ---------------------------------------------------------------- レビューファイル（Dagnetz Review）

def review_path(raw: str, cwd: Path, vault: Path) -> tuple[Path, str]:
    """ノートかレビューファイルのパスから、(レビューファイル, ノートの Vault からのパス)。"""
    path, rel = note_path(raw, cwd, vault)
    if rel.endswith(".review.md"):
        if not rel.startswith(".handoff/reviews/"):
            raise Refused(f"レビューファイルは .handoff/reviews/ の下にある: {rel}")
        return path, rel[len(".handoff/reviews/"):-len(".review.md")] + ".md"
    if not rel.endswith(".md"):
        raise Refused(f"Markdown のノート（.md）ではない: {rel}")
    return vault / ".handoff" / "reviews" / (rel[:-3] + ".review.md"), rel


FENCE_OPEN = re.compile(r"^(`{3,}|~{3,})[^`]*$")


def read_fence(lines: list[str], start: int) -> tuple[str, int, int] | None:
    """start 行目から始まるコードブロックの (中身, 開きの行, 閉じの行)。無ければ None。"""
    i = start
    while i < len(lines) and not lines[i].strip():
        i += 1
    if i >= len(lines):
        return None
    m = FENCE_OPEN.match(lines[i].rstrip("\r"))
    if not m:
        return None
    fence = m.group(1)
    for j in range(i + 1, len(lines)):
        s = lines[j].rstrip("\r").strip()
        if s.startswith(fence[0] * len(fence)) and set(s) == {fence[0]}:
            return "\n".join(x.rstrip("\r") for x in lines[i + 1:j]), i, j
    return None


def parse_blocks(text: str) -> tuple[list[str], list[tuple[int, int]]]:
    """行の一覧と、各コメントの (始まりの行, 終わりの行の次) の一覧。コードブロックの中の ## は区切りにしない。"""
    lines = text.split("\n")
    starts, in_code, fence = [], False, ""
    for i, line in enumerate(lines):
        s = line.rstrip("\r")
        if in_code:
            if s.strip().startswith(fence) and set(s.strip()) == {fence[0]}:
                in_code = False
            continue
        m = FENCE_OPEN.match(s)
        if m:
            in_code, fence = True, m.group(1)
            continue
        if s.startswith("## "):
            starts.append(i)
    blocks = [(s, starts[k + 1] if k + 1 < len(starts) else len(lines)) for k, s in enumerate(starts)]
    return lines, blocks


def parse_comment(lines: list[str], start: int, end: int) -> dict | None:
    item: dict = {"heading": lines[start].rstrip("\r")[3:].strip()}
    for i in range(start + 1, end):
        s = lines[i].rstrip("\r")
        m = re.match(r"^- (id|状態|種類|場所|日時|範囲|画像|印付きの画像|切り出した画像):[ \t]*(.*)$", s)
        if m and m.group(1) not in item:
            item[m.group(1)] = m.group(2).strip()
            continue
        for label in ("対象", "コメント", "AIの返答"):
            if s.strip() == f"{label}:" and label not in item:
                got = read_fence(lines[:end], i + 1)
                if got:
                    item[label] = got[0]
                    item[label + "_lines"] = (i, got[2])
    if not item.get("id") or "対象" not in item:
        return None
    return item


def load_review(path: Path) -> tuple[str, list[dict]]:
    text = read_text(path)
    lines, blocks = parse_blocks(text)
    items = []
    for s, e in blocks:
        item = parse_comment(lines, s, e)
        if item:
            item["_range"] = (s, e)
            items.append(item)
    return text, items


def fence_for(text: str) -> str:
    longest = max((len(m) for m in re.findall(r"`+", text)), default=0)
    return "`" * max(3, longest + 1)


def update_review(text: str, comment_id: str, status: str, reply: str, now: dt.datetime) -> str:
    newline = "\r\n" if "\r\n" in text else "\n"
    lf = text.replace("\r\n", "\n")
    lines, blocks = parse_blocks(lf)
    target = None
    for s, e in blocks:
        item = parse_comment(lines, s, e)
        if item and item["id"] == comment_id:
            target = (s, e, item)
    if target is None:
        raise Refused(f"id が {comment_id} のコメントが無い")
    s, e, item = target
    block = lines[s:e]
    for k, line in enumerate(block):
        if line.startswith("- 状態:"):
            block[k] = f"- 状態: {status}"
            break
    else:
        raise Refused(f"{comment_id}: 「- 状態:」の行が無い")
    fence = fence_for(reply)
    new_reply = ["AIの返答:", f"{fence}text", *reply.split("\n"), fence]
    if "AIの返答_lines" in item:
        a, b = item["AIの返答_lines"]
        block[a - s:b - s + 1] = new_reply
    else:
        while block and not block[-1].strip():
            block.pop()
        block += ["", *new_reply, ""]
    lines[s:e] = block
    out = "\n".join(lines)
    # 件数（frontmatter と冒頭の文）を今の中身に合わせる
    _, items = load_review_text(out)
    total, opened = len(items), sum(1 for it in items if it.get("状態") == "未対応")
    out = re.sub(r"(?m)^updated:.*$", f"updated: {stamp(now)}", out, count=1)
    out = re.sub(r"(?m)^comments:.*$", f"comments: {total}", out, count=1)
    out = re.sub(r"(?m)^open:.*$", f"open: {opened}", out, count=1)
    out = re.sub(r"（\d+件、うち未対応 \d+件）", f"（{total}件、うち未対応 {opened}件）", out, count=1)
    return out.replace("\n", newline)


def load_review_text(text: str) -> tuple[str, list[dict]]:
    lines, blocks = parse_blocks(text)
    return text, [it for it in (parse_comment(lines, s, e) for s, e in blocks) if it]


def cmd_review(args, vault: Path, cwd: Path, out: TextIO, now: dt.datetime) -> int:
    path, rel = review_path(args.note, cwd, vault)
    if not path.is_file():
        out.write(f"レビューファイルが無い: {path.relative_to(vault).as_posix()}（指摘はチャットで受け取る）\n")
        return 0
    _, items = load_review(path)
    shown = items if args.all else [it for it in items if it.get("状態") == "未対応"]
    out.write(f"# レビュー: {rel}\n")
    out.write(f"レビューファイル: {path}\n")
    out.write(f"コメント {len(items)} 件、うち未対応 {sum(1 for it in items if it.get('状態') == '未対応')} 件"
              f"（表示 {len(shown)} 件）\n")
    for it in shown:
        out.write(f"\n## {it['id']}  [{it.get('状態', '?')}] {it.get('種類', '')} {it.get('場所', '')}\n")
        out.write(f"対象: {it['対象']}\n")
        # 図の中の範囲へのコメント: 画像を開いて見てから直す（番号はレビューファイルの ## の番号）
        for label in ("範囲", "画像", "印付きの画像", "切り出した画像"):
            if it.get(label):
                out.write(f"{label}: {it[label]}\n")
        out.write(f"コメント: {it.get('コメント', '')}\n")
        if it.get("AIの返答"):
            out.write(f"AIの返答: {it['AIの返答']}\n")
    return 0


def cmd_resolve(args, vault: Path, cwd: Path, out: TextIO, now: dt.datetime) -> int:
    if args.status not in STATUSES:
        raise Refused(f"状態は {'・'.join(STATUSES)} のどれか: {args.status}")
    if args.status != "未対応" and not args.reply.strip():
        raise Refused("対応済み・見送りには --reply（何をしたか、しなかった理由）を書く")
    path, _ = review_path(args.note, cwd, vault)
    if not path.is_file():
        raise Refused(f"レビューファイルが無い: {path}")
    text = read_text(path)
    updated = update_review(text, args.id, args.status, args.reply, now)
    write_text(path, updated)
    _, items = load_review(path)
    item = next((it for it in items if it["id"] == args.id), None)
    if not item or item.get("状態") != args.status or item.get("AIの返答", "").strip() != args.reply.strip():
        out.write("検査: NG（書いた内容を読み直せない）\n")
        return 1
    opened = sum(1 for it in items if it.get("状態") == "未対応")
    out.write(f"{args.id} を {args.status} にした（未対応 残り {opened} 件）\n検査: OK\n")
    return 0


# ---------------------------------------------------------------- 矛盾の候補を探す

def iter_notes(vault: Path, all_vault: bool):
    root = vault if all_vault else vault / "01_data"
    for dirpath, dirnames, filenames in os.walk(root):
        rel_dir = Path(dirpath).relative_to(vault).as_posix()
        dirnames[:] = sorted(d for d in dirnames if not d.startswith(".") and d not in SKIP_DIRS
                             and not (rel_dir == "." and d in PROTECTED_DIRS))
        for name in sorted(filenames):
            rel = (Path(rel_dir) / name).as_posix() if rel_dir != "." else name
            if name.endswith(".md") and not is_protected(rel):
                yield vault / rel, rel


def open_url(url: str, timeout: float):
    """この PC の中のアプリには、プロキシを通さずにつなぐ（環境変数 HTTP_PROXY があると、中継に送られて失敗する）。"""
    if (urllib.parse.urlsplit(url).hostname or "") in ("127.0.0.1", "localhost", "::1"):
        return urllib.request.build_opener(urllib.request.ProxyHandler({})).open(url, timeout=timeout)
    return urllib.request.urlopen(url, timeout=timeout)


def rag_fetch(query: str, scope: Path, limit: int) -> list[dict]:
    params = urllib.parse.urlencode({"q": query, "full_path": str(scope), "skip_refresh": "true",
                                     "search_type": "hybrid", "limit": max(1, min(limit, 100))})
    with open_url(f"{LFS_URL}/api/search?{params}", timeout=60) as res:
        return json.load(res).get("items", [])


RAG_FETCH: Callable[[str, Path, int], list[dict]] = rag_fetch  # テストで差し替える


def keyword_hits(text: str, keywords: list[str], max_lines: int) -> tuple[list[str], list[tuple[int, str]]]:
    _, body = split_front(text)
    offset = text.count("\n", 0, len(text) - len(body))
    found, lines = [], []
    lowered = [k.lower() for k in keywords]
    for k, kl in zip(keywords, lowered):
        if kl in body.lower():
            found.append(k)
    if found:
        for n, line in enumerate(body.split("\n"), offset + 1):
            if any(kl in line.lower() for kl in lowered):
                lines.append((n, line.strip()[:200]))
                if len(lines) >= max_lines:
                    break
    return found, lines


def cmd_search(args, vault: Path, cwd: Path, out: TextIO, now: dt.datetime) -> int:
    if not args.query and not args.keyword:
        raise Refused("--query（RAG）か --keyword（キーワード）を1つ以上渡す")
    excluded = {note_path(e, cwd, vault)[1] for e in args.exclude}
    cands: dict[str, dict] = {}

    def entry(rel: str) -> dict:
        return cands.setdefault(rel, {"path": rel, "sources": [], "rag_score": 0.0, "rag_queries": [],
                                      "keywords": [], "lines": []})

    rag_ok = True
    scope = vault if args.all_vault else vault / "01_data"
    for q in args.query:
        try:
            items = RAG_FETCH(q, scope, args.limit)
        except (urllib.error.URLError, TimeoutError, OSError, ValueError) as e:
            rag_ok = False
            warn = getattr(args, "err", sys.stderr) if args.json else out  # --json の標準出力は JSON だけにする
            warn.write(f"WARN RAG（Local-fulltext-search, {LFS_URL}）に接続できない: {e}\n")
            break
        for it in items:
            full = it.get("full_path", "")
            try:
                rel = Path(full).resolve().relative_to(vault).as_posix()
            except ValueError:
                continue
            if rel in excluded or not rel.endswith(".md") or is_protected(rel):
                continue
            c = entry(rel)
            if "rag" not in c["sources"]:
                c["sources"].append("rag")
            score = it.get("hybrid_score")
            if isinstance(score, (int, float)):
                c["rag_score"] = max(c["rag_score"], float(score))
            if q not in c["rag_queries"]:
                c["rag_queries"].append(q)
    if args.keyword:
        for path, rel in iter_notes(vault, args.all_vault):
            if rel in excluded:
                continue
            try:
                text = read_text(path)
            except (OSError, UnicodeDecodeError):
                continue
            found, lines = keyword_hits(text, args.keyword, args.max_lines)
            if found:
                c = entry(rel)
                c["sources"].append("keyword")
                c["keywords"], c["lines"] = found, lines
    for rel, c in cands.items():
        path = vault / rel
        try:
            fm = front_keys(split_front(read_text(path))[0])
        except (OSError, UnicodeDecodeError):
            fm = {}
        c["created"] = fm.get("created", "")
        c["ai_generated"] = fm.get("ai_generated", "")
        c["ai_reviewed"] = fm.get("ai_reviewed", "")
        if not c["lines"] and args.keyword:
            try:
                c["lines"] = keyword_hits(read_text(path), args.keyword, args.max_lines)[1]
            except (OSError, UnicodeDecodeError):
                pass
    ranked = sorted(cands.values(), key=lambda c: (-len(c["sources"]), -len(c["keywords"]), -c["rag_score"], c["path"]))
    ranked = ranked[: args.top]
    if args.json:
        json.dump({"rag_ok": rag_ok, "candidates": ranked}, out, ensure_ascii=False, indent=2)
        out.write("\n")
    else:
        out.write(f"# 矛盾の候補（{len(ranked)} 件 / 全 {len(cands)} 件。RAG: {'OK' if rag_ok or not args.query else '接続できない'}）\n")
        out.write("候補を開いて読み、本当に食い違う記述だけを「古い記述・新しい内容・直し方の案」にする。\n")
        for i, c in enumerate(ranked, 1):
            name = Path(c["path"]).name[:-3]
            mark = "+".join(c["sources"])
            who = f"AI 作（{c['ai_generated']}、reviewed: {c['ai_reviewed'] or '-'}）" if c["ai_generated"] else "人"
            out.write(f"\n{i}. [[{name}]]  ({mark}, RAG {c['rag_score']:.3f}, 語 {len(c['keywords'])}, created {c['created'] or '-'}, {who})\n")
            out.write(f"   path: {c['path']}\n")
            if c["keywords"]:
                out.write(f"   語: {', '.join(c['keywords'])}\n")
            for n, line in c["lines"]:
                out.write(f"   L{n}: {line}\n")
    return 0 if rag_ok or not args.query else 2


# ---------------------------------------------------------------- 写し・印・検査

def snapshot_dir(vault: Path) -> Path:
    return vault / ".handoff" / "note-feedback" / "snapshots"


def latest_snapshot(vault: Path, rel: str) -> Path | None:
    root = snapshot_dir(vault)
    if not root.is_dir():
        return None
    found = sorted(p for p in root.glob(f"*/{rel}") if p.is_file())
    return found[-1] if found else None


def cmd_snapshot(args, vault: Path, cwd: Path, out: TextIO, now: dt.datetime) -> int:
    folder = snapshot_dir(vault) / now.strftime("%Y%m%d-%H%M%S")
    for raw in args.notes:
        path, rel = editable_note(raw, cwd, vault)
        dest = folder / rel
        dest.parent.mkdir(parents=True, exist_ok=True)
        shutil.copy2(path, dest)
        out.write(f"写し: {rel} → {dest.relative_to(vault).as_posix()}\n")
    return 0


def set_front_keys(text: str, values: dict[str, str]) -> str:
    """frontmatter の指定のキーだけを書き換える（無ければ閉じる --- の前に足す）。他の行は変えない。"""
    newline = "\r\n" if "\r\n" in text[:4096] else "\n"
    bom = "﻿" if text.startswith("﻿") else ""
    body = text[len(bom):]
    m = re.match(r"(---\r?\n)(.*?\r?\n)?(---[ \t]*(?:\r?\n|$))", body, re.S)
    if not m:
        head = "---" + newline + "".join(f"{k}: {v}{newline}" for k, v in values.items()) + "---" + newline
        return bom + head + body
    inner = m.group(2) or ""
    for key, value in values.items():
        pattern = rf"(?m)^{re.escape(key)}:[^\r\n]*"
        if re.search(pattern, inner):
            inner = re.sub(pattern, lambda _m, k=key, v=value: f"{k}: {v}", inner, count=1)
        else:
            inner += f"{key}: {value}{newline}"
    return bom + m.group(1) + inner + m.group(3) + body[m.end():]


def cmd_mark_edited(args, vault: Path, cwd: Path, out: TextIO, now: dt.datetime) -> int:
    for raw in args.notes:
        path, rel = editable_note(raw, cwd, vault)
        text = read_text(path)
        write_text(path, set_front_keys(text, {"ai_edited": stamp(now), "ai_reviewed": "false"}))
        out.write(f"印: {rel}（ai_edited: {stamp(now)} / ai_reviewed: false）\n")
    return 0


def protected_parts(text: str) -> dict[str, list[str]]:
    """直してはいけない部分（dataviewjs・dataview のコード、Templater、top の一覧）。"""
    return {
        "dataview のコード": re.findall(r"(?ms)^```dataview(?:js)?[ \t]*\r?\n.*?^```", text),
        "Templater のコード": re.findall(r"<%.*?%>", text, re.S),
        "ノートの一覧（custom-note-list）": re.findall(r"<!-- custom-note-list:start -->.*?<!-- custom-note-list:end -->", text, re.S),
    }


class Checks:
    def __init__(self, out: TextIO):
        self.out, self.ng = out, 0

    def ok(self, item: str, msg: str = "") -> None:
        self.out.write(f"OK   {item}" + (f": {msg}" if msg else "") + "\n")

    def bad(self, item: str, msg: str) -> None:
        self.ng += 1
        self.out.write(f"NG   {item}: {msg}\n")

    def warn(self, item: str, msg: str) -> None:
        self.out.write(f"WARN {item}: {msg}\n")


def run_check_note(vault: Path, path: Path, c: Checks) -> None:
    script = vault / ".agents" / "scripts" / "check_note.py"
    if not script.is_file():
        c.warn("check_note.py", "Vault に無いので飛ばした")
        return
    res = subprocess.run([sys.executable, str(script), str(path)], capture_output=True, text=True,
                         encoding="utf-8", errors="replace", cwd=vault)  # check_note.py は UTF-8 で出す
    ngs = [l for l in res.stdout.splitlines() if l.startswith("NG")]
    if res.returncode == 0:
        c.ok("check_note.py", "NG なし")
    else:
        for l in ngs:
            c.bad("check_note.py", l[4:].strip())


def verify_note(vault: Path, path: Path, rel: str, args, c: Checks, is_target: bool) -> None:
    c.out.write(f"## {rel}{'（指摘を受けたノート）' if is_target else ''}\n")
    reason = is_protected(rel)
    if reason:
        c.bad("場所", reason)
        return
    if not path.is_file():
        c.bad("ノート", "無い")
        return
    text = read_text(path)
    front, body = split_front(text)
    keys = front_keys(front)
    snap = latest_snapshot(vault, rel)
    edited = snap is not None and read_text(snap) != text
    if snap is None and not is_target:
        c.warn("写し", "snapshot が無いので、直す前との比べは飛ばした")
    if edited or is_target:
        if not DATETIME_RE.match(keys.get("ai_edited", "")):
            c.bad("ai_edited", "既存のノートを直したら ai_edited: <JST の日時> を足す（mark-edited）")
        else:
            c.ok("ai_edited", keys["ai_edited"])
    if keys.get("ai_reviewed") == "false":
        c.ok("ai_reviewed", "false")
    elif edited or is_target:
        c.bad("ai_reviewed", f"false にする（今: {keys.get('ai_reviewed')!r}）。true にするのは人だけ")
    if snap is not None:
        old = read_text(snap)
        old_keys = front_keys(split_front(old)[0])
        lost = [k for k in old_keys if k not in keys]
        changed = [k for k in old_keys if k in keys and k not in EDIT_KEYS and old_keys[k] != keys[k] and k != "tags"]
        if lost:
            c.bad("frontmatter", f"消えたキーがある: {lost}")
        if changed:
            c.warn("frontmatter", f"値が変わったキーがある（頼まれた変更か確かめる）: {changed}")
        if not lost and not changed:
            c.ok("frontmatter", "他のキーはそのまま")
        old_parts, new_parts = protected_parts(old), protected_parts(text)
        diff = [k for k in old_parts if old_parts[k] != new_parts[k]]
        if diff:
            c.bad("触らない部分", f"変わっている: {diff}")
        else:
            c.ok("触らない部分", "dataview・Templater・一覧はそのまま")
        if not edited:
            c.warn("中身", "写しと同じ（まだ直していない）")
    if not is_target or not args.notes:
        for g in args.gone:
            if g in body:
                c.bad("古い記述", f"まだ残っている: {g[:60]}")
            else:
                c.ok("古い記述", f"無くなった: {g[:60]}")
        for p in args.present:
            if p in body:
                c.ok("新しい記述", f"ある: {p[:60]}")
            else:
                c.bad("新しい記述", f"無い: {p[:60]}")
    if edited and not is_target:
        old_lines, new_lines = read_text(snap).splitlines(), text.splitlines()
        ops = [op for op in difflib.SequenceMatcher(a=old_lines, b=new_lines, autojunk=False).get_opcodes() if op[0] != "equal"]
        body_ops = [op for op in ops if not all(re.match(r"^(ai_edited|ai_reviewed|modified):", l) for l in old_lines[op[1]:op[2]] + new_lines[op[3]:op[4]])]
        if body_ops and all(op[0] == "insert" for op in body_ops):
            c.warn("直し方", "行を足しただけで、古い記述を消していない（リンクや追記ではなく、古い記述を書き換える）")
    if is_target:
        rpath, _ = review_path(rel, vault, vault)
        if rpath.is_file():
            _, items = load_review(rpath)
            opened = [it["id"] for it in items if it.get("状態") == "未対応"]
            if opened:
                c.bad("レビュー", f"未対応のコメントが残っている: {opened}")
            else:
                c.ok("レビュー", f"コメント {len(items)} 件、未対応なし")
        if "ai_generated" in keys and not args.no_check_note:
            run_check_note(vault, path, c)


def cmd_verify(args, vault: Path, cwd: Path, out: TextIO, now: dt.datetime) -> int:
    c = Checks(out)
    targets: list[tuple[Path, str, bool]] = []
    if args.target:
        p, r = note_path(args.target, cwd, vault)
        targets.append((p, r, True))
    for raw in args.notes:
        p, r = note_path(raw, cwd, vault)
        if not any(r == t[1] for t in targets):
            targets.append((p, r, False))
    if not targets:
        raise Refused("確かめるノートを渡す（--target か、直した古いノート）")
    for p, r, is_target in targets:
        verify_note(vault, p, r, args, c, is_target)
    out.write(f"--- NG {c.ng} 件\n")
    return 1 if c.ng else 0


# ---------------------------------------------------------------- note-create の注意点

def note_create_path(vault: Path) -> Path:
    return vault / ".agents" / "skills" / "note-create" / "SKILL.md"


def current_rules(text: str) -> list[str]:
    m = re.search(rf"(?ms)^{re.escape(RULES_HEADING)}[ \t]*\r?\n(.*?)(?=^## |\Z)", text)
    if not m:
        return []
    return [l[2:].strip() for l in m.group(1).splitlines() if l.startswith("- ")]


def norm(s: str) -> str:
    s = re.sub(r"（[^（）]*の指摘から）$", "", s)
    return re.sub(r"[\s、。,.「」『』`]", "", s).lower()


def cmd_rules(args, vault: Path, cwd: Path, out: TextIO, now: dt.datetime) -> int:
    path = note_create_path(vault)
    rules = current_rules(read_text(path)) if path.is_file() else []
    out.write(f"# note-create の「{RULES_HEADING[3:]}」（{len(rules)} 件）\n")
    for r in rules:
        out.write(f"- {r}\n")
    return 0


def cmd_add_rule(args, vault: Path, cwd: Path, out: TextIO, now: dt.datetime) -> int:
    path = note_create_path(vault)
    if not path.is_file():
        raise Refused(f"note-create のスキルが無い: {path}")
    rule = " ".join(args.text.split())
    if not rule or rule.startswith(("-", "#")):
        raise Refused("注意点は1行の文で渡す（先頭に - や # を付けない）")
    text = read_text(path)
    newline = "\r\n" if "\r\n" in text else "\n"
    for r in current_rules(text):
        if norm(r) == norm(rule) or norm(rule) in norm(r):
            out.write(f"もうある（足さなかった）: {r}\n")
            return 0
    source = f"（{now.strftime('%Y-%m-%d')}、{args.source}の指摘から）" if args.source else f"（{now.strftime('%Y-%m-%d')} の指摘から）"
    line = f"- {rule}{source}"
    lf = text.replace("\r\n", "\n")
    m = re.search(rf"(?ms)^{re.escape(RULES_HEADING)}[ \t]*\n(.*?)(?=^## |\Z)", lf)
    if m:
        section = m.group(1).rstrip("\n")
        new_section = (section + "\n" if section else "") + line + "\n\n"
        lf = lf[:m.start(1)] + new_section + lf[m.end(1):]
    else:
        block = (f"{RULES_HEADING}\n\nノートを読んだ人の指摘から足した注意点。書くときと手順7の見直しで守る"
                 f"（note-feedback スキルが、人の了承を取ってから足す）。\n\n{line}\n\n")
        anchor = re.search(r"(?m)^## してはいけないこと", lf)
        if anchor:
            lf = lf[:anchor.start()] + block + lf[anchor.start():]
        else:
            lf = lf.rstrip("\n") + "\n\n" + block.rstrip("\n") + "\n"
    write_text(path, lf.replace("\n", newline))
    if line[2:] not in current_rules(read_text(path)):
        out.write("検査: NG（足した文を読み直せない）\n")
        return 1
    out.write(f"note-create に足した: {line}\n検査: OK\n")
    return 0


# ---------------------------------------------------------------- 入口

def build_parser() -> argparse.ArgumentParser:
    p = argparse.ArgumentParser(description="ノートへの指摘を反映するときの、機械でできる部分")
    sub = p.add_subparsers(dest="cmd", required=True)
    s = sub.add_parser("review", help="レビューファイル（.handoff/reviews/）のコメントを出す")
    s.add_argument("note", help="ノートかレビューファイルのパス")
    s.add_argument("--all", action="store_true", help="対応済み・見送りも出す")
    s = sub.add_parser("resolve", help="レビューファイルのコメントの状態と AI の返答を書く")
    s.add_argument("note")
    s.add_argument("--id", required=True)
    s.add_argument("--status", required=True, help="対応済み / 見送り / 未対応")
    s.add_argument("--reply", default="", help="何をしたか（しなかった理由）")
    s = sub.add_parser("search", help="矛盾しそうな過去のノートを RAG とキーワードで探す")
    s.add_argument("--query", action="append", default=[], help="RAG に渡す文（言い換えて何度でも）")
    s.add_argument("--keyword", action="append", default=[], help="キーワード（どれか1つを含むノート。大文字・小文字は区別しない）")
    s.add_argument("--exclude", action="append", default=[], help="除くノート（指摘を受けたノートなど）")
    s.add_argument("--limit", type=int, default=15, help="RAG の1回の件数")
    s.add_argument("--top", type=int, default=30, help="出す候補の数")
    s.add_argument("--max-lines", type=int, default=5, help="1ノートで出す一致行の数")
    s.add_argument("--all-vault", action="store_true", help="01_data だけでなく Vault 全体（触らない場所を除く）")
    s.add_argument("--json", action="store_true")
    s = sub.add_parser("snapshot", help="直す前の写しを .handoff/note-feedback/snapshots/ に取る")
    s.add_argument("notes", nargs="+")
    s = sub.add_parser("mark-edited", help="frontmatter に ai_edited・ai_reviewed: false を足す")
    s.add_argument("notes", nargs="+")
    s = sub.add_parser("verify", help="直した後の検査")
    s.add_argument("notes", nargs="*", help="直した古いノート")
    s.add_argument("--target", help="指摘を受けたノート（レビューの未対応と check_note.py も見る）")
    s.add_argument("--gone", action="append", default=[], help="無くなっているべき古い記述（直した古いノートで見る）")
    s.add_argument("--present", action="append", default=[], help="あるべき新しい記述")
    s.add_argument("--no-check-note", action="store_true")
    sub.add_parser("rules", help="note-create に足した注意点の一覧")
    s = sub.add_parser("add-rule", help="了承された注意点を note-create に足す")
    s.add_argument("text")
    s.add_argument("--source", default="", help="どのノートの指摘か（例: 株の戦略一覧）")
    return p


COMMANDS = {"review": cmd_review, "resolve": cmd_resolve, "search": cmd_search, "snapshot": cmd_snapshot,
            "mark-edited": cmd_mark_edited, "verify": cmd_verify, "rules": cmd_rules, "add-rule": cmd_add_rule}


def main(argv: list[str] | None = None, stdout: TextIO | None = None, stderr: TextIO | None = None,
         cwd: Path | None = None, now: dt.datetime | None = None) -> int:
    out, err = stdout or sys.stdout, stderr or sys.stderr
    if stdout is None:
        for stream in (sys.stdout, sys.stderr):
            if hasattr(stream, "reconfigure"):
                stream.reconfigure(encoding="utf-8")  # Windows の標準出力の文字化けを防ぐ (tag_tool.py と同じ)
    cwd = (cwd or Path.cwd()).resolve()
    now = now or dt.datetime.now(JST).replace(tzinfo=None)
    args = build_parser().parse_args(argv)
    args.err = err  # search --json の WARN を、標準出力の JSON に混ぜずに出す先
    try:
        vault = find_vault(cwd)
        return COMMANDS[args.cmd](args, vault, cwd, out, now)
    except Refused as e:
        err.write(f"扱えない: {e}\n")
        return 2


if __name__ == "__main__":
    sys.exit(main())
