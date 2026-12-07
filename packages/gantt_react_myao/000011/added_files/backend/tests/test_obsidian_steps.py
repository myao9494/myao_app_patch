"""工程と Obsidian ノートのタスクリストの同期（services/obsidian_steps.py・routers/obsidian_steps.py）。"""
import os
import time
import unicodedata
from datetime import date
from pathlib import Path

import pytest

from models import Task as TaskModel
from services import obsidian_steps, update_sequence

START = obsidian_steps.SECTION_START
END = obsidian_steps.SECTION_END
TODAY = date.today().isoformat()


@pytest.fixture
def note(tmp_path) -> Path:
    path = tmp_path / "vault" / "試作【1】.md"
    path.parent.mkdir()
    path.write_text("---\ntags:\n---\n\nメモ\n", encoding="utf-8")
    return path


@pytest.fixture
def process_row(client, create_task, note):
    """工程が2つある工程行（ノートをつないだもの）。工程は 12/1〜12/5、12/5〜12/10。"""
    row = create_task("試作")
    design = create_task("📄設計", parent=row["id"], start_date="2026-12-01 00:00:00", end_date="2026-12-05 00:00:00")
    build = create_task("組立", parent=row["id"], start_date="2026-12-05 00:00:00", end_date="2026-12-10 00:00:00")
    response = client.put(f"/api/tasks/{row['id']}", json={"hyperlink": str(note)})
    assert response.status_code == 200
    return row, design, build


def section(path: Path) -> list[str]:
    """同期の範囲の行（終わりの印と、その直前の始まりの印の間）。"""
    lines = path.read_text(encoding="utf-8").splitlines()
    end = lines.index(END)
    start = max(i for i in range(end) if lines[i] == START)
    return lines[start + 1:end]


def set_old_mtime(path: Path, seconds_ago: int = 3600) -> None:
    past = time.time() - seconds_ago
    os.utime(path, (past, past))


def test_linking_a_note_puts_the_steps_section_after_the_properties(process_row, note):
    _, design, build = process_row
    content = note.read_text(encoding="utf-8")
    # プロパティ（先頭の --- で囲んだ所）の直後に置き、本文（メモ）はその下
    assert content.startswith("---\ntags:\n---\n\n## 工程\n" + START + "\n")
    assert content.endswith(END + "\n\nメモ\n")
    # 先頭のアイコンは除き、📅 は終了日（最終日の翌日）の前日
    assert section(note) == [
        f"- [ ] 設計 🆔 g{design['id']} 📅 2026-12-04",
        f"- [ ] 組立 🆔 g{build['id']} 📅 2026-12-09",
    ]


def test_gantt_changes_rewrite_only_the_section(client, process_row, note):
    _, design, build = process_row
    note.write_text(note.read_text(encoding="utf-8") + "\n後ろのメモ\n", encoding="utf-8")

    client.put(f"/api/tasks/{design['id']}", json={"progress": 1})
    client.put(f"/api/tasks/{build['id']}", json={"text": "組立て", "end_date": "2026-12-12 00:00:00"})

    assert section(note) == [
        f"- [x] 設計 🆔 g{design['id']} 📅 2026-12-04 ✅ {TODAY}",
        f"- [ ] 組立て 🆔 g{build['id']} 📅 2026-12-11",
    ]
    content = note.read_text(encoding="utf-8")
    assert content.startswith("---\ntags:\n---\n\n## 工程\n")
    assert content.endswith(END + "\n\nメモ\n\n後ろのメモ\n")


def test_done_date_in_the_note_is_kept(client, process_row, note):
    _, design, build = process_row
    client.put(f"/api/tasks/{design['id']}", json={"progress": 1})
    note.write_text(note.read_text(encoding="utf-8").replace(f"✅ {TODAY}", "✅ 2026-11-28"), encoding="utf-8")

    client.put(f"/api/tasks/{build['id']}", json={"text": "組立て"})

    assert section(note)[0] == f"- [x] 設計 🆔 g{design['id']} 📅 2026-12-04 ✅ 2026-11-28"


def test_unrelated_changes_do_not_touch_the_note(client, create_task, process_row, note):
    set_old_mtime(note)
    before = note.stat().st_mtime

    create_task("関係ないタスク")

    assert note.stat().st_mtime == before


def test_removing_the_steps_empties_the_section(client, process_row, note):
    row, design, build = process_row
    client.delete(f"/api/tasks/{design['id']}")
    assert section(note) == [f"- [ ] 組立 🆔 g{build['id']} 📅 2026-12-09"]

    client.delete(f"/api/tasks/{row['id']}")

    assert section(note) == []
    assert "メモ" in note.read_text(encoding="utf-8")


def test_checking_in_the_note_completes_the_step(client, db, process_row, note):
    _, design, build = process_row
    note.write_text(
        note.read_text(encoding="utf-8").replace(f"- [ ] 設計 🆔 g{design['id']} 📅 2026-12-04", f"- [x] 設計 🆔 g{design['id']} 📅 2026-12-04 ✅ 2026-12-02"),
        encoding="utf-8",
    )
    sequence = update_sequence.current()

    response = client.post("/api/obsidian/steps/notify", json={"path": str(note)})

    assert response.status_code == 200
    assert response.json() == {"changed_step_ids": [design["id"]], "redmine_issue_id": None}
    assert db.get(TaskModel, design["id"]).progress == 1.0
    assert db.get(TaskModel, build["id"]).progress == 0.0
    assert update_sequence.current() == sequence + 1
    # Tasks が書いた ✅ の日付はそのまま
    assert section(note)[0] == f"- [x] 設計 🆔 g{design['id']} 📅 2026-12-04 ✅ 2026-12-02"


def test_unchecking_in_the_note_reopens_the_step(client, db, process_row, note):
    _, design, _ = process_row
    client.put(f"/api/tasks/{design['id']}", json={"progress": 1})
    note.write_text(note.read_text(encoding="utf-8").replace("- [x] 設計", "- [ ] 設計"), encoding="utf-8")

    response = client.post("/api/obsidian/steps/notify", json={"path": str(note)})

    assert response.json() == {"changed_step_ids": [design["id"]], "redmine_issue_id": None}
    assert db.get(TaskModel, design["id"]).progress == 0.0
    assert section(note)[0] == f"- [ ] 設計 🆔 g{design['id']} 📅 2026-12-04"


def test_unchecking_an_older_note_does_not_reopen_a_newer_completion(client, db, process_row, note):
    _, design, _ = process_row
    client.put(f"/api/tasks/{design['id']}", json={"progress": 1})
    note.write_text(note.read_text(encoding="utf-8").replace("- [x] 設計", "- [ ] 設計"), encoding="utf-8")
    set_old_mtime(note)  # ノートの変更の方が、ガントで完了にしたより前

    response = client.post("/api/obsidian/steps/notify", json={"path": str(note)})

    assert response.json() == {"changed_step_ids": [], "redmine_issue_id": None}
    assert db.get(TaskModel, design["id"]).progress == 1.0


def test_names_dates_extra_lines_and_cancelled_marks_are_not_imported(client, db, process_row, note):
    _, design, build = process_row
    content = note.read_text(encoding="utf-8")
    content = content.replace(f"- [ ] 設計 🆔 g{design['id']} 📅 2026-12-04", f"- [-] 設計を変えた 🆔 g{design['id']} 📅 2027-01-01")
    content = content.replace(END, "- [x] 足した行 📅 2026-12-20\n" + END)
    note.write_text(content, encoding="utf-8")
    sequence = update_sequence.current()

    response = client.post("/api/obsidian/steps/notify", json={"path": str(note)})

    assert response.json() == {"changed_step_ids": [], "redmine_issue_id": None}
    step = db.get(TaskModel, design["id"])
    assert (step.text, step.end_date, step.progress) == ("設計", "2026-12-05 00:00:00", 0.0)
    assert db.get(TaskModel, build["id"]).progress == 0.0
    assert update_sequence.current() == sequence


def test_notify_ignores_notes_that_are_not_synced(client, tmp_path):
    other = tmp_path / "other.md"
    other.write_text(f"{START}\n- [x] 何か 🆔 g1 📅 2026-12-01\n{END}\n", encoding="utf-8")

    assert client.post("/api/obsidian/steps/notify", json={"path": str(other)}).json() == {"changed_step_ids": [], "redmine_issue_id": None}
    assert client.post("/api/obsidian/steps/notify", json={"path": str(tmp_path / "none.md")}).json() == {"changed_step_ids": [], "redmine_issue_id": None}


def test_notify_matches_a_decomposed_unicode_path(client, db, process_row, note):
    _, design, _ = process_row
    note.write_text(note.read_text(encoding="utf-8").replace("- [ ] 設計", "- [x] 設計"), encoding="utf-8")

    response = client.post("/api/obsidian/steps/notify", json={"path": unicodedata.normalize("NFD", str(note))})

    assert response.json() == {"changed_step_ids": [design["id"]], "redmine_issue_id": None}


def test_sync_imports_checks_rewrites_notes_and_creates_the_list_note(client, db, process_row, note, tmp_path):
    _, design, build = process_row
    # ガントを起動していない間に、チェックを入れ、範囲の名前を書き換えた
    content = note.read_text(encoding="utf-8").replace("- [ ] 組立", "- [x] 組み立てた")
    note.write_text(content, encoding="utf-8")
    vault = note.parent

    response = client.post("/api/obsidian/steps/sync", params={"obsidian_home": str(vault)})

    body = response.json()
    list_note = vault / "03_Dataview" / "ガント工程.md"
    assert body == {"changed_step_ids": [build["id"]], "written_notes": 1, "created_list_note": str(list_note), "redmine_linked_task_ids": []}
    assert db.get(TaskModel, build["id"]).progress == 1.0
    assert section(note) == [
        f"- [ ] 設計 🆔 g{design['id']} 📅 2026-12-04",
        f"- [x] 組立 🆔 g{build['id']} 📅 2026-12-09 ✅ {TODAY}",
    ]
    assert "id regex matches /^g\\d+$/" in list_note.read_text(encoding="utf-8")

    # 一覧ノートは、あれば変えない
    list_note.write_text("自分で書き換えた\n", encoding="utf-8")
    body = client.post("/api/obsidian/steps/sync", params={"obsidian_home": str(vault)}).json()
    assert body == {"changed_step_ids": [], "written_notes": 0, "created_list_note": None, "redmine_linked_task_ids": []}
    assert list_note.read_text(encoding="utf-8") == "自分で書き換えた\n"


def test_sync_without_a_vault_does_not_create_the_list_note(client, tmp_path):
    body = client.post("/api/obsidian/steps/sync").json()
    assert body == {"changed_step_ids": [], "written_notes": 0, "created_list_note": None, "redmine_linked_task_ids": []}
    body = client.post("/api/obsidian/steps/sync", params={"obsidian_home": str(tmp_path / "none")}).json()
    assert body["created_list_note"] is None


def test_a_missing_note_is_skipped(client, create_task, tmp_path):
    row = create_task("工程行")
    create_task("工程", parent=row["id"])
    response = client.put(f"/api/tasks/{row['id']}", json={"hyperlink": str(tmp_path / "消えた.md")})
    assert response.status_code == 200
    assert client.post("/api/obsidian/steps/sync").json()["written_notes"] == 0
    # ノート（.md）でないリンクの工程行は同期しない
    client.put(f"/api/tasks/{row['id']}", json={"hyperlink": "https://example.com/page"})
    assert client.post("/api/obsidian/steps/sync").json()["written_notes"] == 0


def test_parse_and_place_section():
    content = "前\n" + START + "\n説明の行\n- [x] A 🆔 g1 📅 2026-12-01 ✅ 2026-11-30\n- [/] B 🆔 g2\n* [ ] C 🆔 g3\n- [ ] D 🆔 g4x\n" + END + "\n後\n"

    assert obsidian_steps.parse_section(content) == {
        1: obsidian_steps.NoteStep(done=True, done_date="2026-11-30"),
        2: obsidian_steps.NoteStep(done=False, done_date=None),
        3: obsidian_steps.NoteStep(done=False, done_date=None),
    }
    assert obsidian_steps.parse_section("範囲なし\n") is None
    assert obsidian_steps.parse_section(START + "\n終わりの印が無い\n") is None
    # 範囲は先頭へ移す（見出しを付ける）。範囲の外の行はそのまま
    assert obsidian_steps.place_section(content, ["- [ ] E"]) == f"## 工程\n{START}\n- [ ] E\n{END}\n\n前\n後\n"
    assert obsidian_steps.place_section("", []) == f"## 工程\n{START}\n{END}\n"


SECTION = ["## 工程", START, "- [ ] A", END]


@pytest.mark.parametrize(
    ("before", "after"),
    [
        # プロパティの直後
        (["---", "tags:", "---", "", "# 題", "本文"], ["---", "tags:", "---", "", *SECTION, "", "# 題", "本文"]),
        # 「# 概要」があれば、その本文（小見出しを含む）の後ろ、次の見出し1の手前
        (
            ["---", "a: 1", "---", "# 概要", "これは概要", "## 背景", "背景", "# メモ", "メモ本文"],
            ["---", "a: 1", "---", "# 概要", "これは概要", "## 背景", "背景", "", *SECTION, "", "# メモ", "メモ本文"],
        ),
        # 概要の後ろに見出し1が無ければ末尾
        (["# 概要", "概要だけ"], ["# 概要", "概要だけ", "", *SECTION]),
        # コードブロックの中の # は見出しとみなさない
        (
            ["# 概要", "```", "# 見出しではない", "```", "続き", "# 次"],
            ["# 概要", "```", "# 見出しではない", "```", "続き", "", *SECTION, "", "# 次"],
        ),
        # 「# 概要メモ」は概要ではない。プロパティも無ければ先頭
        (["# 概要メモ", "本文"], [*SECTION, "", "# 概要メモ", "本文"]),
        # 末尾にあった範囲は、決まった位置へ移す（空行が重ならない）
        (
            ["---", "x: 1", "---", "", "本文", "", "## 工程", START, "- [ ] 古い", END],
            ["---", "x: 1", "---", "", *SECTION, "", "本文"],
        ),
    ],
)
def test_place_section_positions(before, after):
    content = "\n".join(before) + "\n"
    placed = obsidian_steps.place_section(content, ["- [ ] A"])

    assert placed == "\n".join(after) + "\n"
    # 何度置いても変わらない（同じなら書き直さない）
    assert obsidian_steps.place_section(placed, ["- [ ] A"]) == placed


def test_a_section_at_the_bottom_moves_under_the_overview_on_the_next_write(client, process_row, note):
    _, design, _ = process_row
    old_block = "\n".join(["## 工程", START, *section(note), END])
    # 前の版で末尾に足された範囲と、あとから書いた「# 概要」
    note.write_text(f"---\ntags:\n---\n# 概要\nまとめ\n# メモ\n本文\n\n{old_block}\n", encoding="utf-8")

    client.put(f"/api/tasks/{design['id']}", json={"text": "設計2"})

    content = note.read_text(encoding="utf-8")
    assert content.startswith(f"---\ntags:\n---\n# 概要\nまとめ\n\n## 工程\n{START}\n- [ ] 設計2 ")
    assert content.endswith(f"{END}\n\n# メモ\n本文\n")
    assert content.count("## 工程") == 1


def test_a_note_without_the_section_or_path_is_not_imported(client, process_row, note):
    note.write_text("範囲を消した\n", encoding="utf-8")
    assert client.post("/api/obsidian/steps/notify", json={"path": str(note)}).json() == {"changed_step_ids": [], "redmine_issue_id": None}
    assert client.post("/api/obsidian/steps/notify", json={"path": ""}).json() == {"changed_step_ids": [], "redmine_issue_id": None}


def test_unreadable_or_unwritable_notes_are_skipped(client, db, monkeypatch, process_row, note):
    row, design, _ = process_row

    def fail(*args, **kwargs):
        raise OSError("locked")

    monkeypatch.setattr(obsidian_steps.os, "replace", fail)
    response = client.put(f"/api/tasks/{design['id']}", json={"text": "設計2"})
    assert response.status_code == 200  # 書けなくても、データの変更は成功する
    assert "設計2" not in note.read_text(encoding="utf-8")
    assert not [name for name in os.listdir(note.parent) if name.endswith(".tmp")]  # 一時ファイルは残さない

    monkeypatch.setattr(obsidian_steps, "_read", fail)
    assert client.post("/api/obsidian/steps/notify", json={"path": str(note)}).json() == {"changed_step_ids": [], "redmine_issue_id": None}
    assert client.post("/api/obsidian/steps/sync").json()["written_notes"] == 0
    # 同期しなくなった工程行のノートを空にするときも、読めなければ飛ばす
    assert client.delete(f"/api/tasks/{row['id']}").status_code == 200


def test_a_failed_note_update_does_not_fail_the_response(client, monkeypatch, process_row):
    _, design, _ = process_row

    def broken(db, force=False):
        raise RuntimeError("broken")

    monkeypatch.setattr(obsidian_steps, "write_changed_notes", broken)
    assert client.put(f"/api/tasks/{design['id']}", json={"progress": 1}).status_code == 200


def test_a_cloned_row_does_not_take_over_the_note(client, process_row, note):
    row, design, build = process_row
    expected = section(note)

    client.post(f"/api/tasks/{row['id']}/clone")  # 複製はノートのリンクも写す
    client.put(f"/api/tasks/{design['id']}", json={"text": "設計A"})

    assert section(note) == [expected[0].replace("設計", "設計A"), expected[1]]


def test_the_row_named_in_the_note_file_wins_over_an_older_row(client, create_task, tmp_path):
    older = create_task("古い工程行")
    create_task("古い工程", parent=older["id"])
    newer = create_task("ノートの工程行")
    step = create_task("ノートの工程", parent=newer["id"])
    path = tmp_path / f"ノートの工程行【{newer['id']}】.md"
    path.write_text("", encoding="utf-8")

    client.put(f"/api/tasks/{older['id']}", json={"hyperlink": str(path)})
    client.put(f"/api/tasks/{newer['id']}", json={"hyperlink": str(path)})

    assert [line.split(" 📅")[0] for line in section(path)] == [f"- [ ] ノートの工程 🆔 g{step['id']}"]


def test_a_removed_end_marker_never_eats_the_notes_below(client, process_row, note):
    _, design, _ = process_row
    note.write_text(note.read_text(encoding="utf-8").replace(END + "\n", "") + "大事なメモ\n", encoding="utf-8")

    client.put(f"/api/tasks/{design['id']}", json={"text": "設計A"})
    client.put(f"/api/tasks/{design['id']}", json={"text": "設計B"})

    content = note.read_text(encoding="utf-8")
    assert "大事なメモ" in content
    assert section(note)[0].startswith("- [ ] 設計B ")
    assert content.count(END) == 1


def test_a_note_renamed_in_obsidian_is_relinked_when_it_reports_a_change(client, db, process_row, note):
    row, design, _ = process_row
    renamed = note.with_name(f"名前を変えた【{row['id']}】.md")
    note.rename(renamed)
    renamed.write_text(renamed.read_text(encoding="utf-8").replace("- [ ] 設計", "- [x] 設計"), encoding="utf-8")
    sequence = update_sequence.current()

    response = client.post("/api/obsidian/steps/notify", json={"path": str(renamed)})

    assert response.json() == {"changed_step_ids": [design["id"]], "redmine_issue_id": None}
    assert db.get(TaskModel, row["id"]).hyperlink == str(renamed)
    assert update_sequence.current() == sequence + 1


def test_a_renamed_note_is_not_relinked_while_the_row_still_has_its_note(client, db, process_row, note):
    row, _, _ = process_row
    other = note.with_name(f"別のノート【{row['id']}】.md")
    other.write_text(f"{START}\n{END}\n", encoding="utf-8")
    third = note.with_name("【999】.md")
    third.write_text(f"{START}\n{END}\n", encoding="utf-8")

    assert client.post("/api/obsidian/steps/notify", json={"path": str(other)}).json() == {"changed_step_ids": [], "redmine_issue_id": None}
    assert client.post("/api/obsidian/steps/notify", json={"path": str(third)}).json() == {"changed_step_ids": [], "redmine_issue_id": None}
    assert db.get(TaskModel, row["id"]).hyperlink == str(note)
