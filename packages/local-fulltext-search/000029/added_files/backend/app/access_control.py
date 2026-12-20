"""接続元の制限（自分の PC と Tailscale だけ）と、危険な操作のトークン

gantt_react_myao・excalidraw_myao9494・file_manager・Local-fulltext-search で同じファイルを使う
（myao-patch-bridge は security.py に同じ考え方で入れている）。直すときは 4 つとも同じに直す。

待ち受けは開けたまま（他の PC から Tailscale で使う）、相手を絞る:

1. 接続元の IP: 既定は 127.0.0.1・::1 と Tailscale（100.64.0.0/10・fd7a:115c:a1e0::/48）だけ。
   PC ごとの設定ファイル access.local.json（リポジトリの直下。Git に入れない。例は access.example.json）の
   allowedClients で置き換えられる（"192.168.1.0/24" のように範囲でも書ける）。
   この PC 自身の IP（LAN の IP など。自分の PC から自分の IP で開いたとき）は設定にかかわらず許可する
2. Host ヘッダー（DNS リバインディング対策。悪いサイトの名前を 127.0.0.1 に向けて、ブラウザに同じサイトと思わせる手口）:
   localhost・IP アドレス・*.ts.net（Tailscale の MagicDNS）・この PC のホスト名と、設定の extraHosts だけ
3. ブラウザの Origin（CORS と、書き込みのリクエスト・WebSocket）: 同じオリジンか、
   ホストが localhost・allowedClients の中の IP・*.ts.net・この PC のホスト名のもの（ポートは問わない）と、
   設定の extraOrigins（例: "app://obsidian.md"）だけ。Origin の無いリクエスト（curl・ほかのアプリのサーバー）は IP で絞る
4. 危険な操作（コマンドの実行・ターミナル・ファイルの起動・削除）: さらにトークンを求める（SessionToken）。
   トークンは GET /api/session で、同じオリジンの画面だけが受け取れる（ほかのオリジンからは 403。CORS でも読めない）

設定ファイルは書き換えると次のリクエストから効く（再起動は要らない）。読めない・形が違うときは既定（いちばん狭い）を使う。
"""
from __future__ import annotations

import ipaddress
import json
import logging
import os
import secrets
import socket
import threading
import time
from dataclasses import dataclass, field
from functools import lru_cache
from pathlib import Path
from typing import Any, Iterable
from urllib.parse import urlsplit

from starlette.middleware.cors import CORSMiddleware

logger = logging.getLogger(__name__)

CONFIG_NAME = "access.local.json"
# テストで設定ファイルの場所を差し替える
CONFIG_ENV = "MYAO_ACCESS_FILE"
DEFAULT_CLIENTS = ("127.0.0.1", "::1", "100.64.0.0/10", "fd7a:115c:a1e0::/48")
TOKEN_HEADER = "X-Session-Token"
TOKEN_QUERY = "token"
UNSAFE_METHODS = frozenset({"POST", "PUT", "PATCH", "DELETE"})
# Starlette の TestClient が名乗る接続元・Host（本物の接続は必ず IP になる）
_TEST_NAMES = frozenset({"testclient", "testserver"})

IPNetwork = ipaddress.IPv4Network | ipaddress.IPv6Network


class AccessConfigError(ValueError):
    pass


def _networks(values: Iterable[Any]) -> tuple[IPNetwork, ...]:
    found = []
    for value in values:
        try:
            found.append(ipaddress.ip_network(str(value).strip(), strict=False))
        except ValueError as exc:
            raise AccessConfigError(f"allowedClients の「{value}」は IP アドレスか範囲（例: 100.64.0.0/10）ではありません") from exc
    return tuple(found)


def _strings(values: Any, name: str) -> frozenset[str]:
    if values is None:
        return frozenset()
    if not isinstance(values, list) or not all(isinstance(v, str) for v in values):
        raise AccessConfigError(f"{name} は文字列の一覧にしてください")
    return frozenset(v.strip().rstrip("/").lower() for v in values if v.strip())


@lru_cache(maxsize=1)
def _machine_names() -> frozenset[str]:
    names: set[str] = set()
    try:
        hostname = socket.gethostname()
        if hostname:
            short = hostname.split(".")[0]
            names.update({hostname, short, f"{short}.local"})
        fqdn = socket.getfqdn()
        if fqdn:
            names.add(fqdn)
    except OSError:
        pass
    return frozenset(name.lower() for name in names if name)


def _ip(value: str) -> ipaddress.IPv4Address | ipaddress.IPv6Address | None:
    try:
        address = ipaddress.ip_address(value.strip().strip("[]").split("%", 1)[0])
    except ValueError:
        return None
    mapped = getattr(address, "ipv4_mapped", None)  # IPv6 で受けた IPv4（::ffff:127.0.0.1）
    return mapped or address


_OWN_TTL = 60.0  # IP は DHCP・VPN でかわるので、ときどき調べ直す
_own_cache: tuple[float, frozenset] = (0.0, frozenset())


def _own_addresses() -> frozenset:
    """この PC 自身の IP アドレス（ホスト名の解決と、外へ向かうときに使う IP）。パケットは送らない"""
    global _own_cache
    now = time.monotonic()
    if now - _own_cache[0] < _OWN_TTL:
        return _own_cache[1]
    found: set = set()
    try:
        for info in socket.getaddrinfo(socket.gethostname(), None):
            address = _ip(str(info[4][0]))
            if address is not None:
                found.add(address)
    except OSError:
        pass
    for family, target in ((socket.AF_INET, "192.0.2.1"), (socket.AF_INET6, "2001:db8::1")):
        try:
            with socket.socket(family, socket.SOCK_DGRAM) as probe:
                probe.connect((target, 9))  # UDP の connect は経路を選ぶだけで送らない
                address = _ip(str(probe.getsockname()[0]))
                if address is not None and not address.is_unspecified:
                    found.add(address)
        except OSError:
            pass
    _own_cache = (now, frozenset(found))
    return _own_cache[1]


def _host_only(host_header: str) -> str:
    """Host ヘッダー・URL のホスト部分（ポートを外す。IPv6 は [] を外す）"""
    value = host_header.strip().lower()
    if value.startswith("["):
        return value[1:].split("]", 1)[0]
    if value.count(":") == 1:
        value = value.split(":", 1)[0]
    return value.rstrip(".")


@dataclass(frozen=True)
class AccessPolicy:
    clients: tuple[IPNetwork, ...] = field(default_factory=lambda: _networks(DEFAULT_CLIENTS))
    extra_origins: frozenset[str] = frozenset()
    extra_hosts: frozenset[str] = frozenset()
    source: str = "既定"

    def client_allowed(self, client_host: str | None) -> bool:
        if not client_host:
            return False
        if client_host in _TEST_NAMES:
            return True
        address = _ip(client_host)
        return address is not None and self._address_allowed(address)

    def _address_allowed(self, address) -> bool:
        return any(address in network for network in self.clients) or address in _own_addresses()

    def _known_name(self, host: str) -> bool:
        return (
            host in ("localhost", *_TEST_NAMES)
            or host.endswith(".localhost")
            or host.endswith(".ts.net")
            or host in _machine_names()
            or host in self.extra_hosts
        )

    def host_allowed(self, host_header: str | None) -> bool:
        if not host_header:
            return True  # HTTP/1.0 など。ブラウザは必ず Host を送るので、リバインディングの道にはならない
        host = _host_only(host_header)
        return _ip(host) is not None or self._known_name(host)

    def origin_allowed(self, origin: str | None, host_header: str | None = None) -> bool:
        if not origin or origin == "null":
            return False
        normalized = origin.strip().rstrip("/").lower()
        if normalized in self.extra_origins:
            return True
        parts = urlsplit(normalized)
        if parts.scheme not in ("http", "https") or not parts.netloc:
            return False
        if host_header and parts.netloc == host_header.strip().lower():
            return True  # 同じオリジン
        host = _host_only(parts.netloc)
        address = _ip(host)
        if address is not None:
            return self._address_allowed(address)
        return self._known_name(host)


def config_path(default: Path) -> Path:
    override = os.environ.get(CONFIG_ENV, "").strip()
    return Path(override) if override else default


def load_policy(path: Path) -> AccessPolicy:
    """設定ファイルを読む。無ければ既定。壊れていれば AccessConfigError"""
    if not path.exists():
        return AccessPolicy()
    try:
        data = json.loads(path.read_text(encoding="utf-8"))
    except (OSError, ValueError) as exc:
        raise AccessConfigError(f"{path.name} を JSON として読めません: {exc}") from exc
    if not isinstance(data, dict):
        raise AccessConfigError(f"{path.name} は {{...}} の形にしてください")
    clients = data.get("allowedClients")
    if clients is not None and (not isinstance(clients, list) or not clients):
        raise AccessConfigError("allowedClients は IP アドレス・範囲の一覧にしてください（空にはできません）")
    return AccessPolicy(
        clients=_networks(clients) if clients is not None else _networks(DEFAULT_CLIENTS),
        extra_origins=_strings(data.get("extraOrigins"), "extraOrigins"),
        extra_hosts=_strings(data.get("extraHosts"), "extraHosts"),
        source=str(path),
    )


class PolicyStore:
    """設定ファイルを、変わったときだけ読み直す。読めなければ既定（いちばん狭い）を使い、理由をログに出す"""

    def __init__(self, default_path: Path):
        self.default_path = default_path
        self._lock = threading.Lock()
        self._key: tuple[str, float | None] | None = None
        self._policy = AccessPolicy()

    def current(self) -> AccessPolicy:
        path = config_path(self.default_path)
        try:
            mtime: float | None = path.stat().st_mtime
        except OSError:
            mtime = None
        key = (str(path), mtime)
        with self._lock:
            if key != self._key:
                try:
                    self._policy = load_policy(path)
                except AccessConfigError as exc:
                    logger.warning("接続元の設定を読めないので、既定（この PC と Tailscale だけ）にします: %s", exc)
                    self._policy = AccessPolicy()
                self._key = key
            return self._policy


def _header(scope, name: bytes) -> str | None:
    for key, value in scope.get("headers") or []:
        if key == name:
            return value.decode("latin-1")
    return None


class AccessMiddleware:
    """接続元・Host・Origin を確かめる ASGI ミドルウェア（いちばん外側に置く）"""

    def __init__(self, app, store: PolicyStore):
        self.app = app
        self.store = store

    async def __call__(self, scope, receive, send):
        if scope["type"] not in ("http", "websocket"):
            await self.app(scope, receive, send)
            return
        policy = self.store.current()
        client = (scope.get("client") or ("", 0))[0]
        host = _header(scope, b"host")
        origin = _header(scope, b"origin")
        reason = None
        if not policy.client_allowed(client):
            reason = f"この接続元（{client}）からは使えません。許可する接続元は {CONFIG_NAME} の allowedClients で決めます"
        elif not policy.host_allowed(host):
            reason = f"このホスト名（{host}）では使えません。使うなら {CONFIG_NAME} の extraHosts に足してください"
        elif origin and (scope["type"] == "websocket" or scope.get("method") in UNSAFE_METHODS) and not policy.origin_allowed(origin, host):
            reason = f"このページ（{origin}）からは操作できません。使うなら {CONFIG_NAME} の extraOrigins に足してください"
        if reason is None:
            await self.app(scope, receive, send)
            return
        if scope["type"] == "websocket":
            await send({"type": "websocket.close", "code": 1008, "reason": reason[:120]})
            return
        body = json.dumps({"detail": reason}, ensure_ascii=False).encode("utf-8")
        await send({"type": "http.response.start", "status": 403, "headers": [
            (b"content-type", b"application/json; charset=utf-8"), (b"content-length", str(len(body)).encode()),
        ]})
        await send({"type": "http.response.body", "body": body})


class PolicyCORSMiddleware(CORSMiddleware):
    """CORS を全許可ではなく、設定（AccessPolicy.origin_allowed）で許可したオリジンだけにする"""

    def __init__(self, app, store: PolicyStore, **kwargs):
        kwargs.pop("allow_origins", None)
        kwargs.pop("allow_origin_regex", None)
        super().__init__(app, allow_origins=[], **kwargs)
        self.store = store

    def is_allowed_origin(self, origin: str) -> bool:
        return self.store.current().origin_allowed(origin)


class SessionToken:
    """起動ごとに作るトークン。危険な操作は、これをヘッダー（X-Session-Token）か、WebSocket ではクエリ（?token=）に付ける"""

    def __init__(self, value: str | None = None):
        self.value = value or secrets.token_urlsafe(32)

    def matches(self, candidate: str | None) -> bool:
        return bool(candidate) and secrets.compare_digest(str(candidate), self.value)

    def handed_out_to(self, origin: str | None, host: str | None) -> bool:
        """GET /api/session に答えてよいか（同じオリジンの画面か、ブラウザ以外だけ）"""
        if not origin:
            return True
        parts = urlsplit(origin.strip().lower())
        return bool(host) and parts.netloc == host.strip().lower()
