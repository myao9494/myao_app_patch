"""
工程行（kind_task = 4）の共通の判定。

工程行は、子タスク（工程）を1つの行に並べて管理するタスク。種別は自動で決まる（models.py の
_sync_process_row_kinds）: 子を持つタスクは工程行に、子がなくなった工程行はタスクに戻る。
- 工程は、工程行を親とする親子の関係（オカレンス）の子。主でない親として工程行の下に置いたタスクも工程になる。
- 工程の順番は、工程行の中での並び順（オカレンスの sortorder）。
- 今の担当は、完了していない工程のうち、いちばん早く始まる工程（今の工程）のオーナー（開始日が同じなら並び順で前のもの）。
  工程がすべて完了したら、工程行そのものが完了。
"""
from typing import Iterable, Protocol

PROCESS_ROW_KIND = 4


class _TaskLike(Protocol):
    id: int
    parent: int | None
    kind_task: int | None
    owner_id: int | None
    progress: float | None
    sortorder: int | None
    start_date: str | None


def is_process_row(task: _TaskLike) -> bool:
    return (task.kind_task or 1) == PROCESS_ROW_KIND


def can_have_steps(task: _TaskLike) -> bool:
    """工程を足せるか（タスクか工程行）。タスクに最初の工程を足すと工程行になる。"""
    return (task.kind_task or 1) in (1, PROCESS_ROW_KIND)


def is_done(task: _TaskLike) -> bool:
    return (task.progress or 0.0) >= 1.0


class _OccurrenceLike(Protocol):
    id: int
    parent_id: int
    child_id: int
    sortorder: int | None


def ordered_steps(
    row: _TaskLike,
    tasks: Iterable[_TaskLike],
    occurrences: Iterable[_OccurrenceLike],
) -> list[_TaskLike]:
    """
    工程行の工程（工程行を親とするオカレンスの子）を、オカレンスの並び順（同じならオカレンスIDの順）で返す。
    """
    by_id = {task.id: task for task in tasks}
    children = sorted(
        (occurrence for occurrence in occurrences if occurrence.parent_id == row.id),
        key=lambda occurrence: (occurrence.sortorder or 0, occurrence.id),
    )
    return [by_id[occurrence.child_id] for occurrence in children if occurrence.child_id in by_id]


def shift_targets(steps: list[_TaskLike]) -> list[_TaskLike]:
    """
    工程行を丸ごと動かすときに動かす工程。完了した工程は動かさず、未完了の工程だけを動かす。
    すべて完了しているときは、全部を動かす（終わった工程行も動かせるように）。
    """
    return [step for step in steps if not is_done(step)] or steps


def current_step(steps: list[_TaskLike]) -> _TaskLike | None:
    """
    今の工程: 完了していない工程のうち、いちばん早く始まるもの（開始日が同じなら並び順で前のもの。すべて完了なら None）。
    バーを動かして工程の前後が入れ替わったら、前に来た方が今の工程になる。
    """
    unfinished = [step for step in steps if not is_done(step)]
    # 日付は 'YYYY-MM-DD HH:mm:ss' なので、文字列の大小で前後を比べられる。min は同じ値なら先のものを返す
    return min(unfinished, key=lambda step: step.start_date or "", default=None)


def current_owner_id(row: _TaskLike, steps: list[_TaskLike]) -> int:
    """工程行の今の担当。工程がない・すべて完了なら、工程行自身のオーナー。"""
    step = current_step(steps)
    return (step.owner_id if step is not None else row.owner_id) or 0


def is_row_done(row: _TaskLike, steps: list[_TaskLike]) -> bool:
    """工程があれば「すべて完了か」、なければ工程行自身の進捗で判定する。"""
    if steps:
        return all(is_done(step) for step in steps)
    return is_done(row)
