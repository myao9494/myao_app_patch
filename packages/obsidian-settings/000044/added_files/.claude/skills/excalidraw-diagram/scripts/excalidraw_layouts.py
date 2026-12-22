"""コンテナ図・時系列・比較・シーケンス・4象限の、仕様の読み取りと配置 (excalidraw_core から呼ばれる)。

LLM は仕様 (箱・行・出来事・表の中身) だけを書き、座標と大きさはここが計算する。標準ライブラリだけ。ファイルは読み書きしない。

- container (コンテナ図): 入れ子の箱。何段でもよい。levels に各段の名前 (部、課、プロジェクトなど) を書かせ、いちばん内側の段の箱が
  1 つも無ければ止める (箱にするはずのものを、行に書いてしまった間違いを、描く前に見つけるため)
- timeline (時系列): 出来事を時間の順に。LR は軸の上下に交互、TB は軸の右に並べる
- compare (比較): 列が案、行が観点の表
- sequence (シーケンス): 登場する人・部署・システムの間のやり取りを、上から順に
- matrix (4象限): 2 つの軸の高低で項目を分ける

種類の選び方は github/awesome-copilot の excalidraw-diagram-generator (MIT) を参考にした (考え方だけ。コードは取り入れていない。NOTICE.md)。
"""
from __future__ import annotations

import heapq
import math
from typing import Any

import excalidraw_core as core
from excalidraw_core import MARGIN, Builder, Edge, Node, Spec, SpecError

LEVEL_COLORS = ["gray", "blue", "yellow", "green", "purple", "pink", "cyan", "orange"]
MAX_EVENTS = 20
MAX_ACTORS = 8
MAX_MESSAGES = 30
LR_EVENTS = 6  # 時系列は、これより多ければ縦に並べる (横に伸びすぎて、ノートで字が小さくなる)
FS = 18
FS_ROW = 16
PAD = 22  # 箱の内側の余白
GAP = 24  # 並んだ箱の間
MAX_ASPECT = 1.7  # 並べ方は、横 / 縦 がこれに近いものを選ぶ


def _list(value: Any, what: str, limit: int | None = None) -> list:
    if not isinstance(value, list) or not value:
        raise SpecError(f"{what} (配列) がありません")
    if limit and len(value) > limit:
        raise SpecError(f"{what} が多すぎます ({len(value)} 個。上限 {limit})。図を分けてください")
    return value


def _dict(value: Any, what: str) -> dict:
    if not isinstance(value, dict):
        raise SpecError(f"{what} は、オブジェクトにしてください")
    return value


def _add(spec: Spec, label: str, color: str, key: str = "", parent: int | None = None, level: int = 0, detail: str = "", shape: str = "round") -> Node:
    node = Node(idx=len(spec.nodes), key=key or f"n{len(spec.nodes) + 1}", label=label, detail=detail, shape=shape, color=color, parent=parent, level=level)
    spec.nodes.append(node)
    if len(spec.nodes) > core.MAX_NODES:
        raise SpecError(f"箱が多すぎます (上限 {core.MAX_NODES})。図を分けてください")
    return node


def _group(elements: list[dict[str, Any]], groups: list[str]) -> None:
    for el in elements:
        el["groupIds"] = list(groups)


def _top(spec: Spec) -> float:
    return MARGIN + core.title_height(spec)


# ---------------------------------------------------------------------------
# コンテナ図
# ---------------------------------------------------------------------------

def parse_container(raw: dict, spec: Spec) -> None:
    levels = raw.get("levels")
    if not isinstance(levels, list) or not levels:
        raise SpecError('levels がありません。外側から順に、箱にする段の名前を書いてください (例: ["部", "課", "プロジェクト"])')
    spec.levels = [core._str(v, f"levels[{i}]", limit=30) for i, v in enumerate(levels)]
    keys: set[str] = set()

    def walk(item: Any, parent: int | None, level: int, what: str) -> None:
        item = _dict(item, what)
        label = core._str(item.get("label"), f"{what}.label")
        if level >= len(spec.levels):
            raise SpecError(f"「{label}」は {level + 1} 段目の箱ですが、levels は {len(spec.levels)} 段 ({' > '.join(spec.levels)}) です。"
                            "levels に段を足すか、箱ではなく行 (rows) にしてください")
        node = _add(spec, label, core._color(item.get("color"), LEVEL_COLORS[level % len(LEVEL_COLORS)], what),
                    core._str(item.get("id"), f"{what}.id", False, 60), parent, level)
        if item.get("id"):
            if node.key in keys:
                raise SpecError(f"箱の id が重複しています: {node.key}")
            keys.add(node.key)
        rows = item.get("rows") or []
        if not isinstance(rows, list):
            raise SpecError(f"{what}.rows は、文字の配列にしてください")
        node.rows = [core._str(r, f"{what}.rows[{i}]") for i, r in enumerate(rows)]
        children = item.get("children") or []
        if not isinstance(children, list):
            raise SpecError(f"{what}.children は、箱の配列にしてください")
        for i, child in enumerate(children):
            walk(child, node.idx, level + 1, f"{what}.children[{i}]")

    for i, item in enumerate(_list(raw.get("boxes"), "boxes")):
        walk(item, None, 0, f"boxes[{i}]")
    last = len(spec.levels) - 1
    depth = max(n.level for n in spec.nodes)
    if depth < last:
        missing = spec.levels[depth + 1]
        raise SpecError(f"「{missing}」の箱が 1 つもありません。{missing}を行 (rows) に書いていませんか? "
                        f"{missing}は、「{spec.levels[depth]}」の箱の children に、箱として書いてください (箱にしないなら、levels から外す)")
    parents = {n.parent for n in spec.nodes}
    for node in spec.nodes:
        if node.level < last and node.rows and node.idx not in parents:
            spec.memos.append(f"「{node.label}」({spec.levels[node.level]}) には行だけがあり、中に箱がありません。"
                              f"行に「{spec.levels[node.level + 1]}」を書いていたら、children の箱に直してください")
    for i, item in enumerate(raw.get("edges") or []):
        item = _dict(item, f"edges[{i}]")
        src, dst = (_find_box(spec, item.get(end), f"edges[{i}].{end}") for end in ("from", "to"))
        if src.idx in _ancestors(spec, dst) or dst.idx in _ancestors(spec, src):
            raise SpecError(f"edges[{i}]: 「{src.label}」と「{dst.label}」は、片方がもう片方の中にあるので、矢印でつなげません")
        arrow = item.get("arrow", "end")
        if arrow not in ("end", "both", "none"):
            raise SpecError(f"edges[{i}].arrow は end / both / none のどれかにしてください")
        spec.edges.append(Edge(src.idx, dst.idx, core._str(item.get("label"), f"edges[{i}].label", False, 40), bool(item.get("dashed", False)), arrow))


def _ancestors(spec: Spec, node: Node) -> list[int]:
    """自分と、外側の箱の番号 (内側から)。"""
    result = [node.idx]
    while node.parent is not None:
        node = spec.nodes[node.parent]
        result.append(node.idx)
    return result


def _find_box(spec: Spec, ref: Any, what: str) -> Node:
    by_id = [n for n in spec.nodes if n.key == ref]
    if by_id:
        return by_id[0]
    found = [n for n in spec.nodes if n.label == ref]
    if not found:
        raise SpecError(f"{what} の箱がありません: {ref!r} (箱の label か id を書く)")
    if len(found) > 1:
        raise SpecError(f"{what}: 同じ名前の箱が {len(found)} 個あります ({ref})。箱に id を付けて、id で指してください")
    return found[0]


def _grid(sizes: list[tuple[float, float]], gap: float) -> tuple[list[float], list[float], int]:
    """箱を格子に並べたときの、列の幅・行の高さ・列の数。横長・縦長になりすぎない列の数を選ぶ。"""
    best = None
    for cols in range(1, len(sizes) + 1):
        widths = [max(w for w, _ in sizes[c::cols]) for c in range(cols)]
        heights = [max(h for _, h in sizes[r:r + cols]) for r in range(0, len(sizes), cols)]
        w, h = sum(widths) + gap * (cols - 1), sum(heights) + gap * (len(heights) - 1)
        blank = cols * len(heights) - len(sizes)
        score = abs(math.log(w / h / MAX_ASPECT)) + 0.12 * blank + (10 if w > 1300 and cols > 1 else 0)
        if best is None or score < best[0] - 1e-9:
            best = (score, widths, heights, cols)
    assert best is not None
    return best[1], best[2], best[3]


def _measure(spec: Spec, node: Node, kids: dict[int | None, list[int]], plan: dict[int, Any]) -> tuple[float, float]:
    """箱の大きさを、中の箱から順に決める。plan に、見出し・行・中の箱の並べ方を残す。"""
    fs = {0: 22, 1: 20}.get(node.level, FS) if kids[node.idx] else FS
    inner_w = inner_h = 0.0
    layout = None
    if kids[node.idx]:
        sizes = [_measure(spec, spec.nodes[k], kids, plan) for k in kids[node.idx]]
        layout = _grid(sizes, GAP)
        inner_w = sum(layout[0]) + GAP * (layout[2] - 1)
        inner_h = sum(layout[1]) + GAP * (len(layout[1]) - 1)
    text_w = max(230.0, inner_w)
    node.fs = fs
    node.lines = core.wrap_text(node.label, text_w, fs)
    rows = [line for row in node.rows for line in _bullet(row, text_w)]
    head_h = len(node.lines) * fs * core.LINE_HEIGHT
    rows_h = len(rows) * FS_ROW * core.LINE_HEIGHT + 8 if rows else 0.0
    text = max([core.text_width(line, fs) for line in node.lines] + [core.text_width(line, FS_ROW) for line in rows])
    width = max(120.0, text + 2 * PAD, inner_w + 2 * PAD)
    height = 14 + head_h + rows_h + (14 + inner_h + PAD if layout else 14)
    plan[node.idx] = (layout, rows, head_h, rows_h)
    return math.ceil(width / 2) * 2.0, math.ceil(max(56.0, height) / 2) * 2.0


def _bullet(row: str, width: float) -> list[str]:
    lines = core.wrap_text(row, width - FS_ROW, FS_ROW)
    return ["・" + lines[0]] + ["　" + line for line in lines[1:]]


def _place(spec: Spec, node: Node, kids: dict[int | None, list[int]], plan: dict[int, Any], x: float, y: float, w: float, h: float) -> None:
    """箱を置く。中の箱は、格子のますいっぱいに広げて、端をそろえる。"""
    node.x, node.y, node.w, node.h = x, y, w, h
    layout, _, head_h, rows_h = plan[node.idx]
    if not layout:
        return
    widths, heights, cols = list(layout[0]), list(layout[1]), layout[2]
    top = y + 14 + head_h + rows_h + 14
    spare_w = w - 2 * PAD - (sum(widths) + GAP * (cols - 1))
    spare_h = y + h - PAD - top - (sum(heights) + GAP * (len(heights) - 1))
    widths = [v + max(0.0, spare_w) / cols for v in widths]
    heights = [v + max(0.0, spare_h) / len(heights) for v in heights]
    _fill(spec, kids[node.idx], kids, plan, x + PAD, top, widths, heights, cols)


def _fill(spec: Spec, members: list[int], kids: dict[int | None, list[int]], plan: dict[int, Any], left: float, top: float,
          widths: list[float], heights: list[float], cols: int) -> None:
    for i, k in enumerate(members):
        r, c = divmod(i, cols)
        _place(spec, spec.nodes[k], kids, plan, left + sum(widths[:c]) + GAP * c, top + sum(heights[:r]) + GAP * r, widths[c], heights[r])


def build_container(spec: Spec, b: Builder) -> None:
    kids: dict[int | None, list[int]] = {n.idx: [] for n in spec.nodes}
    kids[None] = []
    for n in spec.nodes:
        kids[n.parent].append(n.idx)
    plan: dict[int, Any] = {}
    sizes = [_measure(spec, spec.nodes[k], kids, plan) for k in kids[None]]
    widths, heights, cols = _grid(sizes, GAP * 2)
    left, top = float(MARGIN), _top(spec)
    for i, k in enumerate(kids[None]):  # いちばん外の箱は、間を広くとる
        r, c = divmod(i, cols)
        _place(spec, spec.nodes[k], kids, plan, left + sum(widths[:c]) + 2 * GAP * c, top + sum(heights[:r]) + 2 * GAP * r, widths[c], heights[r])
    shapes: dict[int, dict[str, Any]] = {}
    for n in spec.nodes:  # 外側から順に描く (内側が上になる)
        start = len(b.elements)
        _, rows, head_h, _ = plan[n.idx]
        el = b.shape("round", n.x, n.y, n.w, n.h, core.fill_color(n.color))
        el["roundness"] = {"type": 3, "value": 12}  # 大きな箱でも角を丸めすぎない (文字や中の箱が角にかからない)
        shapes[n.idx] = el
        alone = not kids[n.idx] and not rows
        text = b.text_in(el, n.lines, n.fs, point=(n.cx, n.cy if alone else n.y + 14 + head_h / 2))
        if not alone:
            text["verticalAlign"] = "top"
        if rows:
            b.text_free(n.x + PAD, n.y + 14 + head_h + 8, rows, FS_ROW)
        _group(b.elements[start:], [f"group-{i + 1}" for i in _ancestors(spec, n)])
    texts = [(el["x"], el["y"], el["width"], el["height"]) for el in b.elements if el["type"] == "text"]
    leaves = [(n.x, n.y, n.w, n.h) for n in spec.nodes if not kids[n.idx]]
    for e in spec.edges:
        s, t = spec.nodes[e.src], spec.nodes[e.dst]
        points = _detour(s, t, leaves + texts) or _connect(s, t)
        b.arrow(points, shapes[e.src], shapes[e.dst], e.arrow, e.dashed, label=e.label)


CLEAR = 9.0  # 矢印と、よける箱・文字の間
TURN = 80.0  # 1 回曲がることを、この長さの遠回りと同じに数える


def _detour(s: Node, t: Node, walls: list[tuple[float, float, float, float]]) -> list[tuple[float, float]] | None:
    """箱の間のすき間を通って、中の箱 (いちばん内側) と文字を横切らない道を探す (曲がりが少なく短いもの)。無ければ None。

    すき間の線 (よけるものの縁から CLEAR だけ離れた縦線と横線) を格子にして、最短経路 (ダイクストラ法) を求める。入れ物の箱の枠は横切ってよい。"""
    ends = [(s.x, s.y, s.w, s.h), (t.x, t.y, t.w, t.h)]
    blocks = [w for w in walls if w not in ends] + ends
    starts, goals = ({side: core.side_anchor(n, side) for side in ("right", "bottom", "left", "top")} for n in (s, t))
    step = {"right": (CLEAR, 0.0), "left": (-CLEAR, 0.0), "bottom": (0.0, CLEAR), "top": (0.0, -CLEAR)}
    # よけるものの真ん中にも線を入れる (中を飛び越える線分を、通れない点で止めるため)
    xs = {v for x, _, w, _ in blocks for v in (x - CLEAR, x + w / 2, x + w + CLEAR)} | {p[0] for a in (starts, goals) for p in a.values()}
    ys = {v for _, y, _, h in blocks for v in (y - CLEAR, y + h / 2, y + h + CLEAR)} | {p[1] for a in (starts, goals) for p in a.values()}
    gx, gy = sorted(xs), sorted(ys)
    ix, iy = {v: i for i, v in enumerate(gx)}, {v: i for i, v in enumerate(gy)}
    blocked = set()
    for x, y, w, h in blocks:
        cols = [i for i, v in enumerate(gx) if x - CLEAR / 2 < v < x + w + CLEAR / 2]
        rows = [i for i, v in enumerate(gy) if y - CLEAR / 2 < v < y + h + CLEAR / 2]
        blocked |= {(c, r) for c in cols for r in rows}

    def outside(anchor: tuple[float, float], side: str) -> tuple[int, int]:
        dx, dy = step[side]
        return ix[anchor[0] + dx] if dx else ix[anchor[0]], iy[anchor[1] + dy] if dy else iy[anchor[1]]

    axis = {"right": 0, "left": 0, "bottom": 1, "top": 1}
    queue: list[tuple[float, int, tuple[int, int, int]]] = []
    came: dict[tuple[int, int, int], tuple[int, int, int] | None] = {}
    cost: dict[tuple[int, int, int], float] = {}
    first: dict[tuple[int, int, int], str] = {}
    for side, anchor in starts.items():
        cell = (*outside(anchor, side), axis[side])
        if cell[:2] not in blocked:
            cost[cell], came[cell], first[cell] = 0.0, None, side
            heapq.heappush(queue, (0.0, len(queue), cell))
    exits = {(*outside(anchor, side), axis[side]): side for side, anchor in goals.items()}
    order = len(queue)
    while queue:
        so_far, _, cell = heapq.heappop(queue)
        if so_far > cost[cell]:
            continue
        if cell in exits:
            path = [cell]
            while came[path[-1]] is not None:
                path.append(came[path[-1]])  # type: ignore[arg-type]
            middle = [(gx[c], gy[r]) for c, r, _ in reversed(path)]
            return core.dedupe_points([starts[first[path[-1]]]] + middle + [goals[exits[cell]]])
        c, r, way = cell
        moves = [((c, r, 1 - way), TURN)]
        for d in (-1, 1):
            nc, nr = (c + d, r) if way == 0 else (c, r + d)
            if 0 <= nc < len(gx) and 0 <= nr < len(gy) and (nc, nr) not in blocked:
                moves.append(((nc, nr, way), abs(gx[nc] - gx[c]) + abs(gy[nr] - gy[r])))
        for target, add in moves:
            if so_far + add < cost.get(target, math.inf):
                cost[target], came[target] = so_far + add, cell
                order += 1
                heapq.heappush(queue, (so_far + add, order, target))
    return None


def _connect(s: Node, t: Node) -> list[tuple[float, float]]:
    """箱どうしを、向き合う辺の真ん中から、直角に折れる線でつなぐ。"""
    gap_x = max(t.x - (s.x + s.w), s.x - (t.x + t.w))
    gap_y = max(t.y - (s.y + s.h), s.y - (t.y + t.h))
    if gap_x >= gap_y:
        a, z = core.side_anchor(s, "right" if t.cx > s.cx else "left"), core.side_anchor(t, "left" if t.cx > s.cx else "right")
        mid = (a[0] + z[0]) / 2
        return core.dedupe_points([a, (mid, a[1]), (mid, z[1]), z])
    a, z = core.side_anchor(s, "bottom" if t.cy > s.cy else "top"), core.side_anchor(t, "top" if t.cy > s.cy else "bottom")
    mid = (a[1] + z[1]) / 2
    return core.dedupe_points([a, (a[0], mid), (z[0], mid), z])


# ---------------------------------------------------------------------------
# 時系列
# ---------------------------------------------------------------------------

def parse_timeline(raw: dict, spec: Spec) -> None:
    events = _list(raw.get("events"), "events", MAX_EVENTS)
    if raw.get("direction") is None:
        spec.direction = "LR" if len(events) <= LR_EVENTS else "TB"
    for i, item in enumerate(events):
        item = _dict(item, f"events[{i}]")
        when = _add(spec, core._str(item.get("when"), f"events[{i}].when", limit=40), "gray", f"when{i + 1}")
        what = _add(spec, core._str(item.get("label"), f"events[{i}].label"), core._color(item.get("color"), "blue", f"events[{i}]"), f"event{i + 1}",
                    detail=core._str(item.get("detail"), f"events[{i}].detail", False))
        if i:
            spec.edges.append(Edge(when.idx - 2, when.idx))
        spec.edges.append(Edge(when.idx, what.idx, arrow="none"))


def build_timeline(spec: Spec, b: Builder) -> None:
    whens, whats = spec.nodes[0::2], spec.nodes[1::2]
    for n in whens:
        core.size_node(n, FS, 130, 90, 44)
    for n in whats:
        core.size_node(n, FS, 190 if spec.direction == "LR" else 420, 140, 52)
    top = _top(spec)
    if spec.direction == "LR":
        axis_h = max(n.h for n in whens)
        above = max([n.h for n in whats[0::2]])
        axis_y = top + above + 44 + axis_h / 2
        center = MARGIN + max(whens[0].w, whats[0].w) / 2
        centers = [center]
        for i in range(1, len(whens)):
            step = (whens[i - 1].w + whens[i].w) / 2 + 56  # 軸の上で、となりの「いつ」との間
            if i >= 2:  # 同じ側 (上どうし・下どうし) の箱が重ならない間
                step = max(step, centers[i - 2] + (whats[i - 2].w + whats[i].w) / 2 + GAP - centers[i - 1])
            if i == 1:
                step = max(step, MARGIN + whats[1].w / 2 - centers[0])
            centers.append(centers[-1] + step)
        for i, (when, what) in enumerate(zip(whens, whats)):
            when.x, when.y = centers[i] - when.w / 2, axis_y - when.h / 2
            what.x = centers[i] - what.w / 2
            what.y = axis_y - axis_h / 2 - 44 - what.h if i % 2 == 0 else axis_y + axis_h / 2 + 44
    else:
        when_w = max(n.w for n in whens)
        y = top
        for when, what in zip(whens, whats):
            when.w = when_w
            height = max(when.h, what.h)
            when.x, when.y = float(MARGIN), y + (height - when.h) / 2
            what.x, what.y = MARGIN + when_w + 48, y + (height - what.h) / 2
            y += height + 36
    els = [core.draw_node(b, n) for n in spec.nodes]
    along, back = ("right", "left") if spec.direction == "LR" else ("bottom", "top")
    for e in spec.edges:
        s, t = spec.nodes[e.src], spec.nodes[e.dst]
        if e.arrow == "end":
            pts = [core.side_anchor(s, along), core.side_anchor(t, back)]
        elif spec.direction == "TB":
            pts = [core.side_anchor(s, "right"), core.side_anchor(t, "left")]
        else:
            pts = [core.side_anchor(s, "top" if t.cy < s.cy else "bottom"), core.side_anchor(t, "bottom" if t.cy < s.cy else "top")]
        b.arrow(pts, els[e.src], els[e.dst], e.arrow, color=core.STROKE if e.arrow == "end" else core.LANE_STROKE)


# ---------------------------------------------------------------------------
# 比較
# ---------------------------------------------------------------------------

def parse_compare(raw: dict, spec: Spec) -> None:
    columns = [core._str(v, f"columns[{i}]", limit=60) for i, v in enumerate(_list(raw.get("columns"), "columns", 6))]
    best = core._str(raw.get("best"), "best", False, 60)
    if best and best not in columns:
        raise SpecError(f"best が、columns にありません: {best} (使えるもの: {', '.join(columns)})")
    spec.columns = len(columns)
    _add(spec, core._str(raw.get("corner", "観点"), "corner", limit=30), "gray", shape="rect")
    for name in columns:
        _add(spec, name, "green" if name == best else "blue", shape="rect")
    for i, row in enumerate(_list(raw.get("rows"), "rows")):
        row = _dict(row, f"rows[{i}]")
        label = core._str(row.get("label"), f"rows[{i}].label", limit=60)
        cells = _list(row.get("cells"), f"rows[{i}].cells")
        if len(cells) != len(columns):
            raise SpecError(f"「{label}」の cells は {len(cells)} 個ですが、columns は {len(columns)} 個です。数をそろえてください (無いものは「-」)")
        _add(spec, label, "gray", shape="rect")
        for c, cell in enumerate(cells):
            _add(spec, core._str(cell, f"rows[{i}].cells[{c}]"), "white", shape="rect")
    if best:
        spec.memos.append(f"おすすめ (best) の「{best}」の見出しを、緑にしました")


def build_compare(spec: Spec, b: Builder) -> None:
    cols = spec.columns + 1
    for i, n in enumerate(spec.nodes):
        core.size_node(n, FS, 130 if i % cols == 0 else 210, 110, 52)
    widths = [max(n.w for n in spec.nodes[c::cols]) for c in range(cols)]
    if cols > 2:  # 案の列は、同じ幅にする
        widths = [widths[0]] + [max(widths[1:])] * (cols - 1)
    y = _top(spec)
    for r in range(0, len(spec.nodes), cols):
        row = spec.nodes[r:r + cols]
        height = max(n.h for n in row)
        for c, n in enumerate(row):
            n.x, n.y, n.w, n.h = MARGIN + sum(widths[:c]), y, widths[c], height
        y += height
    for n in spec.nodes:
        core.draw_node(b, n, core.LANE_STROKE)


# ---------------------------------------------------------------------------
# シーケンス
# ---------------------------------------------------------------------------

def parse_sequence(raw: dict, spec: Spec) -> None:
    index: dict[str, int] = {}
    for i, v in enumerate(_list(raw.get("actors"), "actors", MAX_ACTORS)):
        name = core._str(v, f"actors[{i}]", limit=60)
        if name in index:
            raise SpecError(f"actors に同じ名前があります: {name}")
        index[name] = _add(spec, name, core.BRANCH_COLORS[i % len(core.BRANCH_COLORS)]).idx
    for i, item in enumerate(_list(raw.get("messages"), "messages", MAX_MESSAGES)):
        item = _dict(item, f"messages[{i}]")
        for end in ("from", "to"):
            if item.get(end) not in index:
                raise SpecError(f"messages[{i}].{end} が、actors にありません: {item.get(end)!r} (使えるもの: {', '.join(index)})")
        spec.edges.append(Edge(index[item["from"]], index[item["to"]], f"{i + 1}. " + core._str(item.get("label"), f"messages[{i}].label", limit=80), bool(item.get("dashed", False))))


def build_sequence(spec: Spec, b: Builder) -> None:
    for n in spec.nodes:
        core.size_node(n, FS, 170, 130, 52)
    height = max(n.h for n in spec.nodes)
    # となりどうしの間は、そこを通る文字が 3 行くらいに収まる広さにする
    gaps = [190.0] * max(0, len(spec.nodes) - 1)
    for e in spec.edges:
        lo, hi = sorted((e.src, e.dst))
        need = core.text_width(e.label, FS_ROW)
        if hi - lo == 1:
            gaps[lo] = max(gaps[lo], min(320.0, need / 2 + 90))
        elif lo == hi and lo < len(gaps):
            gaps[lo] = max(gaps[lo], min(320.0, need / 2 + 110))
    x = MARGIN + spec.nodes[0].w / 2
    top = _top(spec)
    for i, n in enumerate(spec.nodes):
        if i:
            x += max(gaps[i - 1], (spec.nodes[i - 1].w + n.w) / 2 + GAP)
        n.h = height
        n.x, n.y = x - n.w / 2, top
    y = top + height + 24
    rows = []
    for e in spec.edges:
        s, t = spec.nodes[e.src], spec.nodes[e.dst]
        # 間に別の人の縦線があるときは、文字が縦線に重ならないよう、矢印の出る側のすぐ隣の間に置く
        near = spec.nodes[s.idx + (1 if t.idx > s.idx else -1)] if s is not t else s
        width = abs(near.cx - s.cx) - 40 if s is not t else 170.0
        lines = core.wrap_text(e.label, max(90.0, width), FS_ROW)
        text_h = len(lines) * FS_ROW * core.LINE_HEIGHT
        rows.append((e, s, t, near, lines, y, text_h))
        y += text_h + (52 if s is t else 34)
    for n in spec.nodes:  # 縦の点線 (登場する人の時間の流れ)
        line = b._base("line", b._id("line"), n.cx, top + height, 0, y - top - height, core.LANE_STROKE, "transparent", 1, True)
        line.update({"points": [[0, 0], [0, round(y - top - height, 1)]], "lastCommittedPoint": None, "startBinding": None, "endBinding": None,
                     "startArrowhead": None, "endArrowhead": None})
        b.elements.append(line)
    for n in spec.nodes:
        core.draw_node(b, n)
    for e, s, t, near, lines, row_y, text_h in rows:
        line_y = row_y + text_h + 8
        if s is t:  # 自分への矢印は、右へ出て戻る
            b.arrow([(s.cx, line_y), (s.cx + 44, line_y), (s.cx + 44, line_y + 22), (s.cx, line_y + 22)], None, None, "end", e.dashed)
            b.text_free(s.cx + 12, row_y, lines, FS_ROW)
            continue
        b.arrow([(s.cx, line_y), (t.cx, line_y)], None, None, "end", e.dashed)
        text_w = max(core.text_width(line, FS_ROW) for line in lines)
        b.text_free((s.cx + near.cx) / 2 - text_w / 2, row_y, lines, FS_ROW, align="center")


# ---------------------------------------------------------------------------
# 4象限
# ---------------------------------------------------------------------------

def parse_matrix(raw: dict, spec: Spec) -> None:
    axes = {}
    for name in ("x", "y"):
        axis = _dict(raw.get(name), f"{name} (軸。label・low・high を書く)")
        axes[name] = tuple(core._str(axis.get(k, d), f"{name}.{k}", limit=30) for k, d in (("label", None), ("low", "低い"), ("high", "高い")))
    spec.axes = axes
    names = raw.get("quadrants") or ["", "", "", ""]
    if not isinstance(names, list) or len(names) != 4:
        raise SpecError("quadrants は 4 つ (左上、右上、左下、右下の順) にしてください")
    for i, (name, color) in enumerate(zip(names, ("blue", "green", "gray", "yellow"))):
        _add(spec, core._str(name, f"quadrants[{i}]", False, 40), color, f"q{i + 1}", shape="rect")
    for i, item in enumerate(_list(raw.get("items"), "items")):
        item = _dict(item, f"items[{i}]")
        for name in ("x", "y"):
            if item.get(name) not in ("low", "high"):
                raise SpecError(f"items[{i}].{name} は low か high にしてください: {item.get(name)!r}")
        quadrant = (0 if item["y"] == "high" else 2) + (1 if item["x"] == "high" else 0)
        _add(spec, core._str(item.get("label"), f"items[{i}].label"), core._color(item.get("color"), "white", f"items[{i}]"), parent=quadrant, level=1)


def build_matrix(spec: Spec, b: Builder) -> None:
    quads, items = spec.nodes[:4], spec.nodes[4:]
    for n in items:
        core.size_node(n, FS, 200, 130, 48)
    plans = []
    for q in quads:
        q.fs = 20
        q.lines = core.wrap_text(q.label, 260, q.fs) if q.label else []
        mine = [n for n in items if n.parent == q.idx]
        head = len(q.lines) * q.fs * core.LINE_HEIGHT + (12 if q.lines else 0)
        grid = _grid([(n.w, n.h) for n in mine], 16) if mine else ([], [], 1)
        plans.append((mine, head, grid))
    width = max([300.0] + [sum(g[0]) + 16 * (g[2] - 1) + 2 * PAD for _, _, g in plans])
    height = max([190.0] + [h + sum(g[1]) + 16 * max(0, len(g[1]) - 1) + 2 * PAD for _, h, g in plans])
    (xl, x_low, x_high), (yl, y_low, y_high) = spec.axes["x"], spec.axes["y"]
    side = max(core.text_width(line, FS) for line in core.wrap_text(yl, 110, FS) + [y_low, y_high]) + 20
    left, top = MARGIN + side, _top(spec)
    for i, (q, (mine, head, (ws, hs, cols))) in enumerate(zip(quads, plans)):
        q.x, q.y, q.w, q.h = left + (i % 2) * width, top + (i // 2) * height, width, height
        el = b.shape("rect", q.x, q.y, q.w, q.h, core.fill_color(q.color), core.LANE_STROKE)
        if q.lines:
            b.text_in(el, q.lines, q.fs, point=(q.cx, q.y + 12 + len(q.lines) * q.fs * core.LINE_HEIGHT / 2))["verticalAlign"] = "top"
        x0 = q.cx - (sum(ws) + 16 * (cols - 1)) / 2
        for j, n in enumerate(mine):
            r, c = divmod(j, cols)
            n.x, n.y = x0 + sum(ws[:c]) + 16 * c + (ws[c] - n.w) / 2, q.y + PAD + head + sum(hs[:r]) + 16 * r
            core.draw_node(b, n)
    bottom = top + 2 * height + 10
    for text, cx in ((x_low, left + width / 2), (x_high, left + width * 1.5)):
        b.text_free(cx - core.text_width(text, FS) / 2, bottom, [text], FS)
    name = f"{xl} →"
    b.text_free(left + width - core.text_width(name, 20) / 2, bottom + 30, [name], 20, core.TITLE_COLOR)
    for text, cy in ((y_high, top + height / 2), (y_low, top + height * 1.5)):
        b.text_free(left - 12 - core.text_width(text, FS), cy - FS * core.LINE_HEIGHT / 2, [text], FS)
    lines = core.wrap_text(yl, 110, FS) + ["↑"]
    text_w = max(core.text_width(line, FS) for line in lines)
    b.text_free(left - 12 - text_w, top + height - len(lines) * FS * core.LINE_HEIGHT / 2, lines, FS, core.TITLE_COLOR, "center")


PARSERS = {"container": parse_container, "timeline": parse_timeline, "compare": parse_compare, "sequence": parse_sequence, "matrix": parse_matrix}
BUILDERS = {"container": build_container, "timeline": build_timeline, "compare": build_compare, "sequence": build_sequence, "matrix": build_matrix}


def outline(spec: Spec) -> list[str]:
    """コンテナ図の見取り図 (字下げの文字)。利用者と決めた粒度と、見比べるため。"""
    if spec.kind != "container":
        return []
    kids: dict[int | None, list[Node]] = {}
    for n in spec.nodes:
        kids.setdefault(n.parent, []).append(n)
    lines: list[str] = []

    def walk(parent: int | None, depth: int) -> None:
        for n in kids.get(parent, []):
            lines.append("  " * depth + f"[{spec.levels[n.level]}] {n.label}")
            lines.extend("  " * (depth + 1) + f"・{row}" for row in n.rows)
            walk(n.idx, depth + 1)

    walk(None, 0)
    return lines
