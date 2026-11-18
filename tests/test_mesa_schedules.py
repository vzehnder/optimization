"""Production scheduling through the authenticated mesa and dispatcher APIs."""
import unittest
import os
import threading
from concurrent.futures import ThreadPoolExecutor
from datetime import datetime, timezone
from zoneinfo import ZoneInfo

from app.auth import hash_password
from tests.auth_test_helpers import login_json_with_csrf, post_json_with_csrf, put_json_with_csrf
from tests import test_mesa_modes as modes


class ProductionSchedulesTests(unittest.TestCase):
    seed_desk = modes.MesaModesTests.setUp
    connect = modes.MesaModesTests.connect
    mesa = modes.MesaModesTests.mesa
    activation = modes.MesaModesTests.activation
    activate = modes.MesaModesTests.activate
    state = modes.MesaModesTests.state

    def setUp(self):
        self.seed_desk()
        self.production = self.activate()["production"]
        self.url = self.mesa + "/production/schedules"
        self.store.create_user(email="dispatch@example.local", display_name="Admin", role="admin",
                               password_hash=hash_password("dispatch password"))
        self.settings = {"cadence": "daily", "next_run_at": "2026-10-20T03:00:00+00:00",
                         "rolling_start_offset_hours": 0, "rolling_duration_hours": 168}

    def admin(self):
        login_json_with_csrf(self.client, "dispatch@example.local", "dispatch password")

    def create(self, **changes):
        response = post_json_with_csrf(self.client, self.url, {**self.settings, **changes})
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()

    def test_admin_creates_a_rolling_schedule_only_on_the_production_grid(self):
        self.assertEqual(post_json_with_csrf(self.client, self.url, self.settings).status_code, 403)
        self.admin()
        for changes in ({"rolling_duration_hours": 1.5}, {"next_run_at": "2026-10-20T03:30:00Z"}):
            response = post_json_with_csrf(self.client, self.url, {**self.settings, **changes})
            self.assertEqual(response.status_code, 400, response.text)
        self.assertEqual(post_json_with_csrf(self.client, self.url, {**self.settings,
            "variant_id": self.params["variant_id"]}).status_code, 422)
        schedule = self.create()
        listed = self.client.get(self.url).json()["schedules"]
        self.assertEqual([item["id"] for item in listed], [schedule["id"]])
        self.assertEqual(listed[0]["case_input_variant_id"], self.production["variant_id"])
        self.assertEqual(listed[0]["range_end"], "2026-10-27T03:00:00+00:00")

    def dispatch(self, now):
        response = post_json_with_csrf(self.client, "/api/admin/schedules/run-due", {"now": now})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()["ticks"]

    def test_dispatch_uses_the_same_executable_snapshot_as_the_manual_desk(self):
        self.admin()
        self.create(rolling_duration_hours=2)
        payload = {**self.payload, "variant_id": self.production["variant_id"]}
        preview = post_json_with_csrf(self.client, self.path + "/preview", payload).json()
        manual = post_json_with_csrf(self.client, self.path + "/runs", {**payload,
            "expected_preparation_hash": preview["preparation_hash"], "idempotency_key": "manual"}).json()
        [tick] = self.dispatch(self.settings["next_run_at"])
        self.assertEqual(tick["status"], "queued", tick.get("error_message"))
        self.assertEqual(tick["scenario_version_id"], manual["scenario_version_id"])
        run = self.client.get(f"/api/runs/{tick['run_id']}").json()["run"]
        self.assertEqual((run["purpose"], run["trigger_type"]), ("production", "scheduled"))
        self.assertEqual(run["materialized_lineage"]["automation"]["schedule_tick_id"], tick["id"])
        self.assertEqual(run["materialized_lineage"]["initial_states"], manual["materialized_lineage"]["initial_states"])
        self.assertEqual(self.dispatch(self.settings["next_run_at"]), [])

    def update(self, schedule, active, **changes):
        fields = {key: schedule[key] for key in self.settings}
        return put_json_with_csrf(self.client, self.url + f"/{schedule['id']}", {
            **fields, **changes, "is_active": active, "expected_updated_at": schedule["updated_at"]})

    def test_edit_pause_and_resume_skips_missed_ticks_and_preserves_the_failure_history(self):
        self.admin()
        schedule = self.create(next_run_at="2024-09-07T12:00:00-04:00")
        updated = self.update(schedule, True, rolling_duration_hours=24)
        self.assertEqual(updated.status_code, 200, updated.text)
        self.assertEqual(self.update(schedule, False).status_code, 409)
        [tick] = self.dispatch("2024-09-07T12:00:00-04:00")
        self.assertEqual(tick["status"], "failed")
        listed = self.client.get(self.url).json()
        [schedule] = listed["schedules"]
        self.assertEqual(schedule["next_run_at"], "2024-09-08T16:00:00+00:00")
        [record] = listed["ticks"]
        self.assertTrue(record["error_message"])
        self.assertEqual(record["range_end"], "2024-09-08T16:00:00+00:00")
        local_end = datetime.fromisoformat(record["range_end"]).astimezone(ZoneInfo("America/Santiago"))
        self.assertEqual(local_end.isoformat(), "2024-09-08T13:00:00-03:00")
        paused = self.update(schedule, False)
        self.assertEqual(paused.status_code, 200, paused.text)
        self.assertEqual(self.dispatch("2024-09-09T16:00:00Z"), [])
        before = datetime.now(timezone.utc)
        resumed = self.update(paused.json(), True)
        self.assertEqual(resumed.status_code, 200, resumed.text)
        next_fire = datetime.fromisoformat(resumed.json()["next_run_at"])
        self.assertGreater(next_fire, before)
        self.assertEqual(next_fire.hour, 16)
        self.assertEqual(self.client.get(self.url).json()["ticks"], [record])

    def test_edit_during_validation_keeps_the_new_frequency_and_reports_a_conflict(self):
        from fastapi.testclient import TestClient
        from app.main import create_app
        from tests.test_reg002_rules import EngineBoundary

        self.admin()
        schedule = self.create(rolling_duration_hours=2)
        boundary = EngineBoundary()
        def change_frequency():
            edited = self.update(schedule, True, cadence="weekly")
            self.assertEqual(edited.status_code, 200, edited.text)
        boundary.after_validation = change_frequency
        dispatcher = self.enterContext(TestClient(create_app(store=self.store, auth_enabled=True,
            validation_service=boundary, run_queue=self.queue, artifact_root=self.temp.name)))
        login_json_with_csrf(dispatcher, "dispatch@example.local", "dispatch password")
        fired = post_json_with_csrf(dispatcher, "/api/admin/schedules/run-due", {"now": schedule["next_run_at"]})
        self.assertEqual(fired.status_code, 200, fired.text)
        [tick] = fired.json()["ticks"]
        self.assertEqual((tick["status"], tick["run_id"]), ("failed", None))
        self.assertIn("cambió", tick["error_message"])
        [current] = self.client.get(self.url).json()["schedules"]
        self.assertEqual(current["next_run_at"], "2026-10-27T03:00:00+00:00")

    def test_retry_after_queue_outage_delivers_the_existing_run_and_tick(self):
        from fastapi.testclient import TestClient
        from app.main import create_app
        from tests.test_ts3_case_variant_api import RecordingRunQueue, StubValidationService

        class UnavailableQueue(RecordingRunQueue):
            def enqueue(self, run_id):
                raise OSError("Cola temporalmente indisponible")

        self.admin()
        schedule = self.create(rolling_duration_hours=2)
        offline = self.enterContext(TestClient(create_app(store=self.store, auth_enabled=True,
            validation_service=StubValidationService(), run_queue=UnavailableQueue(), artifact_root=self.temp.name),
            raise_server_exceptions=False))
        login_json_with_csrf(offline, "dispatch@example.local", "dispatch password")
        first = post_json_with_csrf(offline, "/api/admin/schedules/run-due", {"now": schedule["next_run_at"]})
        self.assertEqual(first.status_code, 200, first.text)
        [pending] = self.client.get(self.url).json()["ticks"]
        self.assertEqual(pending["status"], "delivery_pending")
        self.assertIn("Cola", pending["error_message"])
        [retried] = self.dispatch(schedule["next_run_at"])
        self.assertEqual((retried["id"], retried["run_id"]), (pending["id"], pending["run_id"]))
        self.assertEqual(self.dispatch(schedule["next_run_at"]), [])
        [delivered] = self.client.get(self.url).json()["ticks"]
        self.assertEqual(delivered["status"], "queued")
        self.assertFalse(delivered["error_message"])

    def test_overlapping_dispatchers_share_one_tick_and_one_production_request(self):
        from fastapi.testclient import TestClient
        from app.main import create_app
        from app.persistence import AnalystStore
        from tests.test_reg002_rules import EngineBoundary

        self.admin()
        schedule = self.create(rolling_duration_hours=2)
        validating, release = threading.Event(), threading.Event()
        boundary = EngineBoundary()
        def wait_for_second_dispatcher():
            validating.set()
            self.assertTrue(release.wait(20))
        boundary.after_validation = wait_for_second_dispatcher
        other = AnalystStore(self.database_url)
        dispatcher = self.enterContext(TestClient(create_app(store=other, auth_enabled=True,
            validation_service=boundary, run_queue=self.queue, artifact_root=self.temp.name)))
        login_json_with_csrf(dispatcher, "dispatch@example.local", "dispatch password")
        with ThreadPoolExecutor(max_workers=1) as executor:
            first = executor.submit(post_json_with_csrf, dispatcher, "/api/admin/schedules/run-due",
                                    {"now": schedule["next_run_at"]})
            try:
                self.assertTrue(validating.wait(20))
                [concurrent] = self.dispatch(schedule["next_run_at"])
            finally:
                release.set()
            [accepted] = first.result(timeout=30).json()["ticks"]
        self.assertEqual(concurrent["id"], accepted["id"])
        [record] = self.client.get(self.url).json()["ticks"]
        self.assertEqual(record["run_id"], accepted["run_id"])
        output = self.client.get(self.mesa + "/production/outputs", params={
            "case_id": self.params["case_id"], "range_start": record["range_start"], "range_end": record["range_end"]}).json()
        self.assertEqual([(r["run_id"], r["request_order"]) for r in output["requests"]], [(accepted["run_id"], 1)])


@unittest.skipUnless(os.environ.get("MESA_POSTGRES_TEST_URL"), "isolated PostgreSQL required")
class ProductionSchedulesPostgresTests(ProductionSchedulesTests):
    seed_desk = modes.MesaModesPostgresTests.setUp
