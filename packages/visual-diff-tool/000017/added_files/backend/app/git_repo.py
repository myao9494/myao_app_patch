"""
Gitリポジトリ操作（変更ファイル一覧・HEAD側Blobの取得・パス検証）。

Windowsではプロセス起動とファイル走査が桁違いに遅いため、次の方針で git の起動回数を減らしている。
- リポジトリルートは `.git` を親方向に探して判定し、見つからない場合だけ `rev-parse` を起動する
- HEAD側Blobは `cat-file blob` を1回だけ起動し、上限+1バイトで読み切りを打ち切る
- 複数Blobを読む処理は `cat-file --batch` の常駐1プロセス（GitBlobBatch）に集約する
- Git for Windows のランチャー `cmd\\git.exe` を避けて実体を直接起動する（VISUAL_DIFF_GIT_EXE で指定可）
- `--no-optional-locks` で読み取り時に index を書き換えない
"""

from __future__ import annotations

import os
import re
import shutil
import subprocess
import threading
from pathlib import Path

from fastapi import HTTPException

from .file_utils import read_file_limited
from .text_diff import EXCALIDRAW_PLUGIN_MARKER_RE

IMAGE_EXTENSIONS = {
    ".png",
    ".jpg",
    ".jpeg",
    ".webp",
    ".bmp",
    ".gif",
    ".tif",
    ".tiff",
    ".svg",
    ".pdf",
    ".excalidraw",
}
# 形式だけを変換しても見た目が同じ画像。ベクターやPDFは別物として扱い、自動で結びつけない。
RASTER_IMAGE_EXTENSIONS = {".png", ".jpg", ".jpeg", ".webp", ".bmp", ".gif", ".tif", ".tiff"}
STEP_EXTENSIONS = {".step", ".stp"}
EXCALIDRAW_MARKDOWN_SUFFIXES = (".excalidraw.md", "_excalidraw.md")
DEFAULT_TEXT_EXTENSIONS = {".md", ".txt", ".csv", ".json", ".yaml", ".yml"}
EXTENSION_RE = re.compile(r"^\.[a-z0-9][a-z0-9._+-]{0,15}$")
DUBIOUS_OWNERSHIP_RE = re.compile(r"detected dubious ownership in repository at '([^']+)'")
GIT_PATHSPEC_CHUNK_CHARS = 8_000


def payload_folder(payload: dict) -> Path:
    folder, _ = payload_git_scope(payload)
    return folder


def payload_git_scope(payload: dict) -> tuple[Path, str | None]:
    """folder の指定を (フォルダー, 起点の Markdown) にする。Markdown 以外のファイルは、親フォルダーとして扱う。"""
    folder, source_markdown, _ = payload_git_target(payload)
    return folder, source_markdown


def payload_git_target(payload: dict) -> tuple[Path, str | None, str | None]:
    """folder の指定を (フォルダー, 起点の Markdown, ファイル 1 つ) にする。

    - フォルダー: (そのフォルダー, None, None)
    - Markdown: (親フォルダー, Markdown のパス, None)。ノートとリンク先の変更を見る
    - それ以外のファイル: (親フォルダー, None, ファイルのパス)。そのファイルの変更だけを見る
      (ファイルマネージャーの「差分を表示」。その後の /api/git/item なども、同じパスのまま動く)
    """
    raw_folder = str(payload.get("folder") or "").strip()
    if not raw_folder:
        raise HTTPException(status_code=422, detail="フォルダーを指定してください")
    folder = Path(raw_folder).expanduser()
    try:
        folder = folder.resolve(strict=True)
    except FileNotFoundError as exc:
        raise HTTPException(status_code=404, detail="フォルダーまたはファイルが見つかりません") from exc
    if folder.is_dir():
        return folder, None, None
    if folder.is_file() and folder.suffix.lower() == ".md":
        return folder.parent, str(folder), None
    if folder.is_file():
        return folder.parent, None, str(folder)
    raise HTTPException(status_code=422, detail="フォルダーまたはファイルを指定してください")


def find_repo_root_from_filesystem(folder: Path) -> Path | None:
    """`.git` を親方向に探してリポジトリルートを求める（git起動なし）。

    すべてのGit系APIは冒頭で `rev-parse --show-toplevel` を起動していたため、
    Windowsでは毎回数百msを失っていた。通常のリポジトリ・worktree・submoduleは
    いずれも作業ツリー直下に `.git`（ディレクトリまたはファイル）を持つ。
    """
    if ".git" in folder.parts:
        return None
    for candidate in (folder, *folder.parents):
        try:
            if (candidate / ".git").exists():
                return candidate
        except OSError:
            return None
    return None


def git_repo_root(folder: Path) -> Path:
    fast_root = find_repo_root_from_filesystem(Path(folder))
    if fast_root is not None:
        return fast_root.resolve()
    try:
        completed = run_git_process(
            folder,
            ["rev-parse", "--show-toplevel"],
            check=True,
            capture_output=True,
            text=True,
            timeout=10,
        )
    except subprocess.CalledProcessError as exc:
        if _is_dubious_ownership_error(exc):
            safe_directory = _safe_directory_from_error(exc, folder)
            try:
                completed = run_git_process(
                    folder,
                    ["rev-parse", "--show-toplevel"],
                    check=True,
                    capture_output=True,
                    text=True,
                    timeout=10,
                    safe_directory=safe_directory,
                )
            except subprocess.CalledProcessError as retry_exc:
                raise HTTPException(status_code=422, detail=retry_exc.stderr.strip() or "指定フォルダはgitリポジトリではありません") from retry_exc
        else:
            raise HTTPException(status_code=422, detail="指定フォルダはgitリポジトリではありません") from exc
    except subprocess.TimeoutExpired as exc:
        raise HTTPException(status_code=504, detail="Gitリポジトリの確認がタイムアウトしました") from exc
    output = completed.stdout or ""
    if not output.strip():
        raise HTTPException(status_code=422, detail="Gitリポジトリではありません。git管理しているフォルダーを指定してください")
    return Path(output.strip()).resolve()


def changed_image_files(repo: Path, folder: Path, specific_paths: set[str] | list[str] | None = None) -> list[dict]:
    images = []
    for item in changed_files(repo, folder, set(), specific_paths=specific_paths):
        if item["kind"] != "image":
            continue
        comparable = item["diffable"]
        images.append(
            {
                **item,
                "comparable": comparable,
                "reason": None if comparable else "HEAD側または作業フォルダ側の画像がないため比較できません",
            }
        )
    return images


def changed_files(
    repo: Path,
    folder: Path,
    text_extensions: set[str],
    specific_paths: set[str] | list[str] | None = None,
) -> list[dict]:
    if specific_paths is not None:
        valid_paths = sorted(p for p in specific_paths if p)
        if not valid_paths:
            return []
        # Windows のコマンドライン長上限（約32,000文字）を超えないよう、パス指定を分割して実行する。
        output = "".join(
            git_output(["status", "--porcelain=v1", "-z", "--", *chunk], repo)
            for chunk in chunk_paths_by_length(valid_paths, GIT_PATHSPEC_CHUNK_CHARS)
        )
    else:
        output = git_output(["status", "--porcelain=v1", "-z", "--", str(folder)], repo)
    entries = [item for item in output.split("\0") if item]
    files = []
    i = 0
    while i < len(entries):
        entry = entries[i]
        status = entry[:2]
        path = entry[3:]
        head_path = path
        if status.startswith("R") or status.startswith("C"):
            i += 1
            if i < len(entries):
                head_path = entries[i]
        i += 1
        kind = git_file_kind(path, text_extensions)
        if kind is None:
            continue
        has_head = "?" not in status and "A" not in status
        has_current = "D" not in status
        if "?" in status:
            change_type = "untracked"
        elif "R" in status:
            change_type = "renamed"
        elif "C" in status:
            change_type = "copied"
        elif not has_head:
            change_type = "added"
        elif not has_current:
            change_type = "deleted"
        else:
            change_type = "modified"
        files.append(
            {
                "path": path,
                "head_path": head_path,
                "status": status.strip() or "M",
                "kind": kind,
                "change_type": change_type,
                "has_head": has_head,
                "has_current": has_current,
                "diffable": has_head and has_current,
                "comparable": True,
                "reason": None,
                "version": working_tree_version(repo, path, has_current=has_current),
                "embedded_excalidraw": has_embedded_excalidraw(
                    repo,
                    path,
                    head_path,
                    has_head=has_head,
                    has_current=has_current,
                )
                if kind == "text"
                else False,
                "cad_views": markdown_cad_views(repo, path, head_path, has_head=has_head, has_current=has_current)
                if kind == "text"
                else [],
            }
        )
    return pair_converted_images(files)


def working_tree_version(repo: Path, path: str, *, has_current: bool) -> str:
    """作業ツリーのファイルの版（大きさと更新時刻）。画面の「確認済み」を、確認したあとに変わったファイルで外すために使う。

    中身は読まない（一覧の取得を遅くしないため）。削除されたファイルは "deleted"、読めないときは "unknown"。
    """
    if not has_current:
        return "deleted"
    try:
        stat = (repo / path).stat()
    except OSError:
        return "unknown"
    return f"{stat.st_size}:{stat.st_mtime_ns}"


def pair_converted_images(files: list[dict]) -> list[dict]:
    """拡張子だけ変えて変換された画像を、リネームと同じ1件の変更にまとめる。

    `x.png` を `x.webp` へ変換すると内容が変わるためGitのリネーム検出に掛からず、
    削除と新規の2件に分かれて比較できない。同じフォルダー・同じ名前で削除と新規が
    1件ずつあるときだけ対応づける（複数あるとどれが元か決められないので触らない）。
    """
    deleted: dict[Path, list[dict]] = {}
    created: dict[Path, list[dict]] = {}
    for item in files:
        path = Path(item["path"])
        if item["kind"] != "image" or path.suffix.lower() not in RASTER_IMAGE_EXTENSIONS:
            continue
        if item["change_type"] == "deleted":
            deleted.setdefault(path.with_suffix(""), []).append(item)
        elif item["change_type"] in ("added", "untracked"):
            created.setdefault(path.with_suffix(""), []).append(item)

    merged_ids = set()
    for stem, old_items in deleted.items():
        new_items = created.get(stem, [])
        if len(old_items) != 1 or len(new_items) != 1:
            continue
        new_items[0].update(
            head_path=old_items[0]["path"],
            status="R",
            change_type="renamed",
            has_head=True,
            diffable=True,
        )
        merged_ids.add(id(old_items[0]))
    return [item for item in files if id(item) not in merged_ids]


def chunk_paths_by_length(paths: list[str], max_chars: int) -> list[list[str]]:
    chunks: list[list[str]] = []
    current: list[str] = []
    length = 0
    for path in paths:
        if current and length + len(path) + 1 > max_chars:
            chunks.append(current)
            current, length = [], 0
        current.append(path)
        length += len(path) + 1
    if current:
        chunks.append(current)
    return chunks


def safe_git_path(repo: Path, path: str, *, restrict_to_images: bool = True) -> str:
    rel = Path(path)
    if rel.is_absolute() or ".." in rel.parts:
        raise HTTPException(status_code=422, detail="path must be a repository-relative path")
    resolved = (repo / rel).resolve()
    if repo != resolved and repo not in resolved.parents:
        raise HTTPException(status_code=422, detail="path is outside repository")
    if restrict_to_images and not is_git_image_path(rel.as_posix()):
        raise HTTPException(status_code=422, detail="path is not a supported image file")
    return rel.as_posix()


def is_git_image_path(path: str) -> bool:
    lower_path = path.lower()
    return lower_path.endswith(EXCALIDRAW_MARKDOWN_SUFFIXES) or Path(lower_path).suffix in IMAGE_EXTENSIONS


def is_git_3d_path(path: str) -> bool:
    return Path(path.lower()).suffix in STEP_EXTENSIONS


def git_file_kind(path: str, text_extensions: set[str]) -> str | None:
    if is_git_image_path(path):
        return "image"
    if is_git_3d_path(path):
        return "3d"
    return "text" if Path(path).suffix.lower() in text_extensions else None


def has_embedded_excalidraw(
    repo: Path,
    current_rel_path: str,
    head_rel_path: str,
    *,
    has_head: bool,
    has_current: bool,
) -> bool:
    """Return whether either side of a Markdown diff contains an Excalidraw block."""
    lower_path = current_rel_path.lower()
    if not lower_path.endswith(".md"):
        return False
    if lower_path.endswith(EXCALIDRAW_MARKDOWN_SUFFIXES):
        return True

    # 作業コピー（ローカルファイル）が存在する場合、高速にローカル内容を先頭サンプリングして判定
    current_path = repo / current_rel_path
    if has_current and current_path.is_file():
        try:
            with open(current_path, "rb") as f:
                sample = f.read(65536)
            if EXCALIDRAW_PLUGIN_MARKER_RE.search(sample.decode("utf-8", errors="ignore")):
                return True
        except OSError:
            pass
        # ローカルファイルが存在する場合、全件一覧作成時に不要な git show を同期実行しない
        return False

    # 作業コピーがない（削除された）場合のみ、HEAD 側を確認
    if has_head and not has_current:
        try:
            sample = git_show(repo, head_rel_path, max_bytes=65536)
            return bool(EXCALIDRAW_PLUGIN_MARKER_RE.search(sample.decode("utf-8", errors="ignore")))
        except HTTPException:
            pass
    return False


def markdown_cad_views(
    repo: Path,
    current_rel_path: str,
    head_rel_path: str,
    *,
    has_head: bool,
    has_current: bool,
) -> list[dict]:
    """Markdownにある3D表示（```step / ```cad）の一覧。一覧のサブ項目に使う。

    has_embedded_excalidraw と同じく、作業コピーがあればそれだけを読み、HEADの git show は
    作業ツリーで削除されたときだけ行う（一覧作成時に外部プロセスを増やさない）。
    """
    from .cad_views import cad_view_summaries
    from .text_diff import MAX_TEXT_BYTES, decode_git_text

    if not current_rel_path.lower().endswith(".md") or current_rel_path.lower().endswith(EXCALIDRAW_MARKDOWN_SUFFIXES):
        return []
    content = None
    current_path = repo / current_rel_path
    if has_current and current_path.is_file():
        try:
            if current_path.stat().st_size <= MAX_TEXT_BYTES:
                content = current_path.read_bytes()
        except OSError:
            content = None
    elif has_head:
        try:
            content = git_show(repo, head_rel_path, max_bytes=MAX_TEXT_BYTES)
        except HTTPException:
            content = None
    if not content or b"```" not in content:
        return []
    try:
        text, _ = decode_git_text(content)
    except HTTPException:
        return []
    return cad_view_summaries(text)


def annotate_history_markdown(repo: Path, commits: list[dict]) -> None:
    """履歴の各段（Markdown）に、そのコミットでの埋め込みExcalidraw図と3D表示の一覧を付ける。

    変更一覧と同じ規則（Excalidraw はどちらかの側にあれば、3D表示は変更後の側・削除なら変更前の側）。
    コミットごとに git を起動しないよう、`cat-file --batch` の常駐1プロセスで読む。
    """
    from .cad_views import cad_view_summaries
    from .text_diff import MAX_TEXT_BYTES, decode_git_text

    with GitBlobBatch(repo) as batch:
        for commit in commits:
            commit["embedded_excalidraw"] = False
            commit["cad_views"] = []
            if not commit["path"].lower().endswith(".md") or commit["path"].lower().endswith(EXCALIDRAW_MARKDOWN_SUFFIXES):
                continue
            new = batch.read(commit["path"], MAX_TEXT_BYTES, rev=commit["new_rev"]) if commit["has_current"] else None
            old = batch.read(commit["head_path"], MAX_TEXT_BYTES, rev=commit["old_rev"]) if commit["has_head"] else None
            commit["embedded_excalidraw"] = any(
                content is not None and EXCALIDRAW_PLUGIN_MARKER_RE.search(content.decode("utf-8", errors="ignore"))
                for content in (new, old)
            )
            source = new if new is not None else old
            if source and b"```" in source:
                try:
                    text, _ = decode_git_text(source)
                    commit["cad_views"] = cad_view_summaries(text)
                except HTTPException:
                    pass


def text_extensions_from_payload(payload: dict) -> set[str]:
    raw = payload.get("text_extensions")
    if raw is None:
        return set(DEFAULT_TEXT_EXTENSIONS)
    if not isinstance(raw, list) or len(raw) > 50:
        raise HTTPException(status_code=422, detail="text_extensions must be a list of at most 50 extensions")
    result = set()
    for item in raw:
        extension = str(item).strip().lower()
        if extension and not extension.startswith("."):
            extension = f".{extension}"
        if not EXTENSION_RE.fullmatch(extension):
            raise HTTPException(status_code=422, detail=f"invalid text extension: {item}")
        if extension not in IMAGE_EXTENSIONS:
            result.add(extension)
    return result


def git_show(repo: Path, rel_path: str, *, max_bytes: int | None = None, rev: str = "HEAD") -> bytes:
    """HEAD側（rev を指定すればそのコミット）のBlobを1回のgit起動で読み出す。

    以前はサイズ確認の `cat-file -s` と `show` で2プロセス起動していた。Windowsは
    プロセス起動が重いため、1プロセスで読みつつ上限超過時点で打ち切る。
    """
    rev = normalize_revision(rev) or "HEAD"
    label = revision_label(rev)
    command = git_command(repo, ["cat-file", "blob", f"{rev}:{rel_path}"], safe_directory=repo)
    try:
        process = subprocess.Popen(command, stdout=subprocess.PIPE, stderr=subprocess.DEVNULL)
    except OSError as exc:
        raise HTTPException(status_code=404, detail=f"{label}側のファイルを取得できません: {rel_path}") from exc

    # 読み出しが滞った場合に備え、既存の timeout=20 と同じ時間で強制終了する。
    timed_out = threading.Event()

    def _kill_on_timeout() -> None:
        timed_out.set()
        process.kill()

    timer = threading.Timer(20, _kill_on_timeout)
    timer.start()
    oversized = False
    try:
        if max_bytes is None:
            content = process.stdout.read()
        else:
            content = process.stdout.read(max_bytes + 1)
            oversized = len(content) > max_bytes
            if oversized:
                process.kill()
    finally:
        timer.cancel()
        process.stdout.close()
        returncode = process.wait()
    if oversized:
        raise HTTPException(status_code=413, detail=f"{label}:{rel_path} が上限（{max_bytes // (1024 * 1024)} MB）を超えています")
    if timed_out.is_set():
        raise HTTPException(status_code=504, detail=f"{label}の内容の取得がタイムアウトしました")
    if returncode != 0:
        raise HTTPException(status_code=404, detail=f"{label}側のファイルを取得できません: {rel_path}")
    return content


# --- コミットごとの履歴 -------------------------------------------------------------
# 履歴の各段は「あるコミット」と「その直前（1つ目の親）」の比較。API では
#   old_rev: 変更前の版（既定 "HEAD"）
#   new_rev: 変更後の版（既定 None = 作業ツリー）
# で表す。どちらも "HEAD" かコミットの16進IDだけを受け付ける（`--` で始まる値などを git に渡さない）。
REVISION_RE = re.compile(r"^(HEAD|[0-9a-f]{4,64})$")
MAX_HISTORY_COMMITS = 300


def normalize_revision(value) -> str | None:
    """版の指定を検証する。None・空は None（作業ツリー）。"""
    if value is None:
        return None
    text = str(value).strip()
    if not text:
        return None
    if not REVISION_RE.fullmatch(text):
        raise HTTPException(status_code=422, detail=f"版の指定が正しくありません: {text[:20]}")
    return text


def payload_revisions(payload: dict) -> tuple[str, str | None]:
    """(変更前の版, 変更後の版)。変更後が None なら作業ツリー。"""
    return normalize_revision(payload.get("old_rev")) or "HEAD", normalize_revision(payload.get("new_rev"))


def revision_label(rev: str | None) -> str:
    """画面やファイル名に出す版の名前（HEAD / 短いコミットID / 作業ツリー）。"""
    if rev is None:
        return "作業ツリー"
    return rev if rev == "HEAD" else rev[:7]


def read_revision_file(repo: Path, rel_path: str, rev: str | None, max_bytes: int) -> bytes:
    """版 rev のファイルを読む。rev が None なら作業ツリーのファイル。"""
    if rev is not None:
        return git_show(repo, rel_path, max_bytes=max_bytes, rev=rev)
    current_path = repo / rel_path
    if not current_path.is_file():
        raise HTTPException(status_code=404, detail=f"ファイルが見つかりません: {rel_path}")
    return read_file_limited(current_path, max_bytes, rel_path)


def file_history(repo: Path, rel_path: str, *, limit: int = MAX_HISTORY_COMMITS) -> list[dict]:
    """ファイルを変えたコミットの一覧（古い順）。名前の変更もたどる（`--follow`）。

    各コミットは「1つ目の親 → そのコミット」の比較として、両側のパスと有無を返す。
    差分の表示されないマージコミット（このファイルを自分では変えていない）は含めない。
    """
    output = git_output(
        [
            "log", "--follow", "-M", f"-n{int(limit)}", "-z", "--name-status",
            "--format=%x1e%H%x1f%P%x1f%an%x1f%aI%x1f%s",
            "--", rel_path,
        ],
        repo,
    )
    commits: list[dict] = []
    for record in output.split("\x1e"):
        if not record.strip("\0\n"):
            continue
        header, _, body = record.partition("\0")
        fields = header.split("\x1f")
        if len(fields) != 5:
            continue
        sha, parents, author, date, subject = fields
        tokens = [token for token in body.lstrip("\n").split("\0") if token]
        if not tokens:
            continue  # マージコミットなど、このファイルの差分が出ないもの
        status = tokens[0]
        if status[:1] in ("R", "C") and len(tokens) >= 3:
            old_path, new_path = tokens[1], tokens[2]
        elif len(tokens) >= 2:
            old_path = new_path = tokens[1]
        else:
            continue
        parent = parents.split()[0] if parents.split() else None
        code = status[:1]
        has_head = code != "A" and parent is not None
        has_current = code != "D"
        change_type = {"A": "added", "D": "deleted", "R": "renamed", "C": "copied"}.get(code, "modified")
        if not has_head:
            change_type = "added"
        commits.append(
            {
                "commit": sha,
                "short": sha[:7],
                "parent": parent,
                "author": author,
                "date": date,
                "subject": subject,
                "status": status,
                "change_type": change_type,
                "path": new_path,
                "head_path": old_path,
                "old_rev": parent,
                "new_rev": sha,
                "has_head": has_head,
                "has_current": has_current,
                "diffable": has_head and has_current,
            }
        )
    commits.reverse()
    return commits


class GitBlobBatch:
    """`git cat-file --batch` を1プロセスだけ起動し、複数のHEAD Blobを連続で読む。

    Markdownのリンクを辿るときはノート数だけ `git show` を起動していたが、
    Windowsでは1起動あたり数十〜数百msかかるため、常駐1プロセスに集約する。
    起動できない環境では従来どおり `git_show` へフォールバックする。
    """

    def __init__(self, repo: Path) -> None:
        self.repo = repo
        self._process: subprocess.Popen | None = None

    def __enter__(self) -> "GitBlobBatch":
        try:
            self._process = subprocess.Popen(
                git_command(self.repo, ["cat-file", "--batch"], safe_directory=self.repo),
                stdin=subprocess.PIPE,
                stdout=subprocess.PIPE,
                stderr=subprocess.DEVNULL,
            )
        except OSError:
            self._process = None
        return self

    def __exit__(self, *exc_info) -> None:
        process, self._process = self._process, None
        if process is not None:
            self._close(process)

    @staticmethod
    def _close(process: subprocess.Popen, *, kill: bool = False) -> None:
        if kill:
            try:
                process.kill()
            except OSError:
                pass
        for stream in (process.stdin, process.stdout):
            try:
                if stream is not None:
                    stream.close()
            except OSError:
                pass
        try:
            process.wait(timeout=5)
        except subprocess.TimeoutExpired:
            process.kill()
            process.wait()

    def read(self, rel_path: str, max_bytes: int, rev: str = "HEAD") -> bytes | None:
        """HEAD（rev を指定すればそのコミット）にBlobがあれば内容を返す。無い・上限超過なら None。"""
        process = self._process
        if process is None:
            try:
                return git_show(self.repo, rel_path, max_bytes=max_bytes, rev=rev)
            except HTTPException:
                return None
        if "\n" in rel_path:
            return None
        try:
            process.stdin.write(f"{rev}:{rel_path}\n".encode("utf-8"))
            process.stdin.flush()
            header = process.stdout.readline().decode("utf-8", errors="replace").split()
            if len(header) != 3 or header[1] != "blob":
                if len(header) == 3:
                    # tree/commit 等: 本文を読み捨てて同期を保つ
                    self._discard(process, int(header[2]) + 1)
                return None
            size = int(header[2])
            if size > max_bytes:
                self._discard(process, size + 1)
                return None
            data = self._read_exact(process, size + 1)
            return data[:-1]
        except (OSError, ValueError):
            # パイプが壊れた場合は以降を単発起動へ切り替える。
            self._process = None
            self._close(process, kill=True)
            try:
                return git_show(self.repo, rel_path, max_bytes=max_bytes, rev=rev)
            except HTTPException:
                return None

    @staticmethod
    def _read_exact(process: subprocess.Popen, count: int) -> bytes:
        chunks = []
        remaining = count
        while remaining > 0:
            chunk = process.stdout.read(min(remaining, 1024 * 1024))
            if not chunk:
                raise OSError("git cat-file --batch closed unexpectedly")
            chunks.append(chunk)
            remaining -= len(chunk)
        return b"".join(chunks)

    def _discard(self, process: subprocess.Popen, count: int) -> None:
        remaining = count
        while remaining > 0:
            chunk = process.stdout.read(min(remaining, 1024 * 1024))
            if not chunk:
                raise OSError("git cat-file --batch closed unexpectedly")
            remaining -= len(chunk)


def git_output(args: list[str], repo: Path) -> str:
    try:
        completed = run_git_process(
            repo,
            args,
            check=True,
            capture_output=True,
            text=True,
            timeout=20,
            safe_directory=repo,
        )
    except subprocess.CalledProcessError as exc:
        raise HTTPException(status_code=422, detail=exc.stderr.strip() or "git command failed") from exc
    except subprocess.TimeoutExpired as exc:
        raise HTTPException(status_code=504, detail="gitコマンドがタイムアウトしました") from exc
    # A subprocess reader can leave stdout as None after an interrupted/failed
    # read. Keep callers such as changed_image_files safe from a secondary
    # AttributeError while still treating the command as having no output.
    return completed.stdout or ""


MAX_COMMIT_MESSAGE_CHARS = 10_000
GIT_PUSH_TIMEOUT_SECONDS = 60


def _run_git_write(repo: Path, args: list[str], *, timeout: int = 30, input_text: str | None = None, env: dict | None = None) -> str:
    """index・履歴・リモートを書き換えるgit操作を実行する。失敗時はgitのメッセージ付きで422にする。"""
    try:
        completed = run_git_process(
            repo,
            args,
            capture_output=True,
            text=True,
            timeout=timeout,
            safe_directory=repo,
            input=input_text,
            env=env,
        )
    except subprocess.TimeoutExpired as exc:
        raise HTTPException(status_code=504, detail="gitコマンドがタイムアウトしました") from exc
    if completed.returncode != 0:
        detail = (completed.stderr or completed.stdout or "").strip() or "git command failed"
        raise HTTPException(status_code=422, detail=detail)
    return completed.stdout or ""


def commit_paths(repo: Path, paths: list[str], message: str) -> str:
    """指定パスだけをコミットし、短いコミットIDを返す。

    - 未追跡・削除・リネームを含めて `add -A` で対象パスのindexを更新してから、
      `commit --only -- <paths>` でそのパスだけをコミットする。すでにstage済みの別ファイルは巻き込まない。
    - メッセージは標準入力（-F -）で渡し、改行や日本語がコマンドライン長・文字コードに左右されないようにする。
    """
    # 作業ツリーに無いパス（削除・リネーム前）は `add` だと「該当なし」で失敗するため、index側から外す。
    present = [path for path in paths if os.path.lexists(repo / path)]
    missing = [path for path in paths if path not in present]
    if present:
        _run_git_write(repo, ["add", "-A", "--", *present])
    if missing:
        _run_git_write(repo, ["rm", "--cached", "--quiet", "--ignore-unmatch", "--", *missing])
    _run_git_write(repo, ["commit", "--quiet", "-F", "-", "--only", "--", *paths], input_text=message)
    return _run_git_write(repo, ["rev-parse", "--short", "HEAD"]).strip()


def discard_changes(repo: Path, item: dict) -> dict:
    """一覧の1件の変更を破棄し、HEAD（最後のコミット）の状態へ戻す（VS Code の「変更を破棄」）。

    - HEAD にあるパス（変更・削除・リネーム元）は index と作業ツリーを HEAD の内容へ戻す。
    - HEAD にないパス（未追跡・新規・リネーム先・コピー先）は index から外し、ファイルはごみ箱へ移す
      （完全には消さない。ごみ箱へ移せなければ何もせずエラー）。
    """
    from .desktop_actions import move_to_trash

    path = safe_git_path(repo, item["path"], restrict_to_images=False)
    head_path = safe_git_path(repo, item["head_path"], restrict_to_images=False)
    trashed: list[str] = []
    restored: list[str] = []
    if not item["has_head"] or head_path != path:
        target = repo / path
        if target.is_file() or target.is_symlink():
            move_to_trash(target)
            trashed.append(path)
        _run_git_write(repo, ["rm", "--cached", "--quiet", "--ignore-unmatch", "--", path])
    if item["has_head"]:
        _run_git_write(repo, ["restore", "--source=HEAD", "--staged", "--worktree", "--", head_path])
        restored.append(head_path)
    return {"restored": restored, "trashed": trashed}


def push_current_branch(repo: Path) -> str:
    """現在のブランチをpushする。アップストリーム未設定ならリモートが1つのときだけ `-u` で設定して送る。

    認証入力待ちでサーバーが固まらないよう、端末への問い合わせは無効にして時間も区切る。
    """
    env = {**os.environ, "GIT_TERMINAL_PROMPT": "0"}
    has_upstream = subprocess.run(
        git_command(repo, ["rev-parse", "--abbrev-ref", "--symbolic-full-name", "@{u}"], safe_directory=repo),
        capture_output=True,
        timeout=10,
    ).returncode == 0
    if has_upstream:
        args = ["push"]
    else:
        remotes = _run_git_write(repo, ["remote"]).split()
        if len(remotes) != 1:
            raise HTTPException(status_code=422, detail="pushするリモートを決められません（アップストリーム未設定）。先に `git push -u <remote> <branch>` を実行してください")
        args = ["push", "-u", remotes[0], "HEAD"]
    # pushの進捗・結果はstderrに出るため、成功時もstderrを返す。
    try:
        completed = run_git_process(repo, args, capture_output=True, text=True, timeout=GIT_PUSH_TIMEOUT_SECONDS, safe_directory=repo, env=env)
    except subprocess.TimeoutExpired as exc:
        raise HTTPException(status_code=504, detail="pushがタイムアウトしました（認証が必要な可能性があります）") from exc
    if completed.returncode != 0:
        raise HTTPException(status_code=422, detail=(completed.stderr or completed.stdout or "").strip() or "git push failed")
    return (completed.stderr or completed.stdout or "").strip()


def run_git_process(
    cwd: Path,
    args: list[str],
    *,
    safe_directory: Path | str | None = None,
    **kwargs,
) -> subprocess.CompletedProcess:
    # Git emits machine-readable text (including -z status output) as UTF-8.
    # Do not let subprocess choose the Windows locale encoding (often CP932).
    if kwargs.get("text") or kwargs.get("universal_newlines"):
        kwargs.setdefault("encoding", "utf-8")
    return subprocess.run(git_command(cwd, args, safe_directory=safe_directory), **kwargs)


_GIT_EXECUTABLE: str | None = None


def resolve_git_executable() -> str:
    """起動するgit実行ファイルを決める（結果はプロセス内でキャッシュ）。

    Git for Windows の PATH 上の `cmd\\git.exe` は `mingw64\\bin\\git.exe` を再度起動する
    ランチャーで、1回のgit呼び出しごとにプロセスが2つ生成される。実体を直接指定して
    起動コストを半減させる。見つからない・動作確認できない場合は "git" を使う。
    `VISUAL_DIFF_GIT_EXE` で明示指定も可能。
    """
    global _GIT_EXECUTABLE
    if _GIT_EXECUTABLE is not None:
        return _GIT_EXECUTABLE
    candidate = os.environ.get("VISUAL_DIFF_GIT_EXE", "").strip()
    if not candidate and os.name == "nt":
        found = shutil.which("git")
        if found:
            launcher = Path(found)
            if launcher.parent.name.lower() == "cmd":
                real = launcher.parent.parent / "mingw64" / "bin" / "git.exe"
                if real.is_file():
                    candidate = str(real)
    if candidate:
        try:
            probe = subprocess.run([candidate, "--version"], capture_output=True, timeout=10)
            if probe.returncode == 0:
                _GIT_EXECUTABLE = candidate
                return candidate
        except (OSError, subprocess.SubprocessError):
            pass
    _GIT_EXECUTABLE = "git"
    return _GIT_EXECUTABLE


def git_command(cwd: Path | str, args: list[str], *, safe_directory: Path | str | None = None) -> list[str]:
    # --no-optional-locks: 読み取り専用の操作でindexを書き換えず、他のgit/エディタ連携と競合しない。
    # core.preloadindex / core.fscache: Windowsでのindex・ファイル状態の読み込みを並列化・キャッシュする。
    command = [
        resolve_git_executable(),
        "--no-optional-locks",
        "-c", "core.quotepath=false",
        "-c", "core.preloadindex=true",
        "-c", "core.fscache=true",
    ]
    if safe_directory is not None:
        command.extend(["-c", f"safe.directory={Path(safe_directory).resolve().as_posix()}"])
    command.extend(["-C", str(cwd), *args])
    return command


def _is_dubious_ownership_error(exc: subprocess.CalledProcessError) -> bool:
    return "dubious ownership" in (exc.stderr or "")


def _safe_directory_from_error(exc: subprocess.CalledProcessError, fallback: Path) -> Path:
    match = DUBIOUS_OWNERSHIP_RE.search(exc.stderr or "")
    if match:
        return Path(match.group(1)).resolve()
    return fallback.resolve()
