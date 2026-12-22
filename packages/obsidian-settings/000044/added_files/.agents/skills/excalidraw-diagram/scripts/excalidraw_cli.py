"""Excalidraw の図を、仕様 (JSON) から作る・点検するコマンド (スキル excalidraw-diagram から呼ぶ)。

  build    : 仕様 (JSON) から、標準の Excalidraw の図 (.excalidraw) を作る。同名があれば上書きせず、_2 を付ける
  types    : 選べる図の種類の一覧 (利用者に聞くときの文)
  template : その種類の、粒度の質問と仕様の見本
  check    : 図の点検 (重なり、矢印の接続、文字のはみ出し、ID など)。読み取り専用

この Vault では、build の出力は .handoff/excalidraw/ (か Vault の外の一時フォルダ) に置き、PNG に描いて見直してから、
.agents/scripts/excalidraw_to_md.py で Obsidian の .excalidraw.md に変える (AGENTS.md の「画像・図」)。
そのため build は、.excalidraw.md を直接は作らず、Vault の中は .handoff/excalidraw/ にしか書かない。削除はしない。
build は最後に、作った図を読み直して確かめ、最後の行に「検査: OK / NG」を出す (書けていなければ終了コード 6、図の点検のエラーは 4)。
OpenCode のハーネス (open_code_gpt) の excalidraw-diagram から移した (2026-12-09)。
"""
from __future__ import annotations

import argparse
import json
import os
import re
import sys
import time
from pathlib import Path
from typing import TextIO

sys.path.insert(0, str(Path(__file__).resolve().parent))

import excalidraw_check as checker  # noqa: E402
import excalidraw_core as core  # noqa: E402
import excalidraw_layouts as layouts  # noqa: E402
import excalidraw_templates as templates  # noqa: E402

MAX_FILE_BYTES = 30 * 1024 * 1024
RESERVED = {"CON", "PRN", "AUX", "NUL"} | {f"COM{i}" for i in range(1, 10)} | {f"LPT{i}" for i in range(1, 10)}

READ_BACK_TRIES = 3
READ_BACK_WAIT_SEC = 0.5


def read_back(path: Path) -> bytes:
    """書いた直後のファイルを読み直す。ウイルス対策や OneDrive が一瞬開いていて読めない (使用中) ことがあるので、少し待って 3 回まで試す。"""
    for attempt in range(READ_BACK_TRIES):
        try:
            return Path(path).read_bytes()
        except PermissionError:
            if attempt == READ_BACK_TRIES - 1:
                raise
            time.sleep(READ_BACK_WAIT_SEC)
    raise PermissionError(str(path))


def read_back_text(path: Path, encoding: str = "utf-8") -> str:
    """read_back の文字列版 (read_text と同じく、改行を \\n にそろえる)。"""
    return read_back(path).decode(encoding).replace("\r\n", "\n").replace("\r", "\n")



VERIFY_FAILED = 6


class CliError(Exception):
    pass


def verify_written(path: Path, content: str, doc: dict) -> list[str]:
    """書いた図を読み直し、書いた中身と同じで、図として読めて、要素が揃っているかを確かめる。"""
    try:
        written = read_back_text(path)
    except (OSError, UnicodeError) as exc:
        return [f"作った図を読み直せません ({exc})"]
    problems = []
    if written != content:
        problems.append(f"ファイルの中身が、書いたものと違います ({len(written):,} 文字 / 書いたもの {len(content):,} 文字)")
    try:
        again = checker.load_plain(written, path.name)
    except checker.CheckError as exc:
        return problems + [f"図として読めません ({exc})"]
    want = [e.get("id") for e in doc["elements"]]
    got = [e.get("id") for e in again["elements"] if isinstance(e, dict)]
    if got != want:
        problems.append(f"要素が揃っていません ({len(got)} 個 / 作ったもの {len(want)} 個)")
    return problems


WORK_DIR = Path(".handoff") / "excalidraw"  # Vault の中の作業場所 (Vault のルートからの相対)

def find_vault(start: Path) -> Path | None:
    current = start.resolve()
    for candidate in [current, *current.parents]:
        if (candidate / ".obsidian").is_dir():
            return candidate
    return None


def is_within(path: Path, root: Path) -> bool:
    a, b = os.path.normcase(str(path)), os.path.normcase(str(root))
    return a == b or a.startswith(b.rstrip("\\/") + os.sep)


def resolve_input(raw: str, cwd: Path) -> Path:
    path = Path(raw)
    path = path if path.is_absolute() else cwd / path
    if not path.is_file():
        raise CliError(f"ファイルがありません: {raw}")
    resolved = path.resolve()
    if resolved.stat().st_size > MAX_FILE_BYTES:
        raise CliError("ファイルが大きすぎます")
    return resolved


def safe_stem(name: str) -> str:
    cleaned = re.sub(r'[\\/:*?"<>|\x00-\x1f#^\[\]]', "_", name).strip(" .")[:80].rstrip(" .") or "diagram"
    return "_" + cleaned if cleaned.split(".")[0].upper() in RESERVED else cleaned


def check_output_path(raw: str, cwd: Path) -> Path:
    name = Path(raw).name
    if name.endswith(".excalidraw.md"):
        raise CliError("--out は .excalidraw にしてください。.excalidraw.md は、PNG で見直したあと "
                       ".agents/scripts/excalidraw_to_md.py で作ります")
    if not name.endswith(".excalidraw"):
        raise CliError("--out は、.excalidraw で終わる名前にしてください (例: .handoff/excalidraw/図_話題.excalidraw)")
    ext = ".excalidraw"
    path = Path(raw)
    path = path if path.is_absolute() else cwd / path
    parent = Path(os.path.realpath(path.parent))
    for start in (cwd, parent):
        vault = find_vault(start)
        # Vault の中で作業に使えるのは .handoff/excalidraw/ だけ (git で無視され、Obsidian にも出ない)。
        # 実パス (realpath) どうしで比べるので、リンクで .handoff/excalidraw に見せかけてノートへ抜けることはできない
        if vault and is_within(parent, vault.resolve()) and not is_within(parent, vault.resolve() / WORK_DIR):
            raise CliError("--out は、Vault の .handoff/excalidraw/ か、Vault の外の一時フォルダにしてください。"
                           "Vault に置く .excalidraw.md は、excalidraw_to_md.py で作ります")
    return parent / (safe_stem(name[: -len(ext)]) + ext)


def unique_path(path: Path) -> Path:
    if not path.exists():
        return path
    suffix = ".excalidraw"
    stem = path.name[: -len(suffix)]
    number = 2
    while (path.parent / f"{stem}_{number}{suffix}").exists():
        number += 1
    return path.parent / f"{stem}_{number}{suffix}"


def read_text(path: Path) -> str:
    return path.read_text(encoding="utf-8-sig")


def cmd_build(args: argparse.Namespace, cwd: Path, out: TextIO) -> int:
    spec_path = resolve_input(args.spec, cwd)
    try:
        raw = json.loads(read_text(spec_path))
    except ValueError as exc:
        raise CliError(f"仕様の JSON を読めません: {exc}") from exc
    try:
        spec, doc = core.build_from_spec(raw)
    except core.SpecError as exc:
        raise CliError(f"仕様が正しくありません: {exc}") from exc
    errors, warns = checker.check_doc(doc)
    target = check_output_path(args.out, cwd)
    final = unique_path(target)
    content = core.to_excalidraw_json(doc)
    xs = [e["x"] for e in doc["elements"]]
    ys = [e["y"] for e in doc["elements"]]
    xe = [e["x"] + e["width"] for e in doc["elements"]]
    ye = [e["y"] + e["height"] for e in doc["elements"]]
    shown = final.as_posix()
    if args.dry_run:
        out.write(f"[試行] 作る図: {shown} (種類 {spec.kind} / 箱 {len(spec.nodes)} 個 / 矢印 {len(spec.edges)} 本 / 要素 {len(doc['elements'])} 個 / 大きさ {int(max(xe) - min(xs))}x{int(max(ye) - min(ys))})\n")
    else:
        final.parent.mkdir(parents=True, exist_ok=True)
        final.write_text(content, encoding="utf-8", newline="\n")
        out.write(f"作りました: {shown}\n  種類 {spec.kind} / 箱 {len(spec.nodes)} 個 / 矢印 {len(spec.edges)} 本 / 要素 {len(doc['elements'])} 個 / 大きさ {int(max(xe) - min(xs))}x{int(max(ye) - min(ys))}\n")
        if final != target:
            out.write(f"注意: 同じ名前の図があったため、'{final.name}' にしました (上書きしていません)\n")
        out.write("次: PNG に描いて見直し、.agents/scripts/excalidraw_to_md.py で .excalidraw.md にする (SKILL.md の手順)\n")
    shape = layouts.outline(spec)
    if shape:  # 利用者と決めた入れ子と、見比べる
        out.write("見取り図 (利用者と決めた粒度と同じか、見比べる):\n" + "\n".join(shape) + "\n")
    for memo in spec.memos:
        out.write(f"メモ: {memo}\n")
    wrapped = [n for n in spec.nodes if len([l for l in n.lines if l.strip()]) > 1]
    for node in wrapped[:10]:  # 折り返しを見せる (作らずに、--dry-run で確かめられる)
        out.write(f"折り返し: 「{' / '.join(l for l in node.lines if l.strip())}」\n")
    for line in errors:
        out.write(f"エラー: {line}\n")
    for line in warns[:20]:
        out.write(f"注意: {line}\n")
    if len(warns) > 20:
        out.write(f"注意: ほか {len(warns) - 20} 件\n")
    if args.dry_run:
        out.write("実際には何も作っていません\n")
        return 4 if errors else 0
    problems = verify_written(final, content, doc)
    if problems:
        out.write("検査: NG — " + " / ".join(problems) + "。ここで止めて、そのまま人に報告する\n")
        return VERIFY_FAILED
    if errors:
        out.write(f"検査: NG — 図は書けましたが、点検のエラーが {len(errors)} 件あります (上の一覧)。仕様を直して作り直す\n")
        return 4
    out.write(f"検査: OK — 読み直し、書いた中身と同じで、要素 {len(doc['elements'])} 個が揃い、点検のエラーは無い\n")
    return 0


def cmd_check(args: argparse.Namespace, cwd: Path, out: TextIO) -> int:
    path = resolve_input(args.file, cwd)
    try:
        doc = checker.load_plain(read_text(path), path.name)
    except checker.CheckError as exc:
        raise CliError(str(exc)) from exc
    errors, warns = checker.check_doc(doc)
    count = len([e for e in doc["elements"] if isinstance(e, dict) and not e.get("isDeleted")])
    out.write(f"点検: {path.name} (要素 {count} 個) — エラー {len(errors)} 件 / 注意 {len(warns)} 件\n")
    for line in errors[:30]:
        out.write(f"エラー: {line}\n")
    for line in warns[:30]:
        out.write(f"注意: {line}\n")
    if len(errors) + len(warns) > 60:
        out.write("… (多いので省略)\n")
    return 4 if errors else 0


def build_parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="excalidraw_cli", description="Excalidraw の図を、仕様から作る・点検する (削除はしない)")
    sub = parser.add_subparsers(dest="command", required=True)
    build = sub.add_parser("build", help="仕様 (JSON) から図を作る")
    build.add_argument("spec", help="仕様の JSON ファイル (例: .handoff/excalidraw/diagram_話題.json)")
    build.add_argument("--out", required=True, help="作る図のパス (.handoff/excalidraw/ か Vault の外の .excalidraw。例: .handoff/excalidraw/図_話題.excalidraw)。同名があれば _2 を付ける")
    build.add_argument("--dry-run", action="store_true", help="作らずに、仕様の検査と点検だけする")
    sub.add_parser("types", help="選べる図の種類 (利用者に聞くとき)")
    template = sub.add_parser("template", help="粒度の質問と、仕様の見本")
    template.add_argument("kind", choices=core.TYPES, help="図の種類")
    check = sub.add_parser("check", help="図の点検")
    check.add_argument("file")
    return parser


def main(argv: list[str] | None = None, stdout: TextIO | None = None, stderr: TextIO | None = None, cwd: Path | None = None) -> int:
    out = stdout or sys.stdout
    err = stderr or sys.stderr
    if stdout is None:
        for stream in (sys.stdout, sys.stderr):
            if hasattr(stream, "reconfigure"):
                stream.reconfigure(encoding="utf-8")  # Windows の標準出力の文字化けを防ぐ
    args = build_parser().parse_args(argv)
    work = (cwd or Path.cwd()).resolve()
    try:
        if args.command == "types":
            out.write(templates.types_text())
            return 0
        if args.command == "template":
            out.write(templates.template_text(args.kind))
            return 0
        if args.command == "build":
            return cmd_build(args, work, out)
        return cmd_check(args, work, out)
    except CliError as exc:
        err.write(f"エラー: {exc}\n")
        return 2
    except OSError as exc:
        err.write(f"エラー: ファイルを読み書きできません (他のアプリで開いている可能性があります): {exc}\n")
        return 2


if __name__ == "__main__":
    sys.exit(main())
