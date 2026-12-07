"""
文書（Markdown・テキスト）とコードで行の中の強調を変えるテスト（text_diff.is_document_text / inline_diff_pair）。

- 文書: 書き換えた文の「の」「を」「、」などの偶然の一致で強調を細切れにしない（diff-match-patch の semantic cleanup を
  日本語向けに絞ったもの）。2文字以上の漢字・カタカナ・英数字を含む一致（本当に残った語句）は残す。
  漢字・かなの語の中で文字を足した・削っただけのときは、その文字だけを強調する。
- コード: これまでどおり識別子・記号の単位で強調する。
"""

from __future__ import annotations

import unittest

from backend.app.text_diff import build_markdown_text_diff_rows, inline_diff_pair, is_document_text


def marked(segments):
    return "".join(f"[{segment['text']}]" if segment["changed"] else segment["text"] for segment in segments)


class TestDocumentDetection(unittest.TestCase):
    def test_by_extension(self):
        for path in ("notes/仕様.md", "a.markdown", "memo.txt", "doc.rst", "book.adoc"):
            self.assertTrue(is_document_text(path), path)
        for path in ("app.py", "App.jsx", "styles.css", "data.json", "conf.yaml", "table.csv"):
            self.assertFalse(is_document_text(path), path)
        self.assertFalse(is_document_text(None, "これは文章です。\nとても長い文章です。\nおわり。\n"))

    def test_unknown_extension_uses_content(self):
        self.assertTrue(is_document_text("README", "使い方を書きます。\n設定は右上のメニューから開きます。\n以上です。\n"))
        self.assertFalse(is_document_text("run", "#!/bin/sh\nset -e\nif [ -f a ]; then\n  echo $1\nfi\n"))


class TestDocumentInlineDiff(unittest.TestCase):
    def test_rewritten_sentence_is_not_split_by_particles(self):
        old, new = inline_diff_pair("設定は右上のメニューから開く。", "表示倍率はブラウザーの倍率と別に保存する。", document=True)
        self.assertEqual(marked(old), "[設定は右上のメニューから開く]。")
        self.assertEqual(marked(new), "[表示倍率はブラウザーの倍率と別に保存する]。")
        # コードでは、これまでどおり一致した記号・語を残す
        old, _ = inline_diff_pair("設定は右上のメニューから開く。", "表示倍率はブラウザーの倍率と別に保存する。")
        self.assertEqual(marked(old), "[設定]は[右上]の[メニューから開く]。")

    def test_retained_words_stay_unhighlighted(self):
        old, new = inline_diff_pair(
            "により均一で美しい陰影を実現。", "により均一な陰影にする。", document=True
        )
        self.assertIn("陰影", "".join(segment["text"] for segment in old if not segment["changed"]))
        self.assertIn("陰影", "".join(segment["text"] for segment in new if not segment["changed"]))

    def test_word_substitutions_stay_separate(self):
        old, new = inline_diff_pair("今日は晴天でした。", "明日は大雨でした。", document=True)
        self.assertEqual(marked(old), "[今日]は[晴天]でした。")
        self.assertEqual(marked(new), "[明日]は[大雨]でした。")

    def test_characters_added_or_removed_inside_a_word(self):
        old, new = inline_diff_pair("仕様書を更新する。", "仕様を更新する。", document=True)
        self.assertEqual(marked(old), "仕様[書]を更新する。")
        self.assertEqual(marked(new), "仕様を更新する。")
        old, new = inline_diff_pair("上下左右に並べる", "上下に並べる", document=True)
        self.assertEqual(marked(old), "上下[左右]に並べる")
        # コードでは語（漢字の塊）全体
        old, _ = inline_diff_pair("仕様書を更新する。", "仕様を更新する。")
        self.assertEqual(marked(old), "[仕様書]を更新する。")

    def test_english_words_keep_word_level(self):
        old, new = inline_diff_pair("The quick brown fox", "The slow brown dog", document=True)
        self.assertEqual(marked(old), "The [quick] brown [fox]")
        self.assertEqual(marked(new), "The [slow] brown [dog]")

    def test_long_paragraph_with_one_edit_is_not_highlighted_coarsely(self):
        """長い段落の1か所だけを直したとき、共通の先頭・末尾を除いて比べるので、直した所だけを強調する。"""
        head = "画像の差分を左右に並べて表示し、" * 40
        tail = "変更箇所の一覧から移動できる。" * 40
        old, new = inline_diff_pair(head + "枠で示す。" + tail, head + "強調枠で示す。" + tail, document=True)
        self.assertEqual([segment["text"] for segment in new if segment["changed"]], ["強調"])
        self.assertEqual([segment["text"] for segment in old if segment["changed"]], [])
        # 語の取り替え（共通の文字が少ない）は語全体
        old, new = inline_diff_pair(head + "枠で示す。" + tail, head + "線で示す。" + tail, document=True)
        self.assertEqual([segment["text"] for segment in new if segment["changed"]], ["線"])


class TestDiffStyleByPath(unittest.TestCase):
    def test_rows_use_document_style_for_markdown_only(self):
        old_text = "設定は右上のメニューから開く。\n"
        new_text = "表示倍率はブラウザーの倍率と別に保存する。\n"
        markdown = build_markdown_text_diff_rows(old_text, new_text, path="notes/a.md")[0]
        code = build_markdown_text_diff_rows(old_text, new_text, path="src/a.py")[0]
        self.assertEqual(marked(markdown["old_segments"]), "[設定は右上のメニューから開く]。")
        self.assertEqual(marked(code["old_segments"]), "[設定]は[右上]の[メニューから開く]。")


if __name__ == "__main__":
    unittest.main()
