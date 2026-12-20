"""
接続元の制限と、危険な操作のトークン（中身は app/access_control.py。gantt・excalidraw・file_manager と同じファイル）

- 接続元の IP: 既定はこの PC（127.0.0.1・::1）と Tailscale（100.64.0.0/10・fd7a:115c:a1e0::/48）だけ。
  リポジトリの直下の access.local.json（Git に入れない。例は access.example.json）で変える
- ファイルの削除（DELETE /api/files/{id}）は、さらにトークン（X-Session-Token）が要る。
  トークンは GET /api/session で、同じオリジンの画面だけが受け取れる
"""
from __future__ import annotations

from fastapi import HTTPException, Request

from app.access_control import CONFIG_NAME, TOKEN_HEADER, PolicyStore, SessionToken
from app.config import BACKEND_DIR

ACCESS_POLICY = PolicyStore(BACKEND_DIR.parent / CONFIG_NAME)
SESSION_TOKEN = SessionToken()


def require_session_token(request: Request) -> None:
    if not SESSION_TOKEN.matches(request.headers.get(TOKEN_HEADER)):
        raise HTTPException(status_code=403, detail="この操作にはトークンが要ります（画面を読み込み直してください）")
