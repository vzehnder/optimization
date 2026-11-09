"""Persisted run cancellation and interruptible, isolated worker processes."""
from __future__ import annotations

import os
import re
import signal
import subprocess
import time
from typing import Callable


RUN_STATUS_CHECK = "CHECK (status IN ('queued', 'running', 'succeeded', 'failed', 'cancelled'))"


def ensure_cancelled_status(store) -> None:
    connection = store.connection
    if store.database_backend == "postgresql":
        with connection.transaction():
            # Serialize startup migrations across workers before inspecting the constraint.
            connection.execute("LOCK TABLE runs IN ACCESS EXCLUSIVE MODE")
            constraints = connection.execute(
                "SELECT conname, pg_get_constraintdef(oid) AS definition FROM pg_constraint "
                "WHERE conrelid = 'runs'::regclass AND contype = 'c'"
            ).fetchall()
            for constraint in constraints:
                definition = constraint["definition"]
                if re.search(r"\bstatus\b", definition) and "'cancelled'" not in definition:
                    name = constraint["conname"].replace('"', '""')
                    connection.execute(f'ALTER TABLE runs DROP CONSTRAINT "{name}"')
                    connection.execute(f'ALTER TABLE runs ADD CONSTRAINT "{name}" {RUN_STATUS_CHECK}')
        return

    schema = connection.execute("SELECT sql FROM sqlite_master WHERE type = 'table' AND name = 'runs'").fetchone()["sql"]
    if "'cancelled'" in schema:
        return
    updated, count = re.subn(r"CHECK\s*\(status IN\s*\([^)]*\)\)", RUN_STATUS_CHECK, schema, flags=re.I)
    if count != 1:
        raise RuntimeError("Cannot migrate runs status constraint")
    connection.commit()
    legacy_alter = connection.execute("PRAGMA legacy_alter_table").fetchone()[0]
    connection.execute("PRAGMA foreign_keys = OFF")
    connection.execute("PRAGMA legacy_alter_table = ON")
    try:
        with connection:
            connection.execute("BEGIN IMMEDIATE")
            extras = connection.execute(
                "SELECT sql FROM sqlite_master WHERE tbl_name = 'runs' AND type IN ('index', 'trigger') AND sql IS NOT NULL"
            ).fetchall()
            sequence = connection.execute("SELECT seq FROM sqlite_sequence WHERE name = 'runs'").fetchone()
            temporary = re.sub(r'(CREATE TABLE\s+)(?:"runs"|runs)', r'\1runs_with_cancellation', updated, count=1, flags=re.I)
            connection.execute(temporary)
            connection.execute("INSERT INTO runs_with_cancellation SELECT * FROM runs")
            connection.execute("DROP TABLE runs")
            connection.execute("ALTER TABLE runs_with_cancellation RENAME TO runs")
            for extra in extras:
                connection.execute(extra["sql"])
            if sequence:
                connection.execute("UPDATE sqlite_sequence SET seq = MAX(seq, ?) WHERE name = 'runs'", (sequence["seq"],))
            if connection.execute("PRAGMA foreign_key_check").fetchall():
                raise RuntimeError("Run cancellation migration failed foreign key validation")
    finally:
        connection.execute("PRAGMA foreign_keys = ON")
        connection.execute(f"PRAGMA legacy_alter_table = {int(legacy_alter)}")


class RunCancelled(Exception):
    def __init__(self, stdout: str = "", stderr: str = ""):
        super().__init__("Run cancelled")
        self.stdout = stdout
        self.stderr = stderr


def _stop_process(process: subprocess.Popen) -> None:
    if process.poll() is not None:
        return
    if os.name == "nt":
        # Julia may own solver children; terminate only this worker's process tree.
        try:
            subprocess.run(
                ["taskkill", "/PID", str(process.pid), "/T", "/F"],
                capture_output=True, timeout=5, creationflags=subprocess.CREATE_NO_WINDOW,
            )
        finally:
            if process.poll() is None:
                process.kill()
    else:
        try:
            os.killpg(process.pid, signal.SIGKILL)
        except ProcessLookupError:
            pass


def run_cancellable(command, *, cancelled: Callable[[], bool], cwd, capture_output, text, timeout, env=None):
    """The subprocess.run contract used by validation/solver, with durable cancellation."""
    if cancelled():
        raise RunCancelled()
    started = time.monotonic()
    flags = (subprocess.CREATE_NEW_PROCESS_GROUP | subprocess.CREATE_NO_WINDOW) if os.name == "nt" else 0
    process = subprocess.Popen(
        command, cwd=cwd, text=text, env=env,
        stdout=subprocess.PIPE if capture_output else None,
        stderr=subprocess.PIPE if capture_output else None,
        start_new_session=os.name != "nt", creationflags=flags,
    )
    try:
        while True:
            if cancelled():
                _stop_process(process)
                stdout, stderr = process.communicate()
                raise RunCancelled(stdout or "", stderr or "")
            remaining = timeout - (time.monotonic() - started)
            if remaining <= 0:
                _stop_process(process)
                stdout, stderr = process.communicate()
                raise subprocess.TimeoutExpired(command, timeout, output=stdout, stderr=stderr)
            try:
                stdout, stderr = process.communicate(timeout=min(0.2, remaining))
            except subprocess.TimeoutExpired:
                continue
            if cancelled():
                raise RunCancelled(stdout or "", stderr or "")
            return subprocess.CompletedProcess(command, process.returncode, stdout, stderr)
    finally:
        if process.poll() is None:
            _stop_process(process)
        process.wait()
