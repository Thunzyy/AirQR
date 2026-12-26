"""Run from the repo root with PYTHONPATH=services/sync-server python3 -B tests/tools/benchmark_retention.py."""

from datetime import datetime, timezone
from pathlib import Path
from statistics import median
from tempfile import TemporaryDirectory
from time import perf_counter

from sync_server.retention import RetentionSweepResult, apply_retention
from sync_server.sqlite_storage import SqliteStorage


def measure(total: int, expired: int) -> float:
    with TemporaryDirectory() as root:
        storage = SqliteStorage(Path(root))
        storage.ensure_dirs()
        with storage.db.connection() as conn:
            conn.executemany(
                """INSERT INTO history_items (id, filename, created_at, updated_at)
                   VALUES (?, 'test', '2020-01-01T12:00:00Z', ?)""",
                (
                    (str(i), "2020-01-01T12:00:00Z" if i < expired else "2026-01-01T00:00:00Z")
                    for i in range(total)
                ),
            )

        now = datetime(2026, 1, 1, tzinfo=timezone.utc)
        start = perf_counter()
        result = apply_retention(
            storage, retention_incomplete_days=7, retention_history_days=30, now=now
        )
        elapsed_ms = (perf_counter() - start) * 1000

        assert result == RetentionSweepResult(deleted_history_items=expired)
        assert {item["id"] for item in storage.list_history_items()} == {
            str(i) for i in range(expired, total)
        }
        return elapsed_ms


if __name__ == "__main__":
    for total, expired in [(100, 100), (10_000, 100), (1_000, 1_000)]:
        samples = [round(measure(total, expired), 3) for _ in range(3)]
        print(f"{expired}/{total} expired: median {median(samples)} ms {samples}", flush=True)
