"""
Windows の証明書ストアの証明書（社内の CA など）を、requests で使える PEM ファイルにまとめる。

ブラウザーや urllib（ssl.create_default_context）は Windows の証明書ストアを信頼するが、requests は certifi の
証明書しか見ない。Windows 認証（requests）で通信するときも、社内の CA の HTTPS を確かめられるよう、
ストアの CA・ROOT のうちサーバー認証に使えるもの（CPython の load_default_certs と同じ条件）を certifi に足した
PEM ファイルを作り、requests の verify に渡す。

- Windows 以外（ssl.enum_certificates が無い）や、ストアに使える証明書が無いときは None（certifi だけで確かめる）
- 読めない証明書は飛ばす。ファイル名は中身のハッシュにするので、同時に起動しても書き合わない
"""
from __future__ import annotations

import functools
import hashlib
import os
import ssl
import tempfile
from pathlib import Path
from typing import Any, Callable

SERVER_AUTH_OID = "1.3.6.1.5.5.7.3.1"
STORES = ("CA", "ROOT")


def store_pems(enum: Callable[[str], Any] | None = None) -> list[str]:
    """Windows の証明書ストアの、サーバー認証に使える証明書（PEM）。Windows 以外は空。"""
    enum = enum or getattr(ssl, "enum_certificates", None)
    if enum is None:
        return []
    checker = ssl.SSLContext(ssl.PROTOCOL_TLS_CLIENT)
    pems: list[str] = []
    seen: set[bytes] = set()
    for store in STORES:
        try:
            items = enum(store)
        except OSError:
            continue
        for der, encoding, trust in items:
            if encoding != "x509_asn" or der in seen:
                continue
            if not (trust is True or SERVER_AUTH_OID in trust):
                continue
            try:
                checker.load_verify_locations(cadata=der)
            except (ssl.SSLError, ValueError):
                continue
            seen.add(der)
            pems.append(ssl.DER_cert_to_PEM_cert(der))
    return pems


def _certifi_text() -> str:
    try:
        import certifi

        return Path(certifi.where()).read_text(encoding="utf-8")
    except (ImportError, OSError):
        return ""


def build_bundle(name: str, directory: str | Path | None = None, enum: Callable[[str], Any] | None = None) -> str | None:
    """certifi と Windows の証明書ストアをまとめた PEM ファイルのパス。足すものが無ければ None。"""
    pems = store_pems(enum)
    if not pems:
        return None
    text = _certifi_text().rstrip("\n") + "\n" + "".join(pems)
    digest = hashlib.sha256(text.encode("utf-8")).hexdigest()[:16]
    target = Path(directory or tempfile.gettempdir()) / f"{name}-ca-{digest}.pem"
    if target.is_file():
        return str(target)
    try:
        temp = target.with_name(f"{target.name}.{os.getpid()}.tmp")
        temp.write_text(text, encoding="utf-8")
        os.replace(temp, target)
    except OSError:
        return str(target) if target.is_file() else None
    return str(target)


@functools.lru_cache(maxsize=None)
def system_bundle(name: str) -> str | None:
    """プロセスの中で 1 回だけ作る build_bundle。"""
    return build_bundle(name)
