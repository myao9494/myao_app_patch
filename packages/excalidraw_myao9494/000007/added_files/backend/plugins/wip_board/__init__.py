"""
WIP ボード（Redmine 同期）のバックエンド

このフォルダだけで完結させ、既存の backend モジュールは import しない。
既存コードからの参照は backend/main.py の import と include_router だけ（tests/wip_board/test_wip_boundary.py が確かめる）。
機能を外すときは docs/wip-board.md の「外し方」を参照。

- config.py           図面の隣の <図面名>.wip.json（3 人共通の設定）
- redmine_client.py   Redmine REST API の呼び出し（標準ライブラリ urllib だけ）
- issues.py           ボードに載せるチケットの取得と整形
- router.py           /api/wip/*
- check_connection.py 接続確認スクリプト（python -m backend.plugins.wip_board.check_connection）
"""
