from __future__ import annotations

from contextlib import contextmanager
from datetime import datetime, timedelta, timezone
from pathlib import Path

from sync_server.retention import RetentionSweepResult, apply_retention
from sync_server.sqlite_storage import SqliteStorage
from sync_server.storage import Storage


class _FakeStorage:
    def __init__(self, *, sessions: list[dict], history_items: list[dict]) -> None:
        self._sessions = sessions
        self._history_items = history_items
        self.deleted_sessions: list[str] = []
        self.deleted_history_items: list[str] = []

    def list_sessions(self) -> list[dict]:
        return list(self._sessions)

    def delete_session(self, session_id: str) -> bool:
        self.deleted_sessions.append(session_id)
        return True

    def list_history_items(self) -> list[dict]:
        return list(self._history_items)

    def delete_history_item(self, history_id: str) -> bool:
        self.deleted_history_items.append(history_id)
        return True


def _iso_at(now: datetime, *, days_ago: int) -> str:
    return (now - timedelta(days=days_ago)).strftime("%Y-%m-%dT%H:%M:%SZ")


def test_apply_retention_deletes_old_incomplete_sessions_and_expired_history() -> None:
    now = datetime(2026, 4, 5, tzinfo=timezone.utc)
    storage = _FakeStorage(
        sessions=[
            {
                "sessionId": "scan-old-incomplete",
                "status": "active",
                "completed": False,
                "updatedAt": _iso_at(now, days_ago=10),
            },
            {
                "sessionId": "scan-old-complete",
                "status": "complete",
                "completed": True,
                "updatedAt": _iso_at(now, days_ago=10),
            },
            {
                "sessionId": "scan-fresh",
                "status": "active",
                "completed": False,
                "updatedAt": _iso_at(now, days_ago=2),
            },
        ],
        history_items=[
            {
                "historyId": "history-old",
                "updatedAt": _iso_at(now, days_ago=31),
            },
            {
                "historyId": "history-fresh",
                "updatedAt": _iso_at(now, days_ago=5),
            },
        ],
    )

    result = apply_retention(
        storage,
        retention_incomplete_days=7,
        retention_history_days=30,
        now=now,
    )

    assert result == RetentionSweepResult(
        deleted_incomplete_sessions=1,
        deleted_history_items=1,
    )
    assert storage.deleted_sessions == ["scan-old-incomplete"]
    assert storage.deleted_history_items == ["history-old"]


def test_apply_retention_prefers_updated_at_over_created_at() -> None:
    now = datetime(2026, 4, 5, tzinfo=timezone.utc)
    storage = _FakeStorage(
        sessions=[
            {
                "sessionId": "scan-updated-recently",
                "status": "active",
                "completed": False,
                "createdAt": _iso_at(now, days_ago=20),
                "updatedAt": _iso_at(now, days_ago=1),
            },
        ],
        history_items=[
            {
                "historyId": "history-updated-recently",
                "createdAt": _iso_at(now, days_ago=40),
                "updatedAt": _iso_at(now, days_ago=2),
            },
        ],
    )

    result = apply_retention(
        storage,
        retention_incomplete_days=7,
        retention_history_days=30,
        now=now,
    )

    assert result == RetentionSweepResult(
        deleted_incomplete_sessions=0,
        deleted_history_items=0,
    )
    assert storage.deleted_sessions == []
    assert storage.deleted_history_items == []


def test_apply_retention_keeps_all_history_when_history_retention_is_disabled() -> None:
    now = datetime(2026, 11, 9, tzinfo=timezone.utc)
    storage = _FakeStorage(
        sessions=[],
        history_items=[{"historyId": "history-ancient", "updatedAt": _iso_at(now, days_ago=400)}],
    )

    result = apply_retention(
        storage,
        retention_incomplete_days=14,
        retention_history_days=None,
        now=now,
    )

    assert storage.deleted_history_items == []
    assert result == RetentionSweepResult(deleted_incomplete_sessions=0, deleted_history_items=0)


def _sweep(storage: SqliteStorage | Storage, days: int | None = 30) -> RetentionSweepResult:
    return apply_retention(
        storage,
        retention_incomplete_days=7,
        retention_history_days=days,
        now=datetime(2026, 1, 31, tzinfo=timezone.utc),
    )


def test_sqlite_retention_preserves_timestamp_policy_and_files(tmp_path: Path) -> None:
    storage = SqliteStorage(tmp_path)
    old = "2020-01-01T00:00:00Z"
    with storage.db.connection() as conn:
        conn.executemany(
            """INSERT INTO history_items (id, filename, created_at, updated_at)
               VALUES (?, 'test', ?, ?)""",
            [
                ("before", old, "2026-01-01T00:59:59+01:00"),
                ("boundary", old, "2026-01-01T01:00:00+01:00"),
                ("naive", old, "2026-01-01T00:00:00"),
                ("fallback", old, ""),
                ("invalid", old, "not a date"),
                ("missing", "", ""),
            ],
        )
    path = storage.save_history_file("before", "test.bin", b"data")

    assert _sweep(storage, None) == RetentionSweepResult()
    assert _sweep(storage) == RetentionSweepResult(deleted_history_items=2)
    assert _sweep(storage) == RetentionSweepResult()
    assert path.read_bytes() == b"data"
    with storage.db.connection() as conn:
        rows = conn.execute("SELECT id, deleted_at FROM history_items").fetchall()
    assert len(rows) == 6
    assert {row["id"] for row in rows if row["deleted_at"]} == {"before", "fallback"}


def test_json_retention_still_removes_expired_directories(tmp_path: Path) -> None:
    storage = Storage(tmp_path)
    old = {"createdAt": "2020-01-01T00:00:00Z"}
    storage.write_history_item("expired", old)
    storage.write_session("active", old)
    storage.write_session("done", {**old, "completed": True})

    result = _sweep(storage)

    assert result == RetentionSweepResult(deleted_incomplete_sessions=1, deleted_history_items=1)
    assert not storage.history_dir("expired").exists()
    assert not storage.session_dir("active").exists()
    assert storage.session_dir("done").exists()


def test_sqlite_retention_skips_concurrent_changes(tmp_path: Path, monkeypatch) -> None:
    storage = SqliteStorage(tmp_path)
    with storage.db.connection() as conn:
        conn.executemany(
            """INSERT INTO history_items (id, filename, created_at, updated_at)
               VALUES (?, 'test', '2020-01-01', ?)""",
            [
                ("stale", "2020-01-01"),
                ("updated", "2020-01-01"),
                ("removed", "2020-01-01"),
                ("fallback", ""),
            ],
        )
    read_items = storage.list_history_items

    def read_then_modify():
        items = read_items()
        with storage.db.connection() as conn:
            conn.execute("UPDATE history_items SET updated_at = '2026-01-31' WHERE id = 'updated'")
            conn.execute("UPDATE history_items SET created_at = '2026-01-31' WHERE id = 'fallback'")
            conn.execute("UPDATE history_items SET deleted_at = '2026-01-31' WHERE id = 'removed'")
        return items

    monkeypatch.setattr(storage, "list_history_items", read_then_modify)
    result = _sweep(storage)

    assert result == RetentionSweepResult(deleted_history_items=1)
    assert {item["id"] for item in read_items()} == {"updated", "fallback"}


def test_sqlite_retention_bounds_write_transactions(tmp_path: Path, monkeypatch) -> None:
    storage = SqliteStorage(tmp_path)
    with storage.db.connection() as conn:
        conn.executemany(
            "INSERT INTO history_items (id, filename, updated_at) VALUES (?, 'test', '2020-01-01')",
            ((str(i),) for i in range(513)),
        )
    connection = storage.db.connection
    writes: list[int] = []

    @contextmanager
    def track_writes():
        with connection() as conn:
            def on_statement(sql: str) -> None:
                if sql == "COMMIT":
                    writes.append(conn.total_changes)

            conn.set_trace_callback(on_statement)
            yield conn

    monkeypatch.setattr(storage.db, "connection", track_writes)
    result = _sweep(storage)

    assert result == RetentionSweepResult(deleted_history_items=513)
    assert writes == [256, 256, 1]


def test_resolve_history_retention_prefers_the_saved_setting() -> None:
    from sync_server.retention import resolve_history_retention

    assert resolve_history_retention({"retention": {"historyDays": 45}}, default_days=90) == (45, "settings")
    assert resolve_history_retention({"retention": {"historyDays": None}}, default_days=90) == (None, "settings")


def test_resolve_history_retention_falls_back_to_the_server_default() -> None:
    from sync_server.retention import resolve_history_retention

    assert resolve_history_retention({}, default_days=90) == (90, "server-default")
    assert resolve_history_retention({"retention": {}}, default_days=90) == (90, "server-default")
    # 0 used to wipe every entry; it now means "never delete".
    assert resolve_history_retention({}, default_days=0) == (None, "server-default")
    # A corrupt saved value must not delete anything unexpected.
    assert resolve_history_retention({"retention": {"historyDays": "7"}}, default_days=90) == (90, "server-default")


def test_validate_retention_settings_accepts_days_or_never() -> None:
    from sync_server.retention import validate_retention_settings

    assert validate_retention_settings({"historyDays": 1}) is None
    assert validate_retention_settings({"historyDays": 3650}) is None
    assert validate_retention_settings({"historyDays": None}) is None


def test_validate_retention_settings_rejects_out_of_range_values() -> None:
    from sync_server.retention import validate_retention_settings

    for invalid in ({"historyDays": 0}, {"historyDays": 3651}, {"historyDays": -5},
                    {"historyDays": 1.5}, {"historyDays": True}, {"historyDays": "30"},
                    {}, {"historyDays": 30, "other": 1}, "30", None):
        assert validate_retention_settings(invalid) is not None, invalid
