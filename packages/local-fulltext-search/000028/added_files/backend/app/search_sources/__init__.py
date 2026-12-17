"""
追加の検索対象（プラグイン）。

通常の全文検索（files / FTS5 の索引）とは別に、検索のたびに外の情報源へ問い合わせて、別の段に結果を出す対象。
1 つの対象を 1 つの部品（base.SearchSource）にし、部品は「この PC で使えるか」「検索する」「結果を開く」だけを持つ。
どの対象を出すか・チェックの既定・最後の選択は、PC ごとの設定ファイル（data_dir/search_sources.json）で決める（config）。
部品の一覧は registry、足し方は docs/search_sources_spec.md。
"""
