"""
テキスト差分（Git差分画面・HTMLレポート用）の行データ生成。
- 文字コード判定: BOM付きUTF-8 / UTF-8 / CP932。NUL・制御文字の多い内容はバイナリとして拒否する
- 行の対応付け: 先頭・末尾の共通行を除いてから histogram diff（git diff --histogram と同じ考え方）で比べる。
  珍しい行ほど目印にするので、空行や `}` `display: flex;` のようによく出る行が離れた場所どうしを結ばない。
  以前の SequenceMatcher（いちばん長く一致する並びから決める）より、変更扱いの行が少なく git の結果に近い
- よく出る行（64回より多い）しか共通しない範囲だけは SequenceMatcher で比べ、空行や `:` `---` などの単純な行は
  junk 扱いにする
- 対応がつかなかった範囲（置換ブロック）の中は、位置の順ではなく似ている行どうしを同じ段に並べる
  （空白だけが違う行 → 似ている行の順。どちらにも当たらない行だけを位置の順に並べる）。以前は位置の順に
  並べていたため、上に1行足して下の行を少し直すと、直した行が無関係な行と対になって「まるごと削除」と
  「まるごと追加」に分かれて見えた（字下げを変えたコードも同じ）
- 行内ハイライト: 英数字・漢字・ひらがな・カタカナの塊と記号を単位に比較する
- Obsidian Excalidraw の埋め込みデータ行は比較・表示から除外する（行インデックスは元ファイルのまま）
- Markdown で「書式の違いを無視」するとき（ignore_format）は、プラグインやリンターが変えがちな書式だけの違いを
  変更として扱わず kind "format" の行（画面では薄い色）にする。無視するのは、行頭・行中の空白（全角・タブ・表の
  位置合わせを含む）、空行の追加・削除、箇条書き記号の種類（- * +）、番号付きリストの番号と `.` / `)`、
  強調の記号（_ と *）、区切り線の書き方（--- *** ___）、ファイル末尾の改行の有無。
  行末の空白（2つで改行の意味がある）、見出しのレベル、記号の有無、チェックボックスの状態は無視しない。
  フロントマターとコードブロックの中は書式に意味があるので、そのまま比べる。
"""

from __future__ import annotations

import difflib
import re

from fastapi import HTTPException

MAX_TEXT_BYTES = 5 * 1024 * 1024
MAX_TEXT_DIFF_LINES = 30_000
MAX_INLINE_DIFF_CHARS = 20_000
# SequenceMatcher は同じトークンが繰り返される長い行で計算量がほぼ3乗に増える（2,800トークンで約28秒）。
# 両側のトークン数の積がこれを超える行は、共通の先頭・末尾を除いた中間を変更として強調する（線形時間）。
MAX_INLINE_DIFF_TOKEN_PRODUCT = 250_000
# 置換ブロックの中で旧・新の行を「同じ行を直したもの」として対にする似ている度合い（空白を除いた文字の一致率）。
# 対にしない行は位置の順に並べる（以前と同じ）ので、下げすぎても無関係な行を対にするだけで大きくは崩れない。
PAIR_SIMILARITY_THRESHOLD = 0.5
# 似ている行を探すのは旧の行数 × 新の行数がこの値までのブロックだけ（全部の組の似ている度合いを測るため）。
# 超えるブロック（大きな書き換え）は以前どおり位置の順に並べる。
MAX_PAIR_CELLS = 40_000
# histogram diff で目印にしない行の出現回数（git と同じ 64）。これより多い行しか共通しない範囲は SequenceMatcher で比べる。
HISTOGRAM_MAX_OCCURRENCES = 64
# 変更のまとまりの位置を字下げで選ぶとき（git の indent heuristic）の定数。値は git の xdiffi.c と同じ。
INDENT_MAX = 200
INDENT_MAX_BLANKS = 20
INDENT_MAX_SLIDING = 100
INDENT_WEIGHT = 60
WHITESPACE_RE = re.compile(r"\s+")
# 漢字・ひらがな・カタカナ（々・ー を含む）だけの文字列。文書の行内比較で、語の中の文字の増減だけを強調するときに使う
CJK_WORD_RE = re.compile(r"[\u3005\u3040-\u30ff\u4e00-\u9faf]+")
# 内容のある語（2文字以上続く漢字・カタカナ・英数字）。これを含まない短い一致（助詞・句読点・空白）だけを偶然の一致とみなす
CONTENT_TEXT_RE = re.compile(r"[\u3005\u4e00-\u9faf\u30a0-\u30ff]{2,}|[A-Za-z0-9]{2,}")
# 行どうしの似ている度合いを測る単位。識別子は camelCase・snake_case の部分に分ける
# （`mod_old` と `mod_new` を「似ていない」としないため）。空白は数えない。
SIMILARITY_TOKEN_RE = re.compile(
    r"[A-Z]?[a-z]+|[A-Z]+(?![a-z])|[0-9]+"
    r"|[一-龯]+"
    r"|[぀-ゟ]+"
    r"|[゠-ヿ]+"
    r"|\S"
)
EXCALIDRAW_PLUGIN_MARKER_RE = re.compile(r"(?im)^\s*excalidraw-plugin\s*:\s*parsed\s*$")
EXCALIDRAW_DATA_HEADING_RE = re.compile(r"(?i)^\s{0,3}#{1,6}\s+excalidraw\s+data\s*$")
EXCALIDRAW_FENCE_RE = re.compile(r"(?i)^\s*```(?:compressed-json|json)\s*$")
MARKDOWN_SUFFIXES = (".md", ".markdown")
# 差分の出し方を文書向けにする拡張子（Markdown・テキスト・軽量マークアップ）。コード・データの拡張子はコード向け。
# どちらにもない拡張子（拡張子なしを含む）は、中身が文章らしいかで決める（_looks_like_prose）。
DOCUMENT_SUFFIXES = (".md", ".markdown", ".mdx", ".txt", ".text", ".rst", ".adoc", ".asciidoc", ".org", ".tex")
CODE_SUFFIXES = frozenset(
    ".py .pyi .js .jsx .mjs .cjs .ts .tsx .vue .svelte .java .kt .kts .scala .go .rs .c .h .cc .cpp .hpp .cs .swift "
    ".m .mm .rb .php .pl .lua .r .sh .bash .zsh .fish .ps1 .bat .cmd .sql .css .scss .sass .less .html .htm .xml "
    ".svg .json .jsonc .yaml .yml .toml .ini .cfg .conf .properties .csv .tsv .gradle .cmake .make .mk .dockerfile "
    ".tf .proto .graphql .vb .vbs .bas .ipynb .env .lock".split()
)
PROSE_CODE_CHARS_RE = re.compile(r"[;{}=<>\[\]()$#|\\]")
PROSE_CJK_RE = re.compile(r"[\u3040-\u30ff\u4e00-\u9faf]")
# 行頭の記号。引用（>）の後の、見出し（#）・箇条書き（- * +）・番号付きリスト（1. / 1)）。後ろに空白が要る
# （`#tag` や `-1` は記号ではない。空白を消して比べるので、ここで記号を別の文字に置き換えて区別する）。
MARKDOWN_PREFIX_RE = re.compile(r"^((?:[ \t\u3000]*>)*)[ \t\u3000]*(?:(#{1,6})|([-*+])|(\d{1,9})[.)])(?=[ \t\u3000]|$)")
MARKDOWN_HR_RE = re.compile(r"^[ \t\u3000]*([-*_])(?:[ \t\u3000]*\1){2,}[ \t\u3000]*$")
MARKDOWN_FENCE_RE = re.compile(r"^[ \t]*(`{3,}|~{3,})")
# `_強調_` / `__太字__` を `*` に揃える。単語の途中の `_`（snake_case）は強調にならないので対象外。
MARKDOWN_UNDERSCORE_EMPHASIS_RE = re.compile(r"(?<![\w\\])(__|_)(?![\s_])(.+?)(?<![\s_\\])\1(?!\w)")
MARKDOWN_SPACE_RE = re.compile(r"[ \t\u3000]+")
TOKEN_SPLIT_RE = re.compile(
    r"[a-zA-Z0-9_]+"               # 英数字・アンダースコア（Python識別子、英単語）
    r"|[\u4e00-\u9faf]+"          # 漢字の連続
    r"|[\u3040-\u309f]+"          # ひらがなの連続
    r"|[\u30a0-\u30ff]+"          # カタカナの連続
    r"|[ \t]+"                     # 空白・インデント
    r"|[^\w\s]"                    # 記号（括弧、句読点、演算子等）
    r"|."                          # その他フォールバック
)
# 書式の違いを無視するときの行内比較用。`_` を単独のトークンにして `*` と同じに扱う。
MARKDOWN_TOKEN_SPLIT_RE = re.compile(
    r"[a-zA-Z0-9]+"
    r"|_"
    r"|[\u4e00-\u9faf]+"
    r"|[\u3040-\u309f]+"
    r"|[\u30a0-\u30ff]+"
    r"|[ \t\u3000]+"
    r"|[^\w\s]"
    r"|."
)


def decode_git_text(content: bytes) -> tuple[str, str]:
    if len(content) > MAX_TEXT_BYTES:
        raise HTTPException(status_code=413, detail=f"テキストファイルが上限（{MAX_TEXT_BYTES // (1024 * 1024)} MB）を超えています")
    if b"\x00" in content:
        raise HTTPException(status_code=422, detail="バイナリファイルはテキストとして表示できません")
    control_bytes = sum(byte < 32 and byte not in {9, 10, 12, 13} for byte in content)
    if content and control_bytes / len(content) > 0.01:
        raise HTTPException(status_code=422, detail="バイナリファイルはテキストとして表示できません")
    if content.startswith(b"\xef\xbb\xbf"):
        return content.decode("utf-8-sig"), "utf-8-sig"
    for encoding in ("utf-8", "cp932"):
        try:
            return content.decode(encoding), encoding
        except UnicodeDecodeError:
            continue
    return content.decode("utf-8", errors="replace"), "utf-8 (replacement characters)"


def _is_trivial_line(line: str) -> bool:
    stripped = line.strip()
    return not stripped or stripped in {":", "{", "}", "pass", "---"}


def _sequence_opcodes(
    old_lines: list[str],
    new_lines: list[str],
    old_offset: int,
    new_offset: int,
) -> list[tuple[str, int, int, int, int]]:
    if not old_lines and not new_lines:
        return []
    matcher = difflib.SequenceMatcher(
        _is_trivial_line,
        old_lines,
        new_lines,
        autojunk=max(len(old_lines), len(new_lines)) > 2_000,
    )
    return [
        (tag, i1 + old_offset, i2 + old_offset, j1 + new_offset, j2 + new_offset)
        for tag, i1, i2, j1, j2 in matcher.get_opcodes()
    ]


def _histogram_lcs(
    old_ids: list[int],
    new_ids: list[int],
    old_start: int,
    old_end: int,
    new_start: int,
    new_end: int,
) -> tuple[int, int, int, int] | None | bool:
    """histogram diff（git の xhistogram.c）の1段: 範囲の中で、いちばん珍しい行を含む一致の並びを探す。

    旧側での出現回数が少ない行ほど目印に向く（空行や `}` のようなよくある行は、離れた場所どうしを結びやすい）。
    出現回数の最小値が同じなら長い並びを選ぶ。戻り値は (旧の始め, 旧の終わり, 新の始め, 新の終わり)。
    共通する行がなければ None、共通する行がどれも HISTOGRAM_MAX_OCCURRENCES 回より多ければ False（別の方法で比べる）。
    """
    occurrences: dict[int, list[int]] = {}
    for index in range(old_start, old_end):
        occurrences.setdefault(old_ids[index], []).append(index)
    best: tuple[int, int, int, int] | None = None
    best_count = HISTOGRAM_MAX_OCCURRENCES + 1
    best_distance = 0
    # 珍しさと長さが同じ候補は、範囲の真ん中に近いものを選ぶ（git は最初に見つけたもの）。最初のものを選ぶと、
    # 変更が散らばった長いファイル（3万行で3行に1行変更）で毎回端の小さな並びだけを切り出し、20秒以上かかった。
    middle2 = new_start + new_end
    has_common = False
    new_pos = new_start
    while new_pos < new_end:
        new_next = new_pos + 1
        positions = occurrences.get(new_ids[new_pos])
        if positions is not None:
            has_common = True
            if len(positions) <= best_count:
                k = 0
                while k < len(positions):
                    match_old_start = match_old_end = positions[k]
                    match_new_start = match_new_end = new_pos
                    rarity = len(positions)
                    while (
                        old_start < match_old_start
                        and new_start < match_new_start
                        and old_ids[match_old_start - 1] == new_ids[match_new_start - 1]
                    ):
                        match_old_start -= 1
                        match_new_start -= 1
                        if rarity > 1:
                            rarity = min(rarity, len(occurrences[old_ids[match_old_start]]))
                    match_old_end += 1
                    match_new_end += 1
                    while (
                        match_old_end < old_end
                        and match_new_end < new_end
                        and old_ids[match_old_end] == new_ids[match_new_end]
                    ):
                        if rarity > 1:
                            rarity = min(rarity, len(occurrences[old_ids[match_old_end]]))
                        match_old_end += 1
                        match_new_end += 1
                    new_next = max(new_next, match_new_end)
                    length = match_old_end - match_old_start
                    distance = abs(match_new_start + match_new_end - middle2)
                    if (
                        best is None
                        or rarity < best_count
                        or best[1] - best[0] < length
                        or (best[1] - best[0] == length and rarity == best_count and distance < best_distance)
                    ):
                        best = (match_old_start, match_old_end, match_new_start, match_new_end)
                        best_count = rarity
                        best_distance = distance
                    # いま見つけた並びの中にある同じ行は、同じ並びになるので飛ばす
                    k += 1
                    while k < len(positions) and positions[k] < match_old_end:
                        k += 1
        new_pos = new_next
    if best is None:
        return False if has_common else None
    return best


def _histogram_opcodes(
    old_lines: list[str],
    new_lines: list[str],
    old_offset: int,
    new_offset: int,
) -> list[tuple[str, int, int, int, int]]:
    """histogram diff で行を対応づける（git diff --histogram と同じ考え方）。

    SequenceMatcher は「いちばん長く一致する並び」から決めるため、`}` や `display: flex;` のように何度も出る行が
    続く所を離れた場所どうしで結び、本当に対応する行を変更扱いにすることがあった。
    """
    if not old_lines and not new_lines:
        return []
    ids: dict[str, int] = {}
    old_ids = [ids.setdefault(line, len(ids)) for line in old_lines]
    new_ids = [ids.setdefault(line, len(ids)) for line in new_lines]
    blocks: list[tuple[int, int, int]] = []
    stack = [(0, len(old_lines), 0, len(new_lines))]
    while stack:
        old_start, old_end, new_start, new_end = stack.pop()
        if old_start >= old_end or new_start >= new_end:
            continue
        found = _histogram_lcs(old_ids, new_ids, old_start, old_end, new_start, new_end)
        if found is None:
            continue
        if found is False:
            # よくある行しか共通しない範囲は、従来の方法（よくある行を目印にしない）で比べる
            for tag, i1, i2, j1, j2 in _sequence_opcodes(
                old_lines[old_start:old_end], new_lines[new_start:new_end], old_start, new_start
            ):
                if tag == "equal":
                    blocks.append((i1, j1, i2 - i1))
            continue
        match_old_start, match_old_end, match_new_start, match_new_end = found
        blocks.append((match_old_start, match_new_start, match_old_end - match_old_start))
        stack.append((old_start, match_old_start, new_start, match_new_start))
        stack.append((match_old_end, old_end, match_new_end, new_end))
    blocks.sort()

    opcodes: list[tuple[str, int, int, int, int]] = []
    old_pos = new_pos = 0
    for old_block, new_block, size in [*blocks, (len(old_lines), len(new_lines), 0)]:
        if old_pos < old_block or new_pos < new_block:
            tag = "replace" if old_pos < old_block and new_pos < new_block else "delete" if old_pos < old_block else "insert"
            opcodes.append((tag, old_pos + old_offset, old_block + old_offset, new_pos + new_offset, new_block + new_offset))
        if size:
            if opcodes and opcodes[-1][0] == "equal":
                last = opcodes[-1]
                opcodes[-1] = ("equal", last[1], old_block + size + old_offset, last[3], new_block + size + new_offset)
            else:
                opcodes.append(("equal", old_block + old_offset, old_block + size + old_offset, new_block + new_offset, new_block + size + new_offset))
        old_pos, new_pos = old_block + size, new_block + size
    return opcodes


def _line_indent(text: str) -> int:
    """行頭の字下げの幅（タブは8の倍数まで）。空白だけの行は -1（git の get_indent と同じ）。"""
    width = 0
    for char in text:
        if char == " ":
            width += 1
        elif char == "\t":
            width += 8 - width % 8
        elif not char.isspace():
            return width
        if width >= INDENT_MAX:
            return INDENT_MAX
    return -1


def _split_score(indents: list[int], split: int) -> tuple[int, int]:
    """変更のまとまりの境目（split 行目の直前）の悪さ (字下げ, ペナルティ)。git の measure_split + score_add_split。

    空行の直後で始まり、字下げの浅い行で始まる境目ほど良い（関数・段落の切れ目で区切る）。
    """
    count = len(indents)
    end_of_file = split >= count
    indent = -1 if end_of_file else indents[split]
    pre_blank, pre_indent = 0, -1
    for index in range(split - 1, -1, -1):
        pre_indent = indents[index]
        if pre_indent != -1:
            break
        pre_blank += 1
        if pre_blank == INDENT_MAX_BLANKS:
            pre_indent = 0
            break
    post_blank, post_indent = 0, -1
    for index in range(split + 1, count):
        post_indent = indents[index]
        if post_indent != -1:
            break
        post_blank += 1
        if post_blank == INDENT_MAX_BLANKS:
            post_indent = 0
            break

    penalty = 0
    if pre_indent == -1 and pre_blank == 0:
        penalty += 1  # ファイルの先頭
    if end_of_file:
        penalty += 21
    blank_after = 1 + post_blank if indent == -1 else 0
    total_blank = pre_blank + blank_after
    penalty += -30 * total_blank + 6 * blank_after
    effective = indent if indent != -1 else post_indent
    if effective != -1 and pre_indent != -1:
        if effective > pre_indent:
            penalty += 10 if total_blank else -4
        elif effective < pre_indent:
            if post_indent != -1 and post_indent > effective:
                penalty += 17 if total_blank else 24  # ブロックの始まりらしい
            else:
                penalty += 17 if total_blank else 23  # ブロックの終わりらしい
    return effective, penalty


def _compact_changes(keys: list[str], texts: list[str], changed: list[bool], other_changed: list[bool]) -> None:
    """変更のまとまりを、同じ行が続く範囲で上下にずらし、読みやすい位置へ置く（git の xdl_change_compact）。

    関数を1つ足したとき、直前の関数の `}` や空行から追加が始まるように見えることがある（どちらの位置でも同じ差分）。
    1. 反対側の変更と並べられる位置があれば、そこへ（削除と追加を同じ段にまとめる）
    2. なければ字下げと空行から境目の良さを測り、いちばん良い位置へ（git の indent heuristic。既定で有効なもの）
    changed（この側の変更行の印）をその場で書き換える。other_changed は反対側の印で、読むだけ。
    """
    count, other_count = len(keys), len(other_changed)
    indents: list[int] | None = None

    def group_end(flags: list[bool], start: int) -> int:
        end = start
        while end < len(flags) and flags[end]:
            end += 1
        return end

    def slide_up(group: list[int]) -> bool:
        start, end = group
        if start > 0 and keys[start - 1] == keys[end - 1]:
            start -= 1
            end -= 1
            changed[start] = True
            changed[end] = False
            while start > 0 and changed[start - 1]:
                start -= 1
            group[0], group[1] = start, end
            return True
        return False

    def slide_down(group: list[int]) -> bool:
        start, end = group
        if end < count and keys[start] == keys[end]:
            changed[start] = False
            changed[end] = True
            group[0], group[1] = start + 1, group_end(changed, end + 1)
            return True
        return False

    def other_previous(group: list[int]) -> None:
        end = group[0] - 1
        start = end
        while start > 0 and other_changed[start - 1]:
            start -= 1
        group[0], group[1] = start, end

    def other_next(group: list[int]) -> bool:
        if group[1] >= other_count:
            return False
        start = group[1] + 1
        group[0], group[1] = start, group_end(other_changed, start)
        return True

    group = [0, group_end(changed, 0)]
    other = [0, group_end(other_changed, 0)]
    while True:
        if group[1] > group[0]:
            while True:
                size = group[1] - group[0]
                end_matching_other = -1
                while slide_up(group):
                    other_previous(other)
                earliest_end = group[1]
                if other[1] > other[0]:
                    end_matching_other = group[1]
                while slide_down(group):
                    other_next(other)
                    if other[1] > other[0]:
                        end_matching_other = group[1]
                if size == group[1] - group[0]:
                    break
            if group[1] == earliest_end:
                pass  # ずらせない
            elif end_matching_other != -1:
                while other[1] == other[0]:
                    slide_up(group)
                    other_previous(other)
            else:
                if indents is None:
                    indents = [_line_indent(text) for text in texts]
                best_shift, best_score = -1, (0, 0)
                shift = max(earliest_end, group[1] - size - 1, group[1] - INDENT_MAX_SLIDING)
                for candidate in range(shift, group[1] + 1):
                    bottom = _split_score(indents, candidate)
                    top = _split_score(indents, candidate - size)
                    score = (bottom[0] + top[0], bottom[1] + top[1])
                    indent_cmp = (score[0] > best_score[0]) - (score[0] < best_score[0])
                    if best_shift == -1 or INDENT_WEIGHT * indent_cmp + score[1] - best_score[1] <= 0:
                        best_shift, best_score = candidate, score
                while group[1] > best_shift:
                    slide_up(group)
                    other_previous(other)
        if group[1] >= count:
            break
        start = group[1] + 1
        group[0], group[1] = start, group_end(changed, start)
        other_next(other)


def _opcodes_from_flags(old_changed: list[bool], new_changed: list[bool]) -> list[tuple[str, int, int, int, int]]:
    """変更行の印から opcodes を作り直す（変更のない行は両側で同じ数なので、順に対応づく）。"""
    opcodes: list[tuple[str, int, int, int, int]] = []
    old_count, new_count = len(old_changed), len(new_changed)
    i = j = 0
    while i < old_count or j < new_count:
        if i < old_count and j < new_count and not old_changed[i] and not new_changed[j]:
            i0, j0 = i, j
            while i < old_count and j < new_count and not old_changed[i] and not new_changed[j]:
                i += 1
                j += 1
            opcodes.append(("equal", i0, i, j0, j))
            continue
        i0, j0 = i, j
        while i < old_count and old_changed[i]:
            i += 1
        while j < new_count and new_changed[j]:
            j += 1
        if i == i0 and j == j0:  # 起こらないはず（変更のない行の数が両側で違う）
            raise ValueError("line flags are out of sync")
        opcodes.append(("replace" if i > i0 and j > j0 else "delete" if i > i0 else "insert", i0, i, j0, j))
    return opcodes


def line_opcodes(
    old_lines: list[str],
    new_lines: list[str],
    old_texts: list[str] | None = None,
    new_texts: list[str] | None = None,
) -> list[tuple[str, int, int, int, int]]:
    """行単位のopcodesを返す。先頭・末尾の共通行は histogram diff に渡さない。

    比較は純Pythonなので、実際の編集がファイルの一部だけなら、共通の先頭・末尾を先に除くだけで
    古いPCでも大幅に速くなる。最後に変更のまとまりを読みやすい位置へずらす（_compact_changes）。
    old_texts / new_texts は字下げを測る元の行（lines が書式を除いた比較用の文字列のとき）。
    """
    opcodes = _matched_opcodes(old_lines, new_lines)
    if all(tag == "equal" for tag, *_ in opcodes):
        return opcodes
    old_changed = [False] * len(old_lines)
    new_changed = [False] * len(new_lines)
    for tag, old_start, old_end, new_start, new_end in opcodes:
        if tag != "equal":
            old_changed[old_start:old_end] = [True] * (old_end - old_start)
            new_changed[new_start:new_end] = [True] * (new_end - new_start)
    _compact_changes(old_lines, old_texts if old_texts is not None else old_lines, old_changed, new_changed)
    _compact_changes(new_lines, new_texts if new_texts is not None else new_lines, new_changed, old_changed)
    return _opcodes_from_flags(old_changed, new_changed)


def _matched_opcodes(old_lines: list[str], new_lines: list[str]) -> list[tuple[str, int, int, int, int]]:
    """共通の先頭・末尾を除き、残りを histogram diff で対応づける。"""
    limit = min(len(old_lines), len(new_lines))
    prefix = 0
    while prefix < limit and old_lines[prefix] == new_lines[prefix]:
        prefix += 1
    suffix = 0
    while suffix < limit - prefix and old_lines[-1 - suffix] == new_lines[-1 - suffix]:
        suffix += 1

    old_end = len(old_lines) - suffix
    new_end = len(new_lines) - suffix
    opcodes: list[tuple[str, int, int, int, int]] = []
    if prefix:
        opcodes.append(("equal", 0, prefix, 0, prefix))
    middle_old = old_lines[prefix:old_end]
    middle_new = new_lines[prefix:new_end]
    opcodes.extend(_histogram_opcodes(middle_old, middle_new, prefix, prefix))
    if suffix:
        opcodes.append(("equal", old_end, len(old_lines), new_end, len(new_lines)))
    return opcodes


_LineProfile = tuple[list[str], int, dict[str, int]]


def _line_profile(text: str) -> _LineProfile:
    """似ている度合いを測るための、行のトークン・文字数（空白を除く）・トークンごとの個数。"""
    tokens = SIMILARITY_TOKEN_RE.findall(text)
    counts: dict[str, int] = {}
    for token in tokens:
        counts[token] = counts.get(token, 0) + 1
    return tokens, sum(map(len, tokens)), counts


def _pair_score(old: _LineProfile, new: _LineProfile) -> int:
    """2行を対にするときの点（一致した文字数 + 1）。似ていなければ 0。

    点を「一致率」ではなく「一致した文字数」にするのは、長い行どうしの対応を `}` のような短い行より優先するため。
    一致率の上限（文字数の比・トークンの個数）で先にふるい、測る組を減らす。
    """
    old_tokens, old_length, old_counts = old
    new_tokens, new_length, new_counts = new
    total = old_length + new_length
    if total == 0:
        return 1  # 空行どうし（ほかの対と食い違わなければ同じ段に並べる）
    if 2 * min(old_length, new_length) < PAIR_SIMILARITY_THRESHOLD * total:
        return 0
    # 共通するトークンだけを数える（キーの積集合は C で計算されるので、似ていない行どうしは速く済む）
    bound = sum(min(old_counts[token], new_counts[token]) * len(token) for token in old_counts.keys() & new_counts.keys())
    if 2 * bound < PAIR_SIMILARITY_THRESHOLD * total:
        return 0
    if len(old_tokens) * len(new_tokens) > MAX_INLINE_DIFF_TOKEN_PRODUCT:
        matched = bound  # 長い行は順序を見ない上限で代用する（計算量を抑える）
    else:
        matcher = difflib.SequenceMatcher(None, old_tokens, new_tokens, autojunk=False)
        matched = sum(
            len(token)
            for block in matcher.get_matching_blocks()
            for token in old_tokens[block.a : block.a + block.size]
        )
    if 2 * matched < PAIR_SIMILARITY_THRESHOLD * total:
        return 0
    return matched + 1


def _similar_line_pairs(old_texts: list[str], new_texts: list[str]) -> list[tuple[int, int]]:
    """順序を保ったまま、似ている行の対の点の合計が最大になる対応（重み付きの最長共通部分列）。"""
    old_count, new_count = len(old_texts), len(new_texts)
    if not old_count or not new_count or old_count * new_count > MAX_PAIR_CELLS:
        return []
    old_profiles = [_line_profile(text) for text in old_texts]
    new_profiles = [_line_profile(text) for text in new_texts]
    scores = [[_pair_score(old_profile, new_profile) for new_profile in new_profiles] for old_profile in old_profiles]
    if not any(any(row) for row in scores):
        return []
    table = [[0] * (new_count + 1) for _ in range(old_count + 1)]
    for i in range(1, old_count + 1):
        row, above, score_row = table[i], table[i - 1], scores[i - 1]
        for j in range(1, new_count + 1):
            best = above[j] if above[j] >= row[j - 1] else row[j - 1]
            score = score_row[j - 1]
            if score and above[j - 1] + score > best:
                best = above[j - 1] + score
            row[j] = best
    # 後ろからたどり、点が同じなら対にしない方を選ぶ（同じくらい似ている行が複数あれば前の行と対にする。
    # 位置の順に並べる残りの行と同じく上から詰まる）。
    pairs: list[tuple[int, int]] = []
    i, j = old_count, new_count
    while i and j:
        if table[i][j] == table[i][j - 1]:
            j -= 1
        elif table[i][j] == table[i - 1][j]:
            i -= 1
        else:
            pairs.append((i - 1, j - 1))
            i -= 1
            j -= 1
    pairs.reverse()
    return pairs


def _changed_block_pairs(old_texts: list[str], new_texts: list[str]) -> list[tuple[int | None, int | None]]:
    """置換ブロックの旧・新の行を、表示する段の順に並べる（片側にしかない段は None）。

    1. 空白だけが違う行（字下げを変えたコードなど）を順序を保って対にする
    2. その間で、似ている行（直した行）を対にする
    3. どちらにも当たらない行は、対の間ごとに位置の順に並べる（大きな書き換えを短く見せる。以前と同じ並べ方）
    """
    old_normalized = [WHITESPACE_RE.sub("", text) for text in old_texts]
    new_normalized = [WHITESPACE_RE.sub("", text) for text in new_texts]
    anchors: list[tuple[int, int]] = []
    if set(old_normalized) & set(new_normalized) - {""}:
        matcher = difflib.SequenceMatcher(
            lambda line: not line or _is_trivial_line(line),
            old_normalized,
            new_normalized,
            autojunk=max(len(old_texts), len(new_texts)) > 2_000,
        )
        anchors = [
            (block.a + offset, block.b + offset)
            for block in matcher.get_matching_blocks()
            for offset in range(block.size)
        ]

    pairs: list[tuple[int, int]] = []
    old_start = new_start = 0
    for old_anchor, new_anchor in [*anchors, (len(old_texts), len(new_texts))]:
        pairs.extend(
            (old_start + i, new_start + j)
            for i, j in _similar_line_pairs(old_texts[old_start:old_anchor], new_texts[new_start:new_anchor])
        )
        if old_anchor < len(old_texts):
            pairs.append((old_anchor, new_anchor))
        old_start, new_start = old_anchor + 1, new_anchor + 1

    rows: list[tuple[int | None, int | None]] = []
    old_start = new_start = 0
    for old_pair, new_pair in [*pairs, (len(old_texts), len(new_texts))]:
        old_gap = range(old_start, old_pair)
        new_gap = range(new_start, new_pair)
        for offset in range(max(len(old_gap), len(new_gap))):
            rows.append((
                old_gap[offset] if offset < len(old_gap) else None,
                new_gap[offset] if offset < len(new_gap) else None,
            ))
        if old_pair < len(old_texts):
            rows.append((old_pair, new_pair))
        old_start, new_start = old_pair + 1, new_pair + 1
    return rows


def _aligned_lines(
    old_keys: list[str],
    new_keys: list[str],
    old_texts: list[str],
    new_texts: list[str],
) -> list[tuple[str, int | None, int | None]]:
    """行の対応（種類, 旧側の位置, 新側の位置）。行がない側は None。

    keys は行の対応づけに使う文字列（書式を無視するときは書式を除いたもの）、texts は似ている度合いを測る元の行。
    比較用の文字列が同じ対は "equal"（置換ブロックの中で見つかった空行・`}` など junk 扱いの行を含む）。
    """
    aligned: list[tuple[str, int | None, int | None]] = []
    for tag, old_start, old_end, new_start, new_end in line_opcodes(old_keys, new_keys, old_texts, new_texts):
        if tag == "equal":
            aligned.extend(("equal", old_start + offset, new_start + offset) for offset in range(old_end - old_start))
        elif tag == "delete":
            aligned.extend(("delete", index, None) for index in range(old_start, old_end))
        elif tag == "insert":
            aligned.extend(("insert", None, index) for index in range(new_start, new_end))
        else:
            for old_offset, new_offset in _changed_block_pairs(old_texts[old_start:old_end], new_texts[new_start:new_end]):
                old_pos = None if old_offset is None else old_start + old_offset
                new_pos = None if new_offset is None else new_start + new_offset
                if old_pos is None:
                    aligned.append(("insert", None, new_pos))
                elif new_pos is None:
                    aligned.append(("delete", old_pos, None))
                else:
                    aligned.append(("equal" if old_keys[old_pos] == new_keys[new_pos] else "replace", old_pos, new_pos))
    return aligned


def is_document_text(path: str | None, text: str = "") -> bool:
    """文書（Markdown・テキスト）として比べるか。拡張子で決め、分からなければ中身で決める。

    文書とコードでは読みやすい差分が違う（Neil Fraser「Diff Strategies」: コードは行、文章は語が単位）。
    行の対応づけ（histogram diff と字下げによる位置合わせ）は共通で、行の中の強調だけを変える（inline_diff_pair）。
    """
    if not path:
        return False
    suffix = ""
    name = str(path).replace("\\", "/").rsplit("/", 1)[-1].lower()
    if "." in name.strip("."):
        suffix = "." + name.rsplit(".", 1)[-1]
    if suffix in DOCUMENT_SUFFIXES:
        return True
    if suffix in CODE_SUFFIXES or name in {"makefile", "dockerfile"}:
        return False
    return _looks_like_prose(text)


def _looks_like_prose(text: str) -> bool:
    """中身が文章らしいか（拡張子で決められないファイル用）。

    空行以外の先頭200行のうち、6割以上が「日本語を含み記号が少ない行」か「6語以上で記号が少ない行」なら文章とみなす。
    """
    lines = [line.strip() for line in text.splitlines() if line.strip()][:200]
    if len(lines) < 3:
        return False
    prose = 0
    for line in lines:
        symbols = len(PROSE_CODE_CHARS_RE.findall(line))
        if symbols > max(1, len(line) // 25):
            continue
        if PROSE_CJK_RE.search(line) or len(line.split()) >= 6:
            prose += 1
    return prose * 10 >= len(lines) * 6


def is_markdown_path(path: str) -> bool:
    return str(path).lower().endswith(MARKDOWN_SUFFIXES)


def _markdown_line_key(line: str) -> str | None:
    """書式の違いを除いた比較用の文字列。空白だけの行は None（空行の追加・削除は無視する）。

    行末の空白は Markdown で改行の意味（2つ以上）があるので、本文と区別できる形で残す。
    """
    body = line.rstrip()
    if not body:
        return None
    trail = line[len(body):]
    trail_key = f"\x01{trail}" if trail else ""
    if MARKDOWN_HR_RE.match(body):
        return "---" + trail_key
    match = MARKDOWN_PREFIX_RE.match(body)
    if match:
        quotes, heading, bullet, _number = match.groups()
        marker = f"\x02H{len(heading)}" if heading else "\x02L" if bullet else "\x02O"
        body = ">" * quotes.count(">") + marker + body[match.end():]
    for _ in range(2):  # 入れ子（__太字 _斜体_ 太字__）も揃える
        body = MARKDOWN_UNDERSCORE_EMPHASIS_RE.sub(lambda m: "*" * len(m.group(1)) + m.group(2) + "*" * len(m.group(1)), body)
    return MARKDOWN_SPACE_RE.sub("", body) + trail_key


def markdown_format_keys(lines: list[str]) -> list[str | None]:
    """各行の比較用の文字列。フロントマターとコードブロックの中は書式に意味があるので元の行のまま比べる。"""
    keys: list[str | None] = []
    fence: str | None = None
    in_front_matter = bool(lines) and lines[0].strip() == "---"
    for index, line in enumerate(lines):
        if in_front_matter:
            keys.append(line)
            if index > 0 and line.strip() in {"---", "..."}:
                in_front_matter = False
            continue
        if fence is not None:
            keys.append(line)
            stripped = line.strip()
            if stripped.startswith(fence) and set(stripped) == {fence[0]}:
                fence = None
            continue
        opening = MARKDOWN_FENCE_RE.match(line)
        if opening:
            fence = opening.group(1)
        keys.append(_markdown_line_key(line))
    return keys


# 行の並び: (種類, 旧側の位置, 旧側に行があるか, 新側の位置, 新側に行があるか)。
# 片側に行がないときの位置は、その側での挿入位置（行インデックスの計算に使う）。
_RowSpec = tuple[str, int, bool, int, bool]


def _exact_row_specs(old_lines: list[str], new_lines: list[str]) -> list[_RowSpec]:
    specs: list[_RowSpec] = []
    old_next = 0
    new_next = 0
    for row_tag, old_pos, new_pos in _aligned_lines(old_lines, new_lines, old_lines, new_lines):
        # 行がない側の位置は、その側でここまでに出した行の直後（＝1行復元で戻す位置）。
        # 続けて削除された行はすべて同じ挿入位置に属する。旧側のオフセットで進めると、
        # 複数行を戻したときに無関係な後続行の後ろへ復元されてしまう。
        specs.append((
            row_tag,
            old_next if old_pos is None else old_pos,
            old_pos is not None,
            new_next if new_pos is None else new_pos,
            new_pos is not None,
        ))
        if old_pos is not None:
            old_next = old_pos + 1
        if new_pos is not None:
            new_next = new_pos + 1
    return specs


def _format_row_specs(
    old_lines: list[str],
    new_lines: list[str],
    old_keys: list[str | None],
    new_keys: list[str | None],
) -> list[_RowSpec]:
    """書式の違いを除いて行を対応づける。空行は対応づけに使わず、前後の行の間へ戻す。

    比較用の文字列が同じで元の行が違う行、片側だけの空行は "format"（書式だけの違い）にする。
    """
    old_match = [index for index, key in enumerate(old_keys) if key is not None]
    new_match = [index for index, key in enumerate(new_keys) if key is not None]
    aligned = [
        (row_tag, None if old_pos is None else old_match[old_pos], None if new_pos is None else new_match[new_pos])
        for row_tag, old_pos, new_pos in _aligned_lines(
            [old_keys[index] for index in old_match],
            [new_keys[index] for index in new_match],
            [old_lines[index] for index in old_match],
            [new_lines[index] for index in new_match],
        )
    ]

    specs: list[_RowSpec] = []
    old_next = 0
    new_next = 0

    def add_blank_lines(old_until: int, new_until: int) -> None:
        nonlocal old_next, new_next
        old_blank = list(range(old_next, old_until))
        new_blank = list(range(new_next, new_until))
        for offset in range(max(len(old_blank), len(new_blank))):
            has_old = offset < len(old_blank)
            has_new = offset < len(new_blank)
            old_pos = old_blank[offset] if has_old else old_until
            new_pos = new_blank[offset] if has_new else new_until
            same = has_old and has_new and old_lines[old_pos] == new_lines[new_pos]
            specs.append(("equal" if same else "format", old_pos, has_old, new_pos, has_new))
        old_next = max(old_next, old_until)
        new_next = max(new_next, new_until)

    for row_tag, old_pos, new_pos in aligned:
        add_blank_lines(old_next if old_pos is None else old_pos, new_next if new_pos is None else new_pos)
        if row_tag == "equal" and old_lines[old_pos] != new_lines[new_pos]:
            row_tag = "format"
        specs.append((row_tag, old_next if old_pos is None else old_pos, old_pos is not None, new_next if new_pos is None else new_pos, new_pos is not None))
        if old_pos is not None:
            old_next = old_pos + 1
        if new_pos is not None:
            new_next = new_pos + 1
    add_blank_lines(len(old_lines), len(new_lines))
    return specs


def build_text_diff_rows(
    old_text: str,
    new_text: str,
    *,
    old_hidden: set[int] | None = None,
    new_hidden: set[int] | None = None,
    ignore_format: bool = False,
    document: bool = False,
) -> list[dict]:
    """左右対応のテキスト差分行を作る。

    document=True（文書）では行の中の強調を文書向けにする（inline_diff_pair）。行の対応づけはコードと同じ。

    old_hidden / new_hidden に指定した行（Excalidrawの埋め込みデータ等）は比較・表示から除外するが、
    各行の old_index / new_index は元ファイルの行番号のまま返す。これにより、表示を間引いても
    行編集・1行復元は実ファイルの正しい行を操作できる。

    行番号の表示仕様: 共通行・置換行は左右同じ通し番号、追加行は新側に "A"、削除行は旧側に "D" を
    表示し、追加・削除行は通し番号を消費しない（後続の共通行番号が左右でずれない）。

    ignore_format=True（Markdown用）のときは書式だけの違いを kind "format" の行にする（モジュール先頭の説明）。
    書式の行の番号は、両側にあれば共通行と同じ通し番号、片側だけ（空行の追加・削除）なら "A" / "D"。
    """
    old_lines = old_text.splitlines()
    new_lines = new_text.splitlines()
    if len(old_lines) > MAX_TEXT_DIFF_LINES or len(new_lines) > MAX_TEXT_DIFF_LINES:
        raise HTTPException(status_code=413, detail=f"テキスト差分は片側 {MAX_TEXT_DIFF_LINES:,} 行までです")

    old_hidden = old_hidden or set()
    new_hidden = new_hidden or set()
    # 表示対象の行と、その元ファイルでの行インデックス
    old_visible = [index for index in range(len(old_lines)) if index not in old_hidden]
    new_visible = [index for index in range(len(new_lines)) if index not in new_hidden]
    old_clean = [old_lines[index] for index in old_visible]
    new_clean = [new_lines[index] for index in new_visible]

    def original_index(visible: list[int], position: int, total: int) -> int:
        # 片側に行がない（挿入・削除）場合は、その位置の直後の元インデックス＝挿入位置を返す。
        return visible[position] if position < len(visible) else total

    if ignore_format:
        # コードブロックの開始・終了を正しく追うため、隠す行も含めた元の行で比較用の文字列を作る
        old_keys = markdown_format_keys(old_lines)
        new_keys = markdown_format_keys(new_lines)
        specs = _format_row_specs(
            old_clean,
            new_clean,
            [old_keys[index] for index in old_visible],
            [new_keys[index] for index in new_visible],
        )
    else:
        specs = _exact_row_specs(old_clean, new_clean)

    rows: list[dict] = []
    common_line_num = 1
    for row_tag, old_pos, has_old, new_pos, has_new in specs:
        old_line = old_clean[old_pos] if has_old else None
        new_line = new_clean[new_pos] if has_new else None
        if not has_old:
            old_number, new_number = None, "A"
        elif not has_new:
            old_number, new_number = "D", None
        else:
            old_number = new_number = common_line_num
            common_line_num += 1

        # 左右のハイライトは同じ比較結果から作れるため、行ごとに1回だけ計算する。
        # 書式の行は、何が変わったかを薄く示すため、書式も含めた違いを強調する。
        if row_tag == "replace":
            old_segments, new_segments = inline_diff_pair(old_line or "", new_line or "", ignore_format=ignore_format, document=document)
        elif row_tag == "format" and has_old and has_new:
            old_segments, new_segments = inline_diff_pair(old_line or "", new_line or "", document=document)
        else:
            old_segments, new_segments = None, None
        rows.append(
            {
                "kind": row_tag,
                "old_number": old_number,
                "new_number": new_number,
                "old_index": original_index(old_visible, old_pos, len(old_lines)),
                "new_index": original_index(new_visible, new_pos, len(new_lines)),
                "old": old_line,
                "new": new_line,
                "old_segments": old_segments,
                "new_segments": new_segments,
            }
        )

    old_terminal_newline = old_text.endswith(("\n", "\r"))
    new_terminal_newline = new_text.endswith(("\n", "\r"))
    if old_terminal_newline != new_terminal_newline:
        old_marker = "ファイル末尾: 改行あり" if old_terminal_newline else "ファイル末尾: 改行なし"
        new_marker = "ファイル末尾: 改行あり" if new_terminal_newline else "ファイル末尾: 改行なし"
        rows.append(
            {
                # 末尾の改行の有無はリンターがよく変える書式なので、書式を無視するときは書式の行にする
                "kind": "format" if ignore_format else "replace",
                "old_number": None,
                "new_number": None,
                "old": old_marker,
                "new": new_marker,
                "old_segments": [{"text": old_marker, "changed": True}],
                "new_segments": [{"text": new_marker, "changed": True}],
            }
        )
    return rows


def build_markdown_text_diff_rows(
    old_text: str,
    new_text: str,
    *,
    ignore_format: bool = False,
    path: str | None = None,
) -> list[dict]:
    """埋め込みExcalidrawのデータ行を比較・表示から除外してテキスト差分行を作る。

    巨大な描画JSONを行の比較に渡さないことで高速化する。行インデックスは元ファイルのまま。
    ignore_format は Markdown の書式だけの違いを無視する（呼び出し側が Markdown のときだけ True にする）。
    path を渡すと、文書かコードかを自動で判別して行の中の強調を選ぶ（is_document_text）。
    """
    return build_text_diff_rows(
        old_text,
        new_text,
        old_hidden=embedded_excalidraw_line_indexes(old_text),
        new_hidden=embedded_excalidraw_line_indexes(new_text),
        ignore_format=ignore_format,
        document=is_document_text(path, new_text or old_text),
    )


def embedded_excalidraw_line_indexes(text: str) -> set[int]:
    lines = text.splitlines()
    if not lines:
        return set()
    if not EXCALIDRAW_PLUGIN_MARKER_RE.search(text):
        return set()

    for index, line in enumerate(lines):
        if EXCALIDRAW_DATA_HEADING_RE.match(line):
            # Keep the heading visible; only the embedded drawing source
            # below it is omitted from the text diff.
            return set(range(index + 1, len(lines)))

    # Support notes that use the plugin marker and a drawing fence without the
    # standard ``# Excalidraw Data`` heading. Do not hide arbitrary JSON blocks
    # in ordinary Markdown: only treat a fence as drawing data when the note
    # contains the plugin's parsed marker.
    hidden: set[int] = set()
    index = 0
    while index < len(lines):
        if not EXCALIDRAW_FENCE_RE.match(lines[index]):
            index += 1
            continue
        end = index + 1
        while end < len(lines) and not lines[end].strip().startswith("```"):
            end += 1
        if end < len(lines):
            hidden.update(range(index, end + 1))
            index = end + 1
        else:
            hidden.update(range(index, len(lines)))
            break
    return hidden


def _tokenize_line(text: str) -> list[str]:
    return TOKEN_SPLIT_RE.findall(text)


def inline_diff_pair(
    old_line: str,
    new_line: str,
    *,
    ignore_format: bool = False,
    document: bool = False,
) -> tuple[list[dict], list[dict]]:
    """旧・新の行内差分セグメントを1回の比較でまとめて返す。

    長大な行（MAX_INLINE_DIFF_CHARS 超）は行全体を変更とし、トークン数の多い行は先頭・末尾の
    共通部分だけを除いて強調する（どちらも計算時間が行の長さに比例する範囲に収める）。
    ignore_format=True では、行の比較と同じ規則で空白や記号だけの違いを強調しない。
    document=True（文書: Markdown・テキスト）では、コードと違い次の2つを足す（text_diff_style の説明）。
    - 偶然の一致を変更に含める（diff-match-patch の semantic cleanup を日本語向けに絞ったもの）: 書き換えた文で、
      たまたま同じだった「の」「を」「、」などの短い一致が強調を細切れにしないようにする（_cleanup_semantic）
    - 漢字・かなの語の中で文字を足した・削っただけのとき（仕様書 → 仕様、上下左右 → 上下）は、その文字だけを強調する
    """
    if len(old_line) + len(new_line) > MAX_INLINE_DIFF_CHARS:
        return (
            [{"text": old_line, "changed": True}] if old_line else [],
            [{"text": new_line, "changed": True}] if new_line else [],
        )
    if ignore_format:
        old_tokens, old_keys = _markdown_tokens(old_line)
        new_tokens, new_keys = _markdown_tokens(new_line)
    else:
        old_tokens = _tokenize_line(old_line)
        new_tokens = _tokenize_line(new_line)
        old_keys, new_keys = old_tokens, new_tokens

    # 比較用の文字列が None のトークン（無視する空白）は比較せず、変更なしとして表示する
    old_compared = [index for index, key in enumerate(old_keys) if key is not None]
    new_compared = [index for index, key in enumerate(new_keys) if key is not None]
    opcodes = _token_opcodes([old_keys[index] for index in old_compared], [new_keys[index] for index in new_compared])
    if opcodes is None:
        return _prefix_suffix_segments(old_tokens, new_tokens)
    if document:
        opcodes = _cleanup_semantic(
            opcodes,
            [old_tokens[index] for index in old_compared],
            [new_tokens[index] for index in new_compared],
        )

    old_pieces: list[list[tuple[str, bool]]] = [[(token, False)] for token in old_tokens]
    new_pieces: list[list[tuple[str, bool]]] = [[(token, False)] for token in new_tokens]
    for tag, old_start, old_end, new_start, new_end in opcodes:
        if tag == "equal":
            continue
        old_indexes = old_compared[old_start:old_end]
        new_indexes = new_compared[new_start:new_end]
        if document and tag == "replace" and _refine_word_change(old_tokens, old_indexes, old_pieces, new_tokens, new_indexes, new_pieces):
            continue
        for index in old_indexes:
            old_pieces[index] = [(old_tokens[index], True)]
        for index in new_indexes:
            new_pieces[index] = [(new_tokens[index], True)]
    return _merge_pieces(old_pieces), _merge_pieces(new_pieces)


def _token_opcodes(old_keys: list[str], new_keys: list[str]) -> list[tuple[str, int, int, int, int]] | None:
    """トークン列の opcodes。共通の先頭・末尾を除いてから比べ、残りが大きすぎるときは None。

    長い段落の中の1か所だけを直したときも、残りの短い範囲だけを比べるので、行全体を粗く強調しなくて済む。
    """
    limit = min(len(old_keys), len(new_keys))
    prefix = 0
    while prefix < limit and old_keys[prefix] == new_keys[prefix]:
        prefix += 1
    suffix = 0
    while suffix < limit - prefix and old_keys[-1 - suffix] == new_keys[-1 - suffix]:
        suffix += 1
    old_end, new_end = len(old_keys) - suffix, len(new_keys) - suffix
    if (old_end - prefix) * (new_end - prefix) > MAX_INLINE_DIFF_TOKEN_PRODUCT:
        return None
    opcodes: list[tuple[str, int, int, int, int]] = []
    if prefix:
        opcodes.append(("equal", 0, prefix, 0, prefix))
    if old_end > prefix or new_end > prefix:
        matcher = difflib.SequenceMatcher(None, old_keys[prefix:old_end], new_keys[prefix:new_end], autojunk=False)
        opcodes.extend(
            (tag, i1 + prefix, i2 + prefix, j1 + prefix, j2 + prefix) for tag, i1, i2, j1, j2 in matcher.get_opcodes()
        )
    if suffix:
        opcodes.append(("equal", old_end, len(old_keys), new_end, len(new_keys)))
    return opcodes


def _cleanup_semantic(
    opcodes: list[tuple[str, int, int, int, int]],
    old_tokens: list[str],
    new_tokens: list[str],
) -> list[tuple[str, int, int, int, int]]:
    """変更に挟まれた偶然の一致を変更に含める（diff-match-patch の diff_cleanupSemantic を日本語向けに絞ったもの）。

    元の規則は「一致の文字数が前後の変更以下なら含める」だが、そのままでは「陰影」「1回で全機能の環境構築が可能」の
    ように本当に残った語句まで、長い書き換えに挟まれると変更に含めてしまった（このリポジトリの仕様書の履歴で確認）。
    そこで、助詞・句読点・空白のような内容のない一致（2文字以上続く漢字・カタカナ・英数字を含まない）で、
    前後の変更のどちらと比べても半分より短いものだけを含める。含めたら前後の変更とまとめ、もう一度調べる。
    行の先頭・末尾の一致はそのまま。
    """
    def length(tokens: list[str], start: int, end: int) -> int:
        return sum(len(token) for token in tokens[start:end])

    ops = [list(opcode) for opcode in opcodes]
    while True:
        merged: list[list] = []
        for op in ops:
            if merged and merged[-1][0] != "equal" and op[0] != "equal":
                last = merged[-1]
                last[2], last[4] = op[2], op[4]
                last[0] = "replace" if last[2] > last[1] and last[4] > last[3] else "delete" if last[2] > last[1] else "insert"
            else:
                merged.append(list(op))
        ops = merged
        for index in range(1, len(ops) - 1):
            before, equal, after = ops[index - 1], ops[index], ops[index + 1]
            if equal[0] != "equal" or before[0] == "equal" or after[0] == "equal":
                continue
            text = "".join(old_tokens[equal[1] : equal[2]])
            if CONTENT_TEXT_RE.search(text):
                continue
            size = len(text)
            if size * 2 < max(length(old_tokens, before[1], before[2]), length(new_tokens, before[3], before[4])) and size * 2 < max(
                length(old_tokens, after[1], after[2]), length(new_tokens, after[3], after[4])
            ):
                equal[0] = "replace"
                break
        else:
            return [tuple(op) for op in ops]


def _refine_word_change(
    old_tokens: list[str],
    old_indexes: list[int],
    old_pieces: list[list[tuple[str, bool]]],
    new_tokens: list[str],
    new_indexes: list[int],
    new_pieces: list[list[tuple[str, bool]]],
) -> bool:
    """漢字・かなだけの置き換えで、文字を足した・削っただけか共通の文字が多いなら、違う文字だけを変更にする（文書だけ）。

    漢字・かな・カタカナの塊を1語として比べているので、「仕様書 → 仕様」でも語全体が強調されていた。
    「今日 → 明日」のような語の取り替え（共通が半分未満）は、これまでどおり語全体を強調する。
    """
    if not old_indexes or not new_indexes:
        return False
    if old_indexes[-1] - old_indexes[0] + 1 != len(old_indexes) or new_indexes[-1] - new_indexes[0] + 1 != len(new_indexes):
        return False  # 間に比べない空白がある
    old_text = "".join(old_tokens[index] for index in old_indexes)
    new_text = "".join(new_tokens[index] for index in new_indexes)
    if not (CJK_WORD_RE.fullmatch(old_text) and CJK_WORD_RE.fullmatch(new_text)):
        return False
    limit = min(len(old_text), len(new_text))
    prefix = 0
    while prefix < limit and old_text[prefix] == new_text[prefix]:
        prefix += 1
    suffix = 0
    while suffix < limit - prefix and old_text[-1 - suffix] == new_text[-1 - suffix]:
        suffix += 1
    common = prefix + suffix
    # 片方がもう片方の先頭・末尾にそのまま含まれる（文字を足した・削っただけ: 枠 → 強調枠）か、
    # 共通の文字が2文字以上かつ長い方の半分以上（仕様書 → 仕様書類）なら、違う文字だけを強調する
    only_added_or_removed = common == min(len(old_text), len(new_text))
    if common == 0 or (not only_added_or_removed and (common < 2 or common * 2 < max(len(old_text), len(new_text)))):
        return False
    for text, indexes, pieces in ((old_text, old_indexes, old_pieces), (new_text, new_indexes, new_pieces)):
        parts = [(text[:prefix], False), (text[prefix : len(text) - suffix], True), (text[len(text) - suffix :], False)]
        pieces[indexes[0]] = [part for part in parts if part[0]]
        for index in indexes[1:]:
            pieces[index] = []
    return True


def _merge_pieces(pieces: list[list[tuple[str, bool]]]) -> list[dict]:
    segments: list[dict] = []
    for token_pieces in pieces:
        for text, is_changed in token_pieces:
            if not text:
                continue
            if segments and segments[-1]["changed"] == is_changed:
                segments[-1]["text"] += text
            else:
                segments.append({"text": text, "changed": is_changed})
    return segments


def _markdown_tokens(line: str) -> tuple[list[str], list[str | None]]:
    """書式を無視した行内比較用のトークンと比較用の文字列（None は比較しない空白）。"""
    body = line.rstrip()
    trail = line[len(body):]
    tokens: list[str] = []
    keys: list[str | None] = []
    prefix = MARKDOWN_PREFIX_RE.match(body)
    marker_start, marker_end, marker_key = -1, -1, ""
    if prefix and (prefix.group(3) or prefix.group(4)):
        group = 3 if prefix.group(3) else 4
        marker_start, marker_end = prefix.start(group), prefix.end()
        marker_key = "\x02L" if group == 3 else "\x02O"
    for match in MARKDOWN_TOKEN_SPLIT_RE.finditer(body):
        token = match.group()
        tokens.append(token)
        if MARKDOWN_SPACE_RE.fullmatch(token):
            keys.append(None)
        elif marker_start <= match.start() < marker_end:
            # 番号付きリストの「12」「.」のように複数のトークンでも、記号1つとして比べる
            keys.append(marker_key if match.start() == marker_start else None)
        elif token == "_":
            keys.append("*")
        else:
            keys.append(token)
    if trail:
        tokens.append(trail)
        keys.append(f"\x01{trail}")
    return tokens, keys


def _prefix_suffix_segments(old_tokens: list[str], new_tokens: list[str]) -> tuple[list[dict], list[dict]]:
    """共通の先頭・末尾トークンを除いた中間部分を変更として返す（長い行向けの線形時間の近似）。"""
    limit = min(len(old_tokens), len(new_tokens))
    prefix = 0
    while prefix < limit and old_tokens[prefix] == new_tokens[prefix]:
        prefix += 1
    suffix = 0
    while suffix < limit - prefix and old_tokens[-1 - suffix] == new_tokens[-1 - suffix]:
        suffix += 1

    def segments(tokens: list[str]) -> list[dict]:
        parts = [
            ("".join(tokens[:prefix]), False),
            ("".join(tokens[prefix : len(tokens) - suffix]), True),
            ("".join(tokens[len(tokens) - suffix :]), False),
        ]
        return [{"text": text, "changed": changed} for text, changed in parts if text]

    return segments(old_tokens), segments(new_tokens)
