"""
Git差分API（HEAD と作業ツリーの比較、テキストの編集・保存・1行復元）。
folder には、フォルダー・Markdown（ノートとリンク先）・それ以外のファイル1つ（そのファイルだけ）を渡せる。
GET /api/git/path は、そのどれでも、変更の一覧と人が開く画面の URL（/?git_path=...）を返す（ファイルマネージャー・ハーネス用）。
POST /api/git/images, /api/git/files, /api/git/markdown（GETも可）, /api/git/path（GET）, /api/git/item,
/api/git/text-diff, /api/git/save-text, /api/git/revert-line, /api/git/diff, /api/git/commit,
/api/git/cad-view/diff（ブラウザーが描いたMarkdown内の3D表示の画像どうしを比べる）,
/api/git/history（1ファイルのコミットごとの履歴）,
/api/git/discard（一覧の1ファイルの変更を破棄。HEAD にないファイルはごみ箱へ）, /api/git/open-file（既定のアプリで開く）

Markdown を起点にするときは、任意項目 include_links（既定 true）でリンク先のファイルも含めるかを選ぶ。
false ならそのノートだけ（ノート内の Excalidraw図・3D表示のサブ項目は残る）。一覧・コミット・GET で同じ範囲にする。

ファイルの履歴: /api/git/item・/api/git/diff（3D・3D表示のジョブも）は任意項目 old_rev（変更前の版。既定 HEAD）と
new_rev（変更後の版。既定は作業ツリー）を受け付け、過去のコミットどうしも同じ表示で比べられる。
"""

from __future__ import annotations

import json
from pathlib import Path
from urllib.parse import quote

from fastapi import APIRouter, File, Form, HTTPException, Request, UploadFile
from fastapi.responses import JSONResponse

from ..desktop_actions import open_with_default_app
from ..diff_pipeline import build_diff_response, git_preview_payload, parse_anchor_region, read_upload_or_413
from ..file_utils import encode_like_original, read_file_limited, write_bytes_atomically
from ..git_repo import (
    MAX_COMMIT_MESSAGE_CHARS,
    MAX_HISTORY_COMMITS,
    annotate_history_markdown,
    changed_files,
    commit_paths,
    discard_changes,
    file_history,
    changed_image_files,
    git_file_kind,
    git_repo_root,
    git_show,
    payload_folder,
    payload_git_scope,
    payload_git_target,
    payload_revisions,
    push_current_branch,
    read_revision_file,
    revision_label,
    safe_git_path,
    text_extensions_from_payload,
)
from ..image_io import MAX_UPLOAD_BYTES, extract_excalidraw_json
from ..markdown_links import related_paths_for_markdown
from ..models import DiffResponse
from ..text_diff import (
    EXCALIDRAW_PLUGIN_MARKER_RE,
    MAX_TEXT_BYTES,
    build_markdown_text_diff_rows,
    is_document_text,
    is_markdown_path,
    decode_git_text,
)

router = APIRouter()


def _single_file_rel_path(repo: Path, single_file: str, text_extensions: set[str] | None) -> str:
    """ファイル1つの指定を、リポジトリからの相対パスにする。対象拡張子に無ければ、設定で足すよう案内する。"""
    try:
        rel_path = Path(single_file).relative_to(repo).as_posix()
    except ValueError as exc:
        raise HTTPException(status_code=422, detail="ファイルがリポジトリの外にあります") from exc
    if text_extensions is not None and git_file_kind(rel_path, text_extensions) is None:
        suffix = Path(rel_path).suffix.lower() or "(拡張子なし)"
        raise HTTPException(
            status_code=422,
            detail=f"この拡張子（{suffix}）は、Git差分の対象拡張子に入っていません。右上の設定メニューの「Git差分（対象拡張子）」で足してください",
        )
    return rel_path


def include_links_from_payload(payload: dict) -> bool:
    """Markdown のリンク先も含めるか（既定 true。false のときだけ含めない）。"""
    return payload.get("include_links") is not False


def markdown_scope_paths(repo: Path, source_markdown: str, include_links: bool) -> set[str]:
    """Markdown 起点の一覧に入れるパス。リンク先を含めないときは、ノート自身だけ。"""
    if include_links:
        return related_paths_for_markdown(repo, source_markdown)
    try:
        return {Path(source_markdown).resolve().relative_to(repo).as_posix()}
    except ValueError as exc:
        raise HTTPException(status_code=422, detail="MarkdownファイルはGitリポジトリの中にある必要があります") from exc


def changed_files_for_payload(payload: dict) -> tuple[Path, Path, str | None, str | None, set[str], list[dict]]:
    """folder の指定（フォルダー・Markdown・ファイル1つ）から、変更の一覧を作る。一覧・コミット・GET で同じ範囲にする。"""
    folder, source_markdown, single_file = payload_git_target(payload)
    repo = git_repo_root(folder)
    text_extensions = text_extensions_from_payload(payload)
    if source_markdown:
        paths = markdown_scope_paths(repo, source_markdown, include_links_from_payload(payload))
        files = changed_files(repo, repo, text_extensions, specific_paths=paths)
    elif single_file:
        files = changed_files(repo, repo, text_extensions, specific_paths=[_single_file_rel_path(repo, single_file, text_extensions)])
    else:
        files = changed_files(repo, folder, text_extensions)
    return folder, repo, source_markdown, single_file, text_extensions, files


def _ignore_format(payload: dict, rel_path: str) -> bool:
    """Markdown の書式だけの違い（空白・空行・箇条書き記号など）を無視するか。Markdown 以外は常に厳密に比べる。"""
    return bool(payload.get("ignore_format")) and is_markdown_path(rel_path)


@router.post("/api/git/images")
def git_images(payload: dict) -> JSONResponse:
    folder, source_markdown, single_file = payload_git_target(payload)
    repo = git_repo_root(folder)
    if source_markdown:
        related_paths = markdown_scope_paths(repo, source_markdown, include_links_from_payload(payload))
        files = changed_image_files(repo, repo, specific_paths=related_paths)
    elif single_file:
        files = changed_image_files(repo, repo, specific_paths=[_single_file_rel_path(repo, single_file, None)])
    else:
        files = changed_image_files(repo, folder)
    return JSONResponse(
        {
            "folder": str(folder),
            "repo_root": str(repo),
            "source_markdown": source_markdown,
            "files": files,
        }
    )


@router.post("/api/git/files")
def git_files(payload: dict) -> JSONResponse:
    folder, repo, source_markdown, single_file, text_extensions, files = changed_files_for_payload(payload)
    return JSONResponse(
        {
            "folder": str(folder),
            "repo_root": str(repo),
            "text_extensions": sorted(text_extensions),
            "source_markdown": source_markdown,
            "single_file": single_file,
            "include_links": include_links_from_payload(payload),
            "files": files,
        }
    )


@router.post("/api/git/history")
def git_history(payload: dict) -> JSONResponse:
    """1ファイルのコミットごとの履歴（古い順）。各段は「直前のコミット → そのコミット」の比較。

    変更一覧のファイル（path と、リネーム中なら HEAD 側の head_path）を受け取り、HEAD 側のパスから
    名前の変更もたどる。作業ツリーの変更（HEAD → 作業ツリー）は含めない（画面が一覧の項目から足す）。
    Markdown は、各コミットでの埋め込みExcalidraw図・3D表示の一覧も付ける。
    """
    folder = payload_folder(payload)
    repo = git_repo_root(folder)
    path = str(payload.get("head_path") or payload.get("path") or "")
    if not path:
        raise HTTPException(status_code=422, detail="path is required")
    rel_path = safe_git_path(repo, path, restrict_to_images=False)
    commits = file_history(repo, rel_path) if payload.get("has_head", True) else []
    if git_file_kind(rel_path, text_extensions_from_payload(payload)) == "text":
        annotate_history_markdown(repo, commits)
    return JSONResponse({"path": rel_path, "repo_root": str(repo), "commits": commits, "limit": MAX_HISTORY_COMMITS})


@router.get("/api/git/path")
def git_path_diff(request: Request, path: str = "", include_links: bool = True) -> JSONResponse:
    """フォルダー・Markdown・ファイル1つの Git の変更一覧と、人が開く画面の URL（読み取りだけ）。

    ファイルマネージャーの「差分を表示」とハーネスの LLM が、パスだけで差分の画面を開くために使う。
    対象拡張子は、画面の設定ではなく既定のもの（text_extensions で上書きできるのは POST /api/git/files）。
    """
    raw = path.strip()
    if not raw:
        raise HTTPException(status_code=422, detail="path を指定してください")
    folder, repo, source_markdown, single_file, text_extensions, files = changed_files_for_payload(
        {"folder": raw, "include_links": include_links}
    )
    return JSONResponse(
        {
            "path": raw,
            "include_links": include_links,
            "folder": str(folder),
            "repo_root": str(repo),
            "source_markdown": source_markdown,
            "single_file": single_file,
            "text_extensions": sorted(text_extensions),
            "files": files,
            "diff_url": f"{str(request.base_url).rstrip('/')}/?git_path={quote(raw, safe='')}",
        }
    )


@router.post("/api/git/commit")
def git_commit(payload: dict) -> JSONResponse:
    """画面の変更一覧で選んだファイルだけをコミットし、希望があればpushする。

    一覧（/api/git/files）と同じ範囲を再計算し、その中にあるパスだけを受け付ける。
    一覧にないファイルは、リクエストに含まれていてもコミットしない。
    コミットが成功したあとのpush失敗は、コミットを取り消さず `push_error` で返す。
    """
    message = str(payload.get("message") or "").strip()
    if not message:
        raise HTTPException(status_code=422, detail="コミットメッセージを入力してください")
    if len(message) > MAX_COMMIT_MESSAGE_CHARS:
        raise HTTPException(status_code=422, detail="コミットメッセージが長すぎます")
    requested = payload.get("paths")
    if not isinstance(requested, list) or not requested or not all(isinstance(item, str) for item in requested):
        raise HTTPException(status_code=422, detail="コミットするファイルを選択してください")

    _, repo, _, _, _, files = changed_files_for_payload(payload)
    listed = {item["path"]: item for item in files}
    unknown = [path for path in requested if path not in listed]
    if unknown:
        raise HTTPException(status_code=409, detail=f"変更一覧にないファイルは含められません。再読み込みしてください: {unknown[0]}")

    # リネーム・拡張子変換は、旧パスの削除と新パスの追加を同じコミットに入れる。
    paths: list[str] = []
    for path in dict.fromkeys(requested):
        item = listed[path]
        for candidate in (item["path"], item["head_path"]):
            if candidate not in paths:
                paths.append(safe_git_path(repo, candidate, restrict_to_images=False))

    commit_id = commit_paths(repo, paths, message)
    response: dict = {"commit": commit_id, "paths": paths, "pushed": False, "push_error": None, "push_output": ""}
    if bool(payload.get("push", False)):
        try:
            response["push_output"] = push_current_branch(repo)
            response["pushed"] = True
        except HTTPException as exc:
            response["push_error"] = str(exc.detail)
    return JSONResponse(response)


def _listed_file(payload: dict) -> tuple[Path, dict]:
    """リクエストの path が、画面の変更一覧（/api/git/files と同じ範囲）にあるときだけ、その項目を返す。"""
    requested = payload.get("path")
    if not isinstance(requested, str) or not requested:
        raise HTTPException(status_code=422, detail="ファイルを指定してください")
    _, repo, _, _, _, files = changed_files_for_payload(payload)
    for item in files:
        if item["path"] == requested:
            return repo, item
    raise HTTPException(status_code=409, detail=f"変更一覧にないファイルです。再読み込みしてください: {requested}")


@router.post("/api/git/discard")
def git_discard(payload: dict) -> JSONResponse:
    """一覧の1ファイルの変更を破棄して HEAD に戻す。HEAD にないファイルはごみ箱へ移す。"""
    repo, item = _listed_file(payload)
    return JSONResponse({"path": item["path"], **discard_changes(repo, item)})


@router.post("/api/git/open-file")
def git_open_file(payload: dict, request: Request) -> JSONResponse:
    """一覧の1ファイルを、サーバーを動かしている PC の既定のアプリで開く（手元からの呼び出しだけ）。"""
    client = request.client.host if request.client else ""
    if client not in {"127.0.0.1", "::1", "localhost", "testclient"}:
        raise HTTPException(status_code=403, detail="ファイルを開けるのは、サーバーを動かしている PC からだけです")
    repo, item = _listed_file(payload)
    if not item["has_current"]:
        raise HTTPException(status_code=409, detail="作業ツリーにないファイルは開けません")
    target = repo / safe_git_path(repo, item["path"], restrict_to_images=False)
    open_with_default_app(target)
    return JSONResponse({"path": item["path"], "opened": True})


@router.post("/api/git/markdown")
def git_markdown_diff(payload: dict, request: Request) -> JSONResponse:
    """Create a deep link for an Obsidian Markdown-rooted Git diff.

    Obsidian integrations can call this endpoint with the active note path,
    then open ``diff_url``. The web UI consumes the same path and loads the
    Markdown diff plus all changed files reachable from its links.
    """
    raw_markdown = str(
        payload.get("markdown_path")
        or payload.get("markdown_file")
        or payload.get("path")
        or payload.get("folder")
        or ""
    ).strip()
    if not raw_markdown:
        raise HTTPException(status_code=422, detail="markdown_path is required")
    folder, source_markdown = payload_git_scope({"folder": raw_markdown})
    if not source_markdown:
        raise HTTPException(status_code=422, detail="markdown_path must point to a Markdown file")
    repo = git_repo_root(folder)
    text_extensions = text_extensions_from_payload(payload)
    include_links = include_links_from_payload(payload)
    related_paths = markdown_scope_paths(repo, source_markdown, include_links)
    files = changed_files(repo, repo, text_extensions, specific_paths=related_paths)
    return JSONResponse(
        {
            "folder": str(folder),
            "repo_root": str(repo),
            "source_markdown": source_markdown,
            "include_links": include_links,
            "text_extensions": sorted(text_extensions),
            "files": files,
            "diff_url": f"{str(request.base_url).rstrip('/')}/?markdown_path={quote(source_markdown, safe='')}",
        }
    )


@router.get("/api/git/markdown")
def get_git_markdown_diff(
    request: Request, path: str | None = None, markdown_path: str | None = None, include_links: bool = True
) -> JSONResponse:
    """GET convenience form for integrations that only have a note path."""
    return git_markdown_diff({"markdown_path": markdown_path or path or "", "include_links": include_links}, request)


@router.post("/api/git/item")
def git_item(payload: dict) -> JSONResponse:
    folder = payload_folder(payload)
    repo = git_repo_root(folder)
    path = str(payload.get("path") or "")
    if not path:
        raise HTTPException(status_code=422, detail="path is required")
    rel_path = safe_git_path(repo, path, restrict_to_images=False)
    head_path = str(payload.get("head_path") or path)
    head_rel_path = safe_git_path(repo, head_path, restrict_to_images=False)
    text_extensions = text_extensions_from_payload(payload)
    kind = git_file_kind(rel_path, text_extensions)
    if kind is None:
        raise HTTPException(status_code=422, detail="この拡張子はGit対象に設定されていません")

    has_head = bool(payload.get("has_head", True))
    has_current = bool(payload.get("has_current", True))
    old_rev, new_rev = payload_revisions(payload)
    max_bytes = MAX_UPLOAD_BYTES if kind in ("image", "3d") else MAX_TEXT_BYTES
    previous = git_show(repo, head_rel_path, max_bytes=max_bytes, rev=old_rev) if has_head else None
    current = read_revision_file(repo, rel_path, new_rev, max_bytes) if has_current else None

    response: dict = {"path": rel_path, "head_path": head_rel_path, "kind": kind}
    if kind == "image":
        response["image_head"] = git_preview_payload(head_rel_path, previous) if previous is not None else None
        response["image_current"] = git_preview_payload(rel_path, current) if current is not None else None
    elif kind == "3d":
        response["step_available"] = True
        response["has_head"] = has_head and previous is not None
        response["has_current"] = has_current and current is not None
    else:
        old_text, old_encoding = decode_git_text(previous) if previous is not None else ("", None)
        new_text, new_encoding = decode_git_text(current) if current is not None else ("", None)
        response.update({
            "encoding_head": old_encoding,
            "encoding_current": new_encoding,
            "rows": build_markdown_text_diff_rows(old_text, new_text, ignore_format=_ignore_format(payload, rel_path), path=rel_path),
            # 行の中の強調を文書向け・コード向けのどちらで作ったか（画面に表示する）
            "diff_style": "document" if is_document_text(rel_path, new_text or old_text) else "code",
        })
        if payload.get("include_text", True):
            response.update({"text_head": old_text, "text_current": new_text})
    return JSONResponse(response)


@router.post("/api/git/text-diff")
def git_text_diff(payload: dict) -> JSONResponse:
    """Build a preview diff for an edited working-tree text value."""
    folder = payload_folder(payload)
    repo = git_repo_root(folder)
    rel_path = safe_git_path(repo, str(payload.get("path") or ""), restrict_to_images=False)
    head_rel_path = safe_git_path(repo, str(payload.get("head_path") or rel_path), restrict_to_images=False)
    text_extensions = text_extensions_from_payload(payload)
    if git_file_kind(rel_path, text_extensions) != "text":
        raise HTTPException(status_code=422, detail="Git対象の拡張子のファイルだけ表示できます")
    has_head = bool(payload.get("has_head", True))
    previous = git_show(repo, head_rel_path, max_bytes=MAX_TEXT_BYTES) if has_head else None
    old_text, _ = decode_git_text(previous) if previous is not None else ("", "utf-8")
    new_text = str(payload.get("text") or "")
    return JSONResponse({"path": rel_path, "rows": build_markdown_text_diff_rows(old_text, new_text, ignore_format=_ignore_format(payload, rel_path), path=rel_path), "text_current": new_text})


@router.post("/api/git/save-text")
def save_git_text(payload: dict) -> JSONResponse:
    """Save an edited text draft back to the working-tree file."""
    folder = payload_folder(payload)
    repo = git_repo_root(folder)
    rel_path = safe_git_path(repo, str(payload.get("path") or ""), restrict_to_images=False)
    head_rel_path = safe_git_path(repo, str(payload.get("head_path") or rel_path), restrict_to_images=False)
    text_extensions = text_extensions_from_payload(payload)
    if git_file_kind(rel_path, text_extensions) != "text":
        raise HTTPException(status_code=422, detail="Git対象の拡張子のファイルだけ保存できます")
    current_path = repo / rel_path
    if not current_path.is_file():
        raise HTTPException(status_code=404, detail=f"ファイルが見つかりません: {rel_path}")

    current_bytes = read_file_limited(current_path, MAX_TEXT_BYTES, rel_path)
    current_text, current_encoding = decode_git_text(current_bytes)
    normalized_current_text = current_text.replace("\r\n", "\n").replace("\r", "\n")
    base_text = payload.get("base_text")
    if isinstance(base_text, str) and normalized_current_text != base_text:
        raise HTTPException(status_code=409, detail="ファイルが外部で変更されています。再読み込みしてから保存してください")
    edited_text = str(payload.get("text") or "")
    newline = "\r\n" if b"\r\n" in current_bytes else "\n"
    normalized_text = edited_text.replace("\r\n", "\n").replace("\r", "\n")
    serialized_text = normalized_text.replace("\n", newline)
    saved_bytes = encode_like_original(serialized_text, current_encoding, "Edited text")
    write_bytes_atomically(current_path, saved_bytes, "Could not save the working-tree file")

    old_bytes = git_show(repo, head_rel_path, max_bytes=MAX_TEXT_BYTES) if bool(payload.get("has_head", True)) else None
    old_text, _ = decode_git_text(old_bytes) if old_bytes is not None else ("", "utf-8")
    return JSONResponse(
        {
            "path": rel_path,
            "text_current": normalized_text,
            "rows": build_markdown_text_diff_rows(old_text, normalized_text, ignore_format=_ignore_format(payload, rel_path), path=rel_path),
            "encoding_current": current_encoding,
        }
    )


@router.post("/api/git/revert-line")
def git_revert_line(payload: dict) -> JSONResponse:
    """Restore one displayed working-tree diff row to its HEAD value."""
    folder = payload_folder(payload)
    repo = git_repo_root(folder)
    rel_path = safe_git_path(repo, str(payload.get("path") or ""), restrict_to_images=False)
    head_rel_path = safe_git_path(repo, str(payload.get("head_path") or rel_path), restrict_to_images=False)
    text_extensions = text_extensions_from_payload(payload)
    if git_file_kind(rel_path, text_extensions) != "text":
        raise HTTPException(status_code=422, detail="Git対象の拡張子のファイルだけ行を戻せます")
    current_path = repo / rel_path
    if not current_path.is_file():
        raise HTTPException(status_code=404, detail=f"ファイルが見つかりません: {rel_path}")

    old_text, _ = decode_git_text(git_show(repo, head_rel_path, max_bytes=MAX_TEXT_BYTES))
    current_bytes = read_file_limited(current_path, MAX_TEXT_BYTES, rel_path)
    new_text, current_encoding = decode_git_text(current_bytes)
    requested = payload.get("row")
    if not isinstance(requested, dict) or requested.get("kind") not in {"replace", "insert", "delete"}:
        raise HTTPException(status_code=422, detail="A changed diff row is required")
    requested_old_index = requested.get("old_index")
    requested_new_index = requested.get("new_index")
    if (
        not isinstance(requested_old_index, int)
        or isinstance(requested_old_index, bool)
        or not isinstance(requested_new_index, int)
        or isinstance(requested_new_index, bool)
    ):
        raise HTTPException(status_code=422, detail="Diff row indexes are required")

    candidates = [
        # 画面と同じ規則（書式を無視するか）で差分を作り直して照合する
        row for row in build_markdown_text_diff_rows(old_text, new_text, ignore_format=_ignore_format(payload, rel_path), path=rel_path)
        if row.get("kind") == requested.get("kind")
        and row.get("old") == requested.get("old")
        and row.get("new") == requested.get("new")
        and row.get("old_index") == requested_old_index
        and row.get("new_index") == requested_new_index
    ]
    if not candidates:
        raise HTTPException(status_code=409, detail="プレビューの後にファイルが変更されました。再読み込みしてやり直してください")
    row = candidates[0]
    lines = new_text.splitlines()
    index = int(row["new_index"])
    if row["kind"] == "insert":
        if index >= len(lines):
            raise HTTPException(status_code=409, detail="対象の行はすでにありません。再読み込みしてください")
        lines.pop(index)
    elif row["kind"] == "delete":
        lines.insert(min(index, len(lines)), str(row.get("old") or ""))
    else:
        if index >= len(lines):
            raise HTTPException(status_code=409, detail="対象の行はすでにありません。再読み込みしてください")
        lines[index] = str(row.get("old") or "")

    newline = "\r\n" if b"\r\n" in current_bytes else "\n"
    restored_text = newline.join(lines)
    if new_text.endswith(("\n", "\r")):
        restored_text += newline
    restored_bytes = encode_like_original(restored_text, current_encoding, "Restored text")
    write_bytes_atomically(current_path, restored_bytes, "Could not update the working-tree file")
    # text_current は改行をLFに正規化した復元後の全文。編集中でなければUIの本文もこれで更新できる。
    return JSONResponse(
        {
            "path": rel_path,
            "rows": build_markdown_text_diff_rows(old_text, restored_text, ignore_format=_ignore_format(payload, rel_path), path=rel_path),
            "text_current": restored_text.replace("\r\n", "\n").replace("\r", "\n"),
        }
    )


@router.post("/api/git/diff", response_model=DiffResponse)
def git_diff(payload: dict) -> DiffResponse:
    folder = payload_folder(payload)
    repo = git_repo_root(folder)
    path = str(payload.get("path") or "")
    if not path:
        raise HTTPException(status_code=422, detail="path is required")
    anchor = _anchor_regions(payload)
    old_rev, new_rev = payload_revisions(payload)
    subresource = str(payload.get("subresource") or "").strip().lower()
    if subresource == "excalidraw":
        rel_path = safe_git_path(repo, path, restrict_to_images=False)
        if not rel_path.lower().endswith(".md"):
            raise HTTPException(status_code=422, detail="Excalidraw subresource requires a Markdown file")
        head_path = str(payload.get("head_path") or path)
        head_rel_path = safe_git_path(repo, head_path, restrict_to_images=False)
        previous = git_show(repo, head_rel_path, max_bytes=MAX_TEXT_BYTES, rev=old_rev)
        current = read_revision_file(repo, rel_path, new_rev, MAX_TEXT_BYTES)
        return build_diff_response(
            filename_a=f"{revision_label(old_rev)}:{head_rel_path}.excalidraw",
            content_a=_embedded_excalidraw_json_bytes(previous),
            filename_b=f"{_new_side_name(rel_path, new_rev)}.excalidraw",
            content_b=_embedded_excalidraw_json_bytes(current),
            category=str(payload.get("category") or "図面"),
            diff_threshold=float(payload.get("diff_threshold") or 0.1),
            **anchor,
        )

    rel_path = safe_git_path(repo, path)
    head_path = str(payload.get("head_path") or path)
    head_rel_path = safe_git_path(repo, head_path)
    previous = git_show(repo, head_rel_path, max_bytes=MAX_UPLOAD_BYTES, rev=old_rev)
    current = read_revision_file(repo, rel_path, new_rev, MAX_UPLOAD_BYTES)
    return build_diff_response(
        filename_a=f"{revision_label(old_rev)}:{head_rel_path}",
        content_a=previous,
        filename_b=_new_side_name(rel_path, new_rev),
        content_b=current,
        category=str(payload.get("category") or "汎用"),
        diff_threshold=float(payload.get("diff_threshold") or 0.1),
        **anchor,
    )


@router.post("/api/git/cad-view/diff", response_model=DiffResponse)
def git_cad_view_diff(
    file_a: UploadFile = File(...),
    file_b: UploadFile = File(...),
    category: str = Form("図面"),
    diff_threshold: float = Form(0.1),
    anchor_region: str | None = Form(None),
    anchor_region_b: str | None = Form(None),
) -> DiffResponse:
    """Markdown内の3D表示を描いた2枚の画像を比べる。

    /api/diff と同じ処理だが、localhost からの呼び出しでも結果をブラウザーで開かない
    （Git差分の画面の中で表示するため）。
    """
    return build_diff_response(
        filename_a=file_a.filename or "a.png",
        content_a=read_upload_or_413(file_a),
        filename_b=file_b.filename or "b.png",
        content_b=read_upload_or_413(file_b),
        category=category,
        diff_threshold=diff_threshold,
        anchor_region=parse_anchor_region(anchor_region),
        anchor_region_b=parse_anchor_region(anchor_region_b, "anchor_region_b"),
    )


def _new_side_name(rel_path: str, new_rev: str | None) -> str:
    """変更後の側の表示名。作業ツリーはパスだけ、過去のコミットは「短いID:パス」。"""
    return rel_path if new_rev is None else f"{revision_label(new_rev)}:{rel_path}"


def _anchor_regions(payload: dict) -> dict:
    anchor = {}
    for field in ("anchor_region", "anchor_region_b"):
        value = payload.get(field)
        if value is None:
            continue
        if not isinstance(value, dict):
            raise HTTPException(status_code=422, detail=f"{field} must be an object")
        anchor[field] = value
    return anchor


def _embedded_excalidraw_json_bytes(content: bytes) -> bytes:
    """Extract a note's drawing as standalone JSON for the normal image pipeline."""
    text = content.decode("utf-8", errors="ignore")
    if not EXCALIDRAW_PLUGIN_MARKER_RE.search(text):
        return b'{"type":"excalidraw","elements":[],"appState":{}}'
    try:
        payload = extract_excalidraw_json(content)
    except Exception as exc:
        raise HTTPException(status_code=422, detail=f"Could not find Excalidraw JSON in Markdown: {exc}") from exc
    return json.dumps(payload, ensure_ascii=False).encode("utf-8")
