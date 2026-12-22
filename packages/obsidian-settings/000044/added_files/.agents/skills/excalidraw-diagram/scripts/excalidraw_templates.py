"""図の種類の一覧と、種類ごとの「粒度の質問」と仕様の見本 (excalidraw_cli.py の types / template が出す)。

描く前に、利用者へ種類 → 粒度の順に確認する (SKILL.md の手順 1・2)。小さいモデルでも同じ聞き方になるよう、質問の文をここに置く。
見本は、そのまま build できる (tests/test_layouts.py が、全種類を確かめる)。
"""
from __future__ import annotations

# 種類: (日本語の名前, 何を見せる図か, 粒度の質問, 書き方の注意, 見本)
TEMPLATES: dict[str, tuple[str, str, list[str], list[str], str]] = {
    "container": ("コンテナ図", "何が何の中にあるか (組織と担当、システムの構成、分類)", [
        "箱にするもの: どの段まで箱にしますか？ (例: 部 > 課 > プロジェクト の 3 段)",
        "行にするもの: 箱の中に文字の行で書くものは何ですか？ (例: 担当者、納期。無ければ「無し」)",
        "どこまで書くか: 全部ですか、主なものだけですか？",
    ], [
        "levels: 箱にすると決めた段の名前を、外側から順に全部書く。",
        "boxes: いちばん外の箱。中の箱は children に、箱の中の行は rows に書く。何段でも入れ子にできる。",
        "levels に書いたものは、必ず children の箱にする。rows に書かない。",
        "edges (任意): 箱どうしの矢印。from・to に箱の label (同じ名前があれば id) を書く。",
    ], """{"type": "container", "title": "体制", "levels": ["部", "課", "プロジェクト"],
 "boxes": [
   {"label": "設計部", "children": [
     {"label": "第一課", "children": [
       {"label": "プロジェクトA", "rows": ["担当: 山田", "納期: 3月"]},
       {"label": "プロジェクトB", "rows": ["担当: 鈴木"]}]},
     {"label": "第二課", "children": [
       {"label": "プロジェクトC", "rows": ["担当: 田中"]}]}]}]}"""),
    "flow": ("フローチャート", "手順と、判断による分かれ道", [
        "箱にするもの: 1 つの箱に何を入れますか？ (例: 1 作業ずつ / 大きな工程ごと)",
        "分かれ道: どの判断を書きますか？ (例: 承認の可否だけ)",
        "どこまで書くか: 正常な流れだけですか、差し戻しや例外もですか？",
    ], [
        "nodes: id・label (必須)、detail (補足 1 行)、shape (round 既定 / rect / ellipse 開始と終了 / diamond 判断)、color。",
        "edges: from・to に id。label に「はい」「いいえ」。戻る矢印は自動で横を回り込む。",
    ], """{"type": "flow", "title": "申請フロー", "direction": "TB",
 "nodes": [{"id": "a", "label": "申請を受け付ける", "shape": "ellipse", "color": "green"},
           {"id": "b", "label": "内容を確認", "detail": "必須項目の漏れがないか"},
           {"id": "c", "label": "問題なし?", "shape": "diamond", "color": "yellow"},
           {"id": "d", "label": "承認する", "color": "green"}, {"id": "e", "label": "差し戻す", "color": "red"}],
 "edges": [{"from": "a", "to": "b"}, {"from": "b", "to": "c"}, {"from": "c", "to": "d", "label": "はい"},
           {"from": "c", "to": "e", "label": "いいえ"}, {"from": "e", "to": "b", "label": "再提出"}]}"""),
    "swimlane": ("スイムレーン", "だれが何をするか (担当・部署ごとの流れ)", [
        "レーンにするもの: 部署ごとですか、人・役割ごとですか、システムも入れますか？",
        "箱にするもの: 1 つの箱に何を入れますか？ (例: 1 作業ずつ / 大きな工程ごと)",
        "どこまで書くか: 正常な流れだけですか、差し戻しや例外もですか？",
    ], [
        "lanes: 担当を、並べる順に。nodes の lane に、レーンの id を書く。ほかは flow と同じ。",
    ], """{"type": "swimlane", "title": "経費精算", "direction": "LR",
 "lanes": [{"id": "u", "label": "申請者"}, {"id": "k", "label": "経理"}],
 "nodes": [{"id": "s", "label": "開始", "shape": "ellipse", "lane": "u"}, {"id": "i", "label": "経費を入力", "lane": "u"},
           {"id": "p", "label": "支払処理", "lane": "k"}],
 "edges": [{"from": "s", "to": "i"}, {"from": "i", "to": "p"}]}"""),
    "sequence": ("シーケンス図", "人・部署・システムの間のやり取りの順番", [
        "登場するもの: だれ (何) を横に並べますか？ (部署 / 人 / システム)",
        "矢印にするもの: 1 本の矢印は何ですか？ (例: 依頼や回答 1 回ずつ / まとまりごと)",
        "どこまで書くか: 主なやり取りだけですか、確認や返事も全部ですか？",
    ], [
        "actors: 登場するものを、左から順に。messages: 上から順に from・to・label。番号は自動で付く。",
        "dashed: true は返事や自動の通知。from と to を同じにすると、自分の作業になる。",
    ], """{"type": "sequence", "title": "出図の依頼", "actors": ["営業", "設計", "製造"],
 "messages": [{"from": "営業", "to": "設計", "label": "仕様を渡す"},
              {"from": "設計", "to": "設計", "label": "図面を描く"},
              {"from": "設計", "to": "製造", "label": "出図する"},
              {"from": "製造", "to": "営業", "label": "納期を回答する", "dashed": true}]}"""),
    "timeline": ("時系列", "いつ何が起きるか (工程の節目、経緯)", [
        "時間の刻み: 月ごとですか、日ごとですか、節目ごとですか？",
        "1 つの箱にするもの: 何を 1 件にしますか？ (例: 節目 1 つ / 作業 1 つ)",
        "どこまで書くか: いつからいつまでの、どの範囲ですか？",
    ], [
        "events: 古い順に。when (いつ) と label は必須、detail は補足 1 行、color は任意。",
        "6 件までは横向き、7 件からは縦向きになる (direction で変えられる)。間隔は、日数には比例しない。",
    ], """{"type": "timeline", "title": "開発の節目",
 "events": [{"when": "4月", "label": "構想設計"}, {"when": "6月", "label": "詳細設計", "detail": "強度計算を含む"},
            {"when": "9月", "label": "出図", "color": "green"}, {"when": "12月", "label": "試作"}]}"""),
    "compare": ("比較", "案や製品を、同じ観点で比べる表", [
        "列にするもの: 何と何を比べますか？",
        "行にするもの: どの観点で比べますか？ (例: 費用、納期、リスク)",
        "おすすめ: どれか 1 つを目立たせますか？ (しないなら「無し」)",
    ], [
        "columns: 比べるもの (6 つまで)。rows: 観点ごとに label と cells。cells の数は columns と同じ (無いものは「-」)。",
        "best (任意): 目立たせる列の名前。",
    ], """{"type": "compare", "title": "案の比較", "columns": ["案A", "案B"], "best": "案B",
 "rows": [{"label": "費用", "cells": ["100万円", "80万円"]},
          {"label": "納期", "cells": ["3か月", "2か月"]},
          {"label": "リスク", "cells": ["低い", "外注の手配が要る"]}]}"""),
    "matrix": ("4象限", "2 つの軸の高い・低いで分ける (優先順位など)", [
        "軸にするもの: 横と縦の軸は何にしますか？ (例: 緊急度と重要度)",
        "箱にするもの: 何を 1 つの箱にして置きますか？ (例: 作業 1 件ずつ)",
        "どこまで書くか: 全部ですか、主なものだけですか？",
    ], [
        "x・y: 軸の label と、low・high の呼び方。縦の high は上。quadrants (任意): 左上、右上、左下、右下の順の名前。",
        "items: label と、x・y に low か high。",
    ], """{"type": "matrix", "title": "仕事の優先順位",
 "x": {"label": "緊急度", "low": "低い", "high": "高い"}, "y": {"label": "重要度", "low": "低い", "high": "高い"},
 "quadrants": ["計画する", "すぐやる", "やめる", "人に任せる"],
 "items": [{"label": "出図の遅れ", "x": "high", "y": "high"}, {"label": "手順書の見直し", "x": "low", "y": "high"},
           {"label": "問い合わせ対応", "x": "high", "y": "low"}]}"""),
    "tree": ("ツリー", "上から下への枝分かれ (階層、分類、部品の構成)", [
        "段にするもの: 何を何段まで描きますか？ (例: 製品 > ユニット > 部品 の 3 段)",
        "箱の中に書くもの: 名前だけですか、補足も 1 行付けますか？",
        "どこまで書くか: 全部ですか、主なものだけですか？",
    ], [
        "root に、入れ子で children を書く。detail は補足 1 行。edge_arrows: true で矢じりが付く。",
    ], """{"type": "tree", "title": "システム構成", "direction": "TB",
 "root": {"label": "業務システム", "children": [
   {"label": "フロントエンド", "children": [{"label": "ログイン画面"}, {"label": "一覧画面", "detail": "検索と並べ替え"}]},
   {"label": "バックエンド", "children": [{"label": "認証API"}, {"label": "データAPI"}]}]}}"""),
    "mindmap": ("マインドマップ", "1 つの話題から広がる発想・要点", [
        "中央に置くもの: 何を中心にしますか？",
        "枝にするもの: 大きな枝は何で分けますか？ (例: 目的 / 課題 / 対策)",
        "どこまで書くか: 枝の先を何段まで広げますか？",
    ], [
        "root が中央。children が枝で、左右に分かれ、枝ごとに色が変わる。",
    ], """{"type": "mindmap", "root": {"label": "改善の案", "children": [
   {"label": "速さ", "children": [{"label": "手順を減らす"}, {"label": "同時に進める"}]},
   {"label": "費用", "children": [{"label": "部品の共通化"}]},
   {"label": "品質", "children": [{"label": "点検の自動化"}]}]}}"""),
}


def types_text() -> str:
    lines = ["利用者に、どの図にするかを聞く (おすすめを 1 つ、理由つきで先頭に。返事が来るまで描かない):", ""]
    lines += [f"- {name} (`{kind}`): {purpose}" for kind, (name, purpose, _, _, _) in TEMPLATES.items()]
    lines += ["", "決まったら: template <種類> で、粒度の質問と仕様の見本を出す"]
    return "\n".join(lines) + "\n"


def template_text(kind: str) -> str:
    name, purpose, questions, notes, sample = TEMPLATES[kind]
    lines = [f"# {name} (`{kind}`): {purpose}", "", "## 粒度の質問 (描く前に、おすすめの答えを添えて 1 回で聞く。返事が来るまで描かない)", ""]
    lines += [f"{i}. {q}" for i, q in enumerate(questions, 1)]
    lines += ["", "## 仕様の見本 (そのまま作れる。中身だけを書き換える)", "", "```json", sample, "```", ""]
    lines += [f"- {n}" for n in notes]
    lines += ["- 共通 (任意): title、color (blue / green / orange / purple / red / yellow / cyan / pink / gray / white / #rrggbb)"]
    return "\n".join(lines) + "\n"
