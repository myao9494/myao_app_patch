"""
自作の RAG（Local-fulltext-search）で、Vault の関連ノートを探す。読み取りだけで、ノートは変更しない。

使い方（Vault のルートで実行）:
    python .agents/scripts/rag_search.py "見積" "倉庫 工程" "生コン 単価"     # 語を変えて何度か探し、合わせて並べる（おすすめ）
    python .agents/scripts/rag_search.py "優待 クロス" --limit 15 --all-vault

- 検索先: Local-fulltext-search の API（既定 http://127.0.0.1:8079。環境変数 LFS_URL で変える）。
- 方式: hybrid（キーワード検索とベクトル検索を合成。アプリの既定）。
- 語: 1つの引用符の中に空白で並べると「全部を含む」。語を足すほど減るので、少ししか出ないときは語を分けて探し直す。
  別々の引用符にすると、それぞれ探して合わせる（両方に出たノートが先）。
- 範囲: 既定は Vault の 01_data。--all-vault で Vault 全体。
- skip_refresh=true で呼ぶ（インデックスを作り直さず、今あるインデックスから探す。作ったばかりのノートは出ないことがある）。
- アプリが動いていないときは終了コード 2 で止まる。起動方法は ~/000_work/app/Local-fulltext-search/README.md（mac は start_dev.sh、Windows は start_windows.bat）。
  --fallback を付けると、止まらずに、ノートの名前と本文の語の一致だけで探す（意味の近いものは出ない）。
"""
import argparse
import collections
import json
import os
import re
import sys
import unicodedata
import urllib.error
import urllib.parse
import urllib.request

VAULT = os.path.abspath(os.path.join(os.path.dirname(__file__), "..", ".."))
BASE_URL = os.environ.get("LFS_URL", "http://127.0.0.1:8079").rstrip("/")
ENOUGH = 3  # 語を含むノートがこれより少なければ、語を分けて探し直す
MAX_WORDS = 5
WORD_WEIGHT = 0.5  # 分けた語だけで出たノートは、全部の語で出たノートより後にする
DRAWING_WEIGHT = 0.5  # 図（.excalidraw.md）は、図を載せたノートと同じ語で出るので、ノートより後にする
MATCH_LABELS = {"both": "語と意味", "keyword_only": "語", "vector_only": "意味だけ"}
MATCH_ORDER = ["both", "keyword_only", "vector_only"]
SKIP_DIRS = {"node_modules"}
SNIPPET_CHARS = 160


class SearchUnavailable(Exception):
    """Local-fulltext-search につながらない。"""


def open_url(url, timeout):
    """この PC の中のアプリには、プロキシを通さずにつなぐ（環境変数 HTTP_PROXY があると、中継に送られて失敗する）。"""
    if (urllib.parse.urlsplit(url).hostname or "") in ("127.0.0.1", "localhost", "::1"):
        return urllib.request.build_opener(urllib.request.ProxyHandler({})).open(url, timeout=timeout)
    return urllib.request.urlopen(url, timeout=timeout)


def fetch(query, scope, limit):
    params = urllib.parse.urlencode({
        "q": query,
        "full_path": scope,
        "skip_refresh": "true",
        "search_type": "hybrid",
        "limit": max(1, min(limit, 100)),
    })
    try:
        with open_url(f"{BASE_URL}/api/search?{params}", timeout=60) as res:
            return json.load(res)
    except (OSError, ValueError) as e:  # URLError・TimeoutError は OSError。ValueError は JSON でない返事
        raise SearchUnavailable(str(e)) from e


def iter_notes(folder):
    for dirpath, dirnames, filenames in os.walk(folder):
        dirnames[:] = sorted(d for d in dirnames if not d.startswith(".") and d not in SKIP_DIRS)
        for name in sorted(filenames):
            if name.endswith(".md"):
                yield os.path.join(dirpath, name)


def rel_path(path):
    """Vault からの相対（/ 区切り）。Windows のアプリは「C:/…」と「C:\\…」のどちらで返しても同じにする。"""
    full = os.path.normpath(path)
    root = os.path.normcase(os.path.normpath(VAULT)) + os.sep
    if os.path.normcase(full).startswith(root):
        full = full[len(root):]
    return full.replace(os.sep, "/")


def note_name(path):
    name = os.path.basename(path)
    if name.endswith(".excalidraw.md"):
        return name[: -len(".md")]
    return name[: -len(".md")] if name.endswith(".md") else name


def front_matter(path):
    if not path.endswith(".md"):
        return ""
    try:
        with open(path, encoding="utf-8", errors="replace") as f:
            head = f.read(4000)
    except OSError:
        return ""
    m = re.match(r"---\r?\n(.*?)\r?\n---", head, re.S)
    return m.group(1) if m else ""


def clean_snippet(text):
    text = re.sub(r"</?mark>", "", text or "")
    return " ".join(text.split())[:SNIPPET_CHARS]


def norm(text):
    return unicodedata.normalize("NFKC", text).casefold()


def scan(queries, scope):
    """アプリにつながらないときの代わり。ノートの名前と本文に、語があるかだけを見る。"""
    found = {}
    for path in iter_notes(scope):
        try:
            with open(path, encoding="utf-8", errors="replace") as f:
                text = f.read()
        except OSError:
            continue
        name, lines = norm(note_name(path)), text.splitlines()
        body = norm(text)
        for query in queries:
            words = [norm(w) for w in query.split()]
            points = sum(1.0 if w in name else 0.5 if w in body else 0.0 for w in words) / len(words)
            if not points:
                continue
            hit = found.setdefault(path, {"score": 0.0, "terms": [], "match": "keyword_only", "snippet": ""})
            hit["score"] += points
            hit["terms"].append(query)
            hit["snippet"] = hit["snippet"] or next((clean_snippet(line) for line in lines if any(w in norm(line) for w in words)), "")
    return found


def collect(queries, scope, limit, fetch, notes):
    found = {}

    def add(term, items, weight):
        for rank, item in enumerate(items, 1):
            path = item.get("full_path", "")
            if not path:
                continue
            score = item.get("hybrid_score")
            score = score if isinstance(score, (int, float)) else 1.0 / rank
            match = item.get("match_type") if item.get("match_type") in MATCH_ORDER else "keyword_only"
            hit = found.setdefault(os.path.normpath(path), {"score": 0.0, "terms": [], "match": match, "snippet": ""})
            hit["score"] += weight * score
            if term not in hit["terms"]:
                hit["terms"].append(term)
            hit["match"] = min(hit["match"], match, key=MATCH_ORDER.index)
            hit["snippet"] = hit["snippet"] or clean_snippet(item.get("salient_sentence") or item.get("snippet"))

    done = set()
    for query in queries:
        items = fetch(query, scope, limit).get("items", [])
        done.add(query)
        add(query, items, 1.0)
        words = [w for w in dict.fromkeys(query.split()) if w.upper() != "OR" and not w.startswith("-")][:MAX_WORDS]
        if len(words) < 2 or sum(1 for i in items if i.get("match_type") != "vector_only") >= ENOUGH:
            continue
        notes.append(f"「{query}」は少ししか出ないので、語を分けて探し直した")
        for word in words:
            if word not in done:
                done.add(word)
                add(word, fetch(word, scope, limit).get("items", []), WORD_WEIGHT)
    return found


def search(queries, scope=None, limit=10, fallback=False, fetch=None):
    """語ごとに探して合わせ、{queries, mode, url, notes, items} を返す。つながらず fallback でもなければ SearchUnavailable。"""
    scope = scope or os.path.join(VAULT, "01_data")
    queries = [q for q in dict.fromkeys(" ".join(q.split()) for q in queries) if q]
    notes, mode = [], "hybrid"
    try:
        found = collect(queries, scope, limit, fetch or globals()["fetch"], notes)
    except SearchUnavailable as e:
        if not fallback:
            raise
        mode = "keyword-scan"
        notes = [f"検索アプリに接続できない（{e}）ので、ノートの名前と本文の語の一致だけで探した（意味の近いものは出ていない）"]
        found = scan(queries, scope)

    same = collections.Counter(note_name(p) for p in iter_notes(VAULT))
    items, gone = [], 0
    for path, hit in found.items():
        if path.endswith(".excalidraw.md"):
            hit["score"] *= DRAWING_WEIGHT
    for path, hit in sorted(found.items(), key=lambda kv: (-kv[1]["score"], kv[0])):
        if not os.path.isfile(path):
            gone += 1
            continue
        front = front_matter(path)
        name, rel = note_name(path), rel_path(path)
        target = name if same[name] <= 1 else (rel[: -len(".md")] if rel.endswith(".md") else rel)
        items.append({
            "name": name, "link": f"[[{target}]]", "path": rel, "score": round(hit["score"], 3),
            "terms": hit["terms"], "match": hit["match"], "snippet": hit["snippet"],
            "ai_unreviewed": bool(re.search(r"(?m)^ai_generated:[ \t]*\S", front)) and not re.search(r"(?mi)^ai_reviewed:[ \t]*true", front),
        })
    if gone:
        notes.append(f"もう無いノートが {gone} 件出たので除いた（インデックスが古い）")
    return {"queries": queries, "mode": mode, "url": BASE_URL, "notes": notes, "items": items[:limit]}


def main(argv=None):
    for stream in (sys.stdout, sys.stderr):
        if hasattr(stream, "reconfigure"):
            stream.reconfigure(encoding="utf-8")  # Windows の標準出力の文字化けを防ぐ (tag_tool.py と同じ)
    parser = argparse.ArgumentParser()
    parser.add_argument("queries", nargs="+", metavar="語", help="探す語。言い換え・固有名を、別々の引用符で並べる")
    parser.add_argument("--limit", type=int, default=10)
    parser.add_argument("--all-vault", action="store_true", help="01_data だけでなく Vault 全体を探す")
    parser.add_argument("--fallback", action="store_true", help="アプリにつながらないとき、止まらずに語の一致だけで探す")
    parser.add_argument("--json", action="store_true", help="結果を1つの JSON で出す（ほかのスクリプト用）")
    args = parser.parse_args(argv)
    if not any(q.strip() for q in args.queries):
        parser.error("探す語が空")

    try:
        result = search(args.queries, VAULT if args.all_vault else None, max(1, args.limit), args.fallback, fetch)
    except SearchUnavailable as e:
        print(f"RAG（Local-fulltext-search）に接続できない: {BASE_URL} ({e})", file=sys.stderr)
        print("同じ語に --fallback を付けると、語の一致だけで探せる。意味でも探すなら、アプリを起動してからもう一度実行する（~/000_work/app/Local-fulltext-search/README.md）。", file=sys.stderr)
        return 2
    if args.json:
        print(json.dumps(result, ensure_ascii=False))
        return 0

    print(f"# 検索: {' / '.join(result['queries'])}（{len(result['items'])} 件、方式: {result['mode']}）")
    for note in result["notes"]:
        print(f"注意: {note}")
    for i, it in enumerate(result["items"], 1):
        marks = [MATCH_LABELS[it["match"]], f"score {it['score']:.3f}"]
        if len(result["queries"]) > 1 or it["terms"] != result["queries"]:
            marks.append("一致した語: " + "、".join(it["terms"]))
        if it["ai_unreviewed"]:
            marks.append("AI が書いた・未確認")
        print(f"{i}. {it['link']}  ({', '.join(marks)})")
        print(f"   path: {it['path']}")
        if it["snippet"]:
            print(f"   抜粋: {it['snippet']}")
    return 0


if __name__ == "__main__":
    sys.exit(main())
