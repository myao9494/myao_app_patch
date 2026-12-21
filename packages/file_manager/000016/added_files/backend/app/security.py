"""
ブラウザ経由の攻撃と、ほかの PC からの操作を防ぐ（ASGI ミドルウェアとトークン）

本アプリはファイル操作・プログラム実行・ターミナルを提供するため、相手を絞る。中身は app/access_control.py
（gantt・excalidraw・Local-fulltext-search と同じファイル）:

1. 接続元の IP: 既定はこの PC（127.0.0.1・::1）と Tailscale（100.64.0.0/10・fd7a:115c:a1e0::/48）だけ。
   リポジトリの直下の access.local.json（Git に入れない。例は access.example.json）の allowedClients で変える
2. Host 検証（DNS リバインディング対策）: localhost・IP アドレス・*.ts.net・この PC のホスト名と extraHosts だけ
3. Origin 検証（CSRF / WebSocket ハイジャック対策）と CORS: 同じオリジン・localhost・allowedClients の中の IP・
   *.ts.net・この PC のホスト名のページと extraOrigins だけ。Origin の無いリクエスト（curl など）は IP で絞る
4. ターミナル・プログラムの実行・OS のアプリでの起動は、さらにトークン（SESSION_TOKEN）が要る

前からの環境変数 FILE_MANAGER_ALLOWED_ORIGINS・FILE_MANAGER_ALLOWED_HOSTS（カンマ区切り）も、
extraOrigins・extraHosts に足して効かせる（"*" で Host の検証を止めることはできなくなった）。
"""
from __future__ import annotations

import dataclasses
from pathlib import Path
from urllib.parse import urlsplit

from fastapi import HTTPException, Request

from app import config
from app.access_control import (  # noqa: F401  （main.py から使う名前を再公開する）
    CONFIG_NAME,
    TOKEN_HEADER,
    TOKEN_QUERY,
    AccessMiddleware,
    AccessPolicy,
    PolicyCORSMiddleware,
    PolicyStore,
    SessionToken,
)

REPOSITORY_ROOT = Path(__file__).resolve().parents[2]


def _split_csv(value: str) -> list[str]:
    return [item.strip() for item in (value or "").split(",") if item.strip()]


class FileManagerPolicyStore(PolicyStore):
    """access.local.json に、前からの環境変数 FILE_MANAGER_ALLOWED_ORIGINS・FILE_MANAGER_ALLOWED_HOSTS を足す"""

    def current(self) -> AccessPolicy:
        policy = super().current()
        origins = {o.rstrip("/").lower() for o in _split_csv(config.settings.allowed_origins)}
        hosts = {h.lower() for h in _split_csv(config.settings.allowed_hosts) if h != "*"}
        if not origins and not hosts:
            return policy
        return dataclasses.replace(
            policy,
            extra_origins=policy.extra_origins | frozenset(origins),
            extra_hosts=policy.extra_hosts | frozenset(hosts),
        )


ACCESS_POLICY = FileManagerPolicyStore(REPOSITORY_ROOT / CONFIG_NAME)

# ターミナル・実行・OS での起動に付けてもらうトークン（起動ごとに変わる。GET /api/session で同じオリジンの画面だけが受け取る）
SESSION_TOKEN = SessionToken()


# ブラウザが付ける、どこから来たリンクか（none: ブックマーク・アドレスバー・ほかのアプリ。ページからは偽れない）
_TRUSTED_FETCH_SITES = frozenset({"none", "same-origin", "same-site"})


def opened_from_trusted_page(request: Request) -> bool:
    """GET のリンクで OS のアプリを起動してよいか（確かめるページを省いてよいか）

    - Sec-Fetch-Site が none（ブックマーク・アドレスバー・Obsidian などほかのアプリから）・same-origin・
      same-site（localhost の別のポートの自分のアプリなど）なら許す
    - それ以外は、Referer のオリジンが許可リスト（access.local.json。localhost・許可した IP・*.ts.net など）に
      入っているときだけ許す。知らないサイトや、どこから来たか分からないときは確かめるページを出す
    """
    site = (request.headers.get("sec-fetch-site") or "").strip().lower()
    if site in _TRUSTED_FETCH_SITES:
        return True
    referer = (request.headers.get("referer") or "").strip()
    if not referer:
        return False
    parts = urlsplit(referer)
    if not parts.scheme or not parts.netloc:
        return False
    return ACCESS_POLICY.current().origin_allowed(f"{parts.scheme}://{parts.netloc}")


def require_session_token(request: Request) -> None:
    """X-Session-Token が無い・違うなら 403"""
    if not SESSION_TOKEN.matches(request.headers.get(TOKEN_HEADER)):
        raise HTTPException(status_code=403, detail="この操作にはトークンが要ります（画面を読み込み直してください）")
