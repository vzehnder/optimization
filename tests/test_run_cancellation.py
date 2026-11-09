import json
import sqlite3
import subprocess
import sys
import tempfile
import threading
import time
import unittest
from pathlib import Path
from types import SimpleNamespace
from unittest.mock import patch

from fastapi.testclient import TestClient

from app.main import create_app
from app.persistence import AnalystStore
from app.run_cancellation import RunCancelled, ensure_cancelled_status, run_cancellable
from app.run_progress import read_run_progress
from app.runner import JuliaRunExecutor, LocalRunQueue
from tests.test_manual_runs import (
    AcceptingRunValidationService, RecordingRunQueue, StubValidationService,
    create_persisted_scenario_version,
)


class RunCancellationTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.root = Path(self.temp.name)
        self.database_url = f"sqlite:///{self.root / 'runs.sqlite'}"
        self.store = AnalystStore(self.database_url)
        self.version = create_persisted_scenario_version(self.store)
        self.run = self.store.create_run(scenario_version_id=self.version["id"])

    def tearDown(self):
        self.store.close()
        self.temp.cleanup()

    def cancel(self):
        return self.store.cancel_run(self.run["id"], actor="analyst@example.test")

    def test_queued_cancel_survives_reopen_and_never_starts(self):
        cancelled = self.cancel()
        self.assertEqual(cancelled["status"], "cancelled")
        self.assertIsNone(cancelled["started_at"])
        self.assertIsNotNone(cancelled["finished_at"])
        self.assertEqual(cancelled["error_payload"]["cancelled_by"], "analyst@example.test")
        with patch("app.runner.JuliaValidationService") as validation:
            executor = JuliaRunExecutor(store=self.store, artifact_root=self.root / "artifacts")
            self.assertEqual(executor.execute(self.run["id"])["status"], "cancelled")
            validation.assert_not_called()
        self.store.close()
        self.store = AnalystStore(self.database_url)
        self.assertEqual(self.store.get_run(self.run["id"])["status"], "cancelled")
        progress = read_run_progress(cancelled, self.root)
        self.assertEqual(progress["stage"], "cancelled")
        self.assertEqual(progress["events"][-1]["stage"], "cancelled")

    def test_cancel_is_idempotent_and_worker_cannot_overwrite_it(self):
        self.store.mark_run_running(self.run["id"], workspace_path=str(self.root), input_snapshot_path="input.json")
        cancelled = self.cancel()
        self.assertIsNotNone(cancelled["duration_seconds"])
        self.assertEqual(self.cancel()["finished_at"], cancelled["finished_at"])
        self.store.mark_run_running(self.run["id"], workspace_path="new", input_snapshot_path="new")
        self.store.mark_run_failed(self.run["id"], exit_code=1, stdout="", stderr="", error_payload={"message": "late failure"})
        self.store.mark_run_succeeded(self.run["id"], exit_code=0, stdout="", stderr="", success_payload={}, output_dir=None, summary_path=None)
        self.assertEqual(self.store.get_run(self.run["id"]), cancelled)

    def test_validation_cancellation_prevents_solver_start(self):
        validation = AcceptingRunValidationService()
        with patch.object(validation, "validate_file", side_effect=lambda path: (self.cancel(), AcceptingRunValidationService().validate_file(path))[1]):
            with patch("subprocess.run") as runner:
                executor = JuliaRunExecutor(store=self.store, artifact_root=self.root, validation_service=validation, runner=runner)
                self.assertEqual(executor.execute(self.run["id"])["status"], "cancelled")
                runner.assert_not_called()

    def test_cancelled_solver_result_is_never_indexed(self):
        def runner(*args, **kwargs):
            self.cancel()
            return subprocess.CompletedProcess(args[0], 0, '{"status":"ok"}', "")
        executor = JuliaRunExecutor(store=self.store, artifact_root=self.root, validation_service=AcceptingRunValidationService(), runner=runner)
        with patch.object(executor, "_index_succeeded_run_results") as index:
            self.assertEqual(executor.execute(self.run["id"])["status"], "cancelled")
            index.assert_not_called()

    def test_api_cancel_is_durable_and_rejects_finished_and_unknown_runs(self):
        app = create_app(database_url=self.database_url, validation_service=StubValidationService(), run_queue=RecordingRunQueue(), artifact_root=self.root)
        with TestClient(app) as client:
            response = client.post(f"/api/runs/{self.run['id']}/cancel")
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json()["run"]["status"], "cancelled")
            self.assertEqual(client.get(f"/api/runs/{self.run['id']}").json()["run"]["status"], "cancelled")
            self.assertEqual(client.post(f"/api/runs/{self.run['id']}/cancel").status_code, 200)
            self.assertEqual(client.get(f"/api/runs/{self.run['id']}/results").status_code, 409)
            self.assertEqual(client.post("/api/runs/999999/cancel").status_code, 404)
            completed = self.store.create_run(scenario_version_id=self.version["id"])
            self.store.mark_run_failed(completed["id"], exit_code=1, stdout="", stderr="", error_payload={})
            self.assertEqual(client.post(f"/api/runs/{completed['id']}/cancel").status_code, 409)
            self.assertEqual(self.store.get_run(completed["id"])["status"], "failed")

    def test_cancel_interrupts_worker_and_queue_continues(self):
        started = self.root / "started"
        next_run = self.store.create_run(scenario_version_id=self.version["id"])
        class Executor(JuliaRunExecutor):
            def _run_julia(inner, input_path, output_root, *, run_id):
                if run_id == next_run["id"]:
                    return subprocess.CompletedProcess([], 0, '{"status":"ok"}', "")
                return run_cancellable(
                    [sys.executable, "-c", "import pathlib,sys,time; pathlib.Path(sys.argv[1]).touch(); print('started', flush=True); time.sleep(30)", str(started)],
                    cancelled=lambda: inner._cancelled(run_id), cwd=str(self.root), capture_output=True, text=True, timeout=20,
                )
        executor = Executor(store=self.store, artifact_root=self.root, validation_service=AcceptingRunValidationService())
        queue = LocalRunQueue(executor=executor)
        try:
            queue.enqueue(self.run["id"])
            queue.enqueue(next_run["id"])
            deadline = time.monotonic() + 5
            while not started.exists() and time.monotonic() < deadline:
                time.sleep(0.02)
            self.assertTrue(started.exists())
            self.cancel()
            while self.store.get_run(next_run["id"])["status"] == "queued" and time.monotonic() < deadline:
                time.sleep(0.02)
            queue._thread.join(timeout=0.1)
            self.assertEqual(self.store.get_run(self.run["id"])["status"], "cancelled")
            self.assertEqual(self.store.get_run(next_run["id"])["status"], "succeeded")
            self.assertIn("started", (self.root / "runs" / str(self.run["id"]) / "logs" / "stdout.log").read_text())
        finally:
            self.cancel()
            queue.stop()


class CancellationProcessTests(unittest.TestCase):
    def test_subprocess_and_children_stop_on_cancel(self):
        with tempfile.TemporaryDirectory() as folder:
            marker = Path(folder) / "heartbeat"
            child = "import pathlib,sys,time; p=pathlib.Path(sys.argv[1]);\nwhile True: p.write_text(str(time.time())); time.sleep(.03)"
            parent = "import subprocess,sys,time; subprocess.Popen([sys.executable,'-c',sys.argv[1],sys.argv[2]]); print('parent ready',flush=True); time.sleep(30)"
            with self.assertRaises(RunCancelled) as caught:
                run_cancellable([sys.executable, "-c", parent, child, str(marker)], cancelled=marker.exists, cwd=folder, capture_output=True, text=True, timeout=10)
            self.assertIn("parent ready", caught.exception.stdout)
            value = marker.read_text()
            time.sleep(0.15)
            self.assertEqual(marker.read_text(), value)

    def test_timeout_still_terminates_process(self):
        with self.assertRaises(subprocess.TimeoutExpired):
            run_cancellable([sys.executable, "-c", "import time; time.sleep(30)"], cancelled=lambda: False, cwd=None, capture_output=True, text=True, timeout=0.1)

    def test_old_sqlite_schema_migrates_without_losing_history_or_references(self):
        connection = sqlite3.connect(":memory:")
        connection.row_factory = sqlite3.Row
        connection.executescript("""
            PRAGMA foreign_keys = ON;
            CREATE TABLE runs (id INTEGER PRIMARY KEY AUTOINCREMENT, status TEXT CHECK (status IN ('queued', 'running', 'succeeded', 'failed')));
            CREATE TABLE artifacts (run_id INTEGER REFERENCES runs(id) ON DELETE CASCADE);
            CREATE INDEX idx_runs_status ON runs(status);
            CREATE VIEW history AS SELECT * FROM runs;
            INSERT INTO runs VALUES (1, 'succeeded'), (8, 'running'), (20, 'failed');
            INSERT INTO artifacts VALUES (1);
            DELETE FROM runs WHERE id = 20;
        """)
        store = SimpleNamespace(connection=connection, database_backend="sqlite")
        ensure_cancelled_status(store)
        ensure_cancelled_status(store)
        connection.execute("UPDATE runs SET status = 'cancelled' WHERE id = 8")
        connection.execute("INSERT INTO runs(status) VALUES ('queued')")
        self.assertEqual(connection.execute("SELECT MAX(id) FROM history").fetchone()[0], 21)
        self.assertEqual(connection.execute("SELECT run_id FROM artifacts").fetchone()[0], 1)
        self.assertEqual(connection.execute("PRAGMA foreign_keys").fetchone()[0], 1)
        self.assertEqual(connection.execute("PRAGMA foreign_key_check").fetchall(), [])
        self.assertEqual(connection.execute("PRAGMA index_list(runs)").fetchone()[1], "idx_runs_status")
        connection.close()
