"""Seven-day rolling dispatch using the real one-shot CLI and an isolated database."""
import json
import os
import subprocess
import sys
import unittest
from datetime import datetime, timedelta
from pathlib import Path

from tests import test_mesa_schedules as scheduling, test_mesa_initial_states as initial_states
from tests.auth_test_helpers import post_json_with_csrf
from tests.mesa_production_fixture import finish_output


class RollingDispatchTests(unittest.TestCase):
    seed_desk = scheduling.ProductionSchedulesTests.seed_desk
    setUp = scheduling.ProductionSchedulesTests.setUp
    connect = scheduling.ProductionSchedulesTests.connect
    mesa = scheduling.ProductionSchedulesTests.mesa
    state = scheduling.ProductionSchedulesTests.state
    activation = scheduling.ProductionSchedulesTests.activation
    activate = scheduling.ProductionSchedulesTests.activate
    admin = scheduling.ProductionSchedulesTests.admin
    create = scheduling.ProductionSchedulesTests.create
    states = initial_states.MesaInitialStatesTests.states
    manual = initial_states.MesaInitialStatesTests.manual

    def invoke(self, now):
        # A child process exercises the same deployable entry point as cron/Task Scheduler.
        process = subprocess.run([sys.executable, "scripts/run_due_schedules.py", "--now",
            now], cwd=Path(__file__).resolve().parents[1],
            env={**os.environ, "DATABASE_URL": self.database_url, "ARTIFACT_ROOT": self.temp.name},
            capture_output=True, text=True, encoding="utf-8", errors="replace", timeout=360)
        self.assertEqual(process.returncode, 0, process.stderr)
        return json.loads(process.stdout)["ticks"]

    def publish(self, key, value):
        ref = self.sources[key]
        original = self.store.read_canonical_revision(ref["set_revision_id"])
        signal = next(s for s in original["signals"] if s["series_key"] == key)
        fields = ("series_key", "display_name", "unit_key", "semantic_type_key", "signal_role", "aggregation")
        self.store.publish_canonical_set_revision(project_id=self.fixture["project"]["id"],
            set_id=ref["time_series_set_id"], name=signal["display_name"], data_class_key="real",
            timezone="America/Santiago", periods=self.periods, signals=[{k: signal[k] for k in fields}],
            values={key: [value] * len(self.periods)}, actor="catalog-loader")

    def version(self, run):
        response = self.client.get(f"/api/scenario-versions/{run['scenario_version_id']}")
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()["scenario_version"]["system_case_json"]

    def output(self):
        response = self.client.get(self.mesa + "/production/outputs", params={
            "case_id": self.params["case_id"], "range_start": "2026-10-20T00:00:00-03:00",
            "range_end": "2026-10-28T00:00:00-03:00"})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def test_repeated_santiago_hour_produces_two_distinct_dispatch_intervals(self):
        self.admin()
        self.root = self.mesa
        self.params["variant_id"] = self.production["variant_id"]
        self.sources = {r["source_signal_key"]: r for r in self.state(self.params["variant_id"])["revision"]
                        ["configuration"]["series_references"]}
        self.periods = [
            {"timestamp_start": "2026-04-05T02:00:00Z", "timestamp_end": "2026-04-05T03:00:00Z", "duration_hours": 1},
            {"timestamp_start": "2026-04-05T03:00:00Z", "timestamp_end": "2026-04-05T04:00:00Z", "duration_hours": 1},
        ]
        for key, value in (("demand", 10), ("solar", 3), ("energy_price", 50)):
            self.publish(key, value)
        self.assertEqual(self.manual(4, "2026-04-05T02:00:00Z").status_code, 201)
        self.create(next_run_at="2026-04-04T23:00:00-03:00", rolling_duration_hours=2)
        [tick] = self.invoke("2026-04-05T02:00:00Z")
        self.assertEqual(tick["status"], "queued", tick["error_message"])
        response = self.client.get(self.mesa + "/production/outputs", params={
            "case_id": self.params["case_id"], "range_start": "2026-04-05T02:00:00Z", "range_end": "2026-04-05T04:00:00Z"})
        self.assertEqual(response.status_code, 200, response.text)
        output = response.json()
        self.assertEqual(output["requests"][0]["status"], "consolidated", output["requests"])
        series = next(s for s in output["series"] if s["signal_key"] == "bess_discharge_power_mw")
        self.assertEqual([(p["start"], p["run_id"]) for p in series["points"]], [
            ("2026-04-05T02:00:00+00:00", tick["run_id"]), ("2026-04-05T03:00:00+00:00", tick["run_id"])])

    def test_two_daily_fires_a_late_manual_completion_and_missing_state(self):
        self.admin()
        self.root = self.mesa
        self.params["variant_id"] = self.production["variant_id"]
        self.sources = {r["source_signal_key"]: r for r in self.state(self.production["variant_id"])["revision"]
                        ["configuration"]["series_references"]}
        start = datetime.fromisoformat("2026-10-20T00:00:00-03:00")
        self.periods = [{"timestamp_start": (start + timedelta(hours=i)).isoformat(),
                         "timestamp_end": (start + timedelta(hours=i+1)).isoformat(), "duration_hours": 1}
                        for i in range(240)]
        for key, value in (("demand", 10), ("solar", 3), ("energy_price", 50)):
            self.publish(key, value)
        target = f"{self.mesa}/inputs/{self.fixture['object']['id']}/load_demand_mw/real-layers"
        layers = self.client.get(target, params=self.params).json()
        saved = post_json_with_csrf(self.client, target, {**self.params, "unit": "MW", "expected": layers["expected"],
            "changes": [{"start": "2026-10-21T00:00:00-03:00", "end": "2026-10-21T01:00:00-03:00", "value": 8}],
            "confirm": True, "reason": "Lectura corregida"})
        self.assertEqual(saved.status_code, 201, saved.text)
        self.assertEqual(self.manual(3, "2026-10-21T00:00:00-03:00").status_code, 201)
        self.create()
        [first] = self.invoke("2026-10-20T03:00:00Z")
        self.assertEqual(first["status"], "queued", first["error_message"])
        original = self.version(first)
        self.assertEqual(len(original["time_series"]), 168)
        self.assertEqual([original["time_series"][i]["load_demand_mw"]["load_north"] for i in (24,25)], [8,10])

        # This manual request overlaps both ticks and finishes after the second one.
        manual_range = {**self.payload, **self.params, "range_start": "2026-10-20T01:00:00-03:00",
                        "range_end": "2026-10-21T01:00:00-03:00"}
        preview = post_json_with_csrf(self.client, self.path + "/preview", manual_range)
        self.assertEqual(preview.status_code, 200, preview.text)
        response = post_json_with_csrf(self.client, self.path + "/runs", {**manual_range,
            "expected_preparation_hash": preview.json()["preparation_hash"], "idempotency_key": "manual-intermedia"})
        self.assertEqual(response.status_code, 201, response.text)
        manual = response.json()
        self.publish("demand", 12)
        [second] = self.invoke("2026-10-21T03:00:00Z")
        self.assertEqual(second["status"], "queued", second["error_message"])
        self.assertEqual([p["load_demand_mw"]["load_north"] for p in self.version(second)["time_series"][:2]], [8,12])
        self.assertEqual(self.version(first), original)
        finish_output(self.store, (manual, self.version(manual), [1]*24), self.temp.name)
        consolidated = post_json_with_csrf(self.client, self.mesa + f"/production/runs/{manual['id']}/consolidate",
                                           {"case_id": self.params["case_id"]})
        self.assertEqual(consolidated.status_code, 200, consolidated.text)
        output = self.output()
        selected = next(s for s in output["series"] if s["signal_key"] == "bess_discharge_power_mw")
        self.assertEqual([p["run_id"] for p in selected["points"]],
                         [first["run_id"]] + [manual["id"]]*23 + [second["run_id"]]*168)
        self.assertEqual(next(r for r in output["requests"] if r["run_id"] == first["run_id"])["retention_status"], "retired")
        self.assertEqual(self.invoke("2026-10-21T03:00:00Z"), [])
        [failed] = self.invoke("2026-10-22T03:00:00Z")
        self.assertIsNone(failed["run_id"])
        self.assertIn("battery_1", failed["error_message"])
        self.assertEqual(self.output(), output)
        self.assertTrue(self.client.get(self.url).json()["schedules"][0]["is_active"])
        self.assertEqual(self.manual(4, "2026-10-23T00:00:00-03:00").status_code, 201)
        [recovered] = self.invoke("2026-10-23T03:00:00Z")
        self.assertEqual(recovered["status"], "queued", recovered["error_message"])
        self.assertEqual(self.client.get(self.url).json()["ticks"][0]["status"], "succeeded")
