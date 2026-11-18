"""MESA-MOD-004: initial state behavior at the authenticated HTTP seam."""
import tempfile
import time
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from app.auth import hash_password
from app.main import create_app
from app.persistence import AnalystStore
from tests.auth_test_helpers import login_json_with_csrf, post_json_with_csrf
from tests.mesa_execution_fixture import seed_executable_mesa
from tests.mesa_hydraulic_execution_fixture import seed_executable_hydraulic_mesa


class MesaInitialStatesTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.store = AnalystStore(f"sqlite:///{Path(self.temp.name) / 'states.sqlite3'}")
        self.addCleanup(self.store.close)
        self.store.create_user(email="mesa@example.local", display_name="Analista", role="analyst",
                               password_hash=hash_password("mesa test pass"))
        self.fixture = seed_executable_mesa(self.store, initial_states=False)
        self.client = self.enterContext(TestClient(create_app(
            store=self.store, auth_enabled=True, artifact_root=self.temp.name)))
        login_json_with_csrf(self.client, "mesa@example.local", "mesa test pass")
        self.root = f"/api/scenarios/{self.fixture['scenario']['id']}/mesa"
        self.params = {"case_id": self.fixture["case"]["id"], "variant_id": self.fixture["variant"]["id"]}
        self.at = "2026-10-20T00:00:00-03:00"

    def states(self, at=None):
        response = self.client.get(self.root + "/initial-states", params={**self.params, "at": at or self.at})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def test_inherited_energy_is_visible_but_is_not_a_measurement_for_the_run_start(self):
        state = self.states()["items"][0]
        self.assertEqual(state["entity_id"], "battery_1")
        self.assertEqual(state["unit"], "MWh")
        self.assertEqual(state["inherited_value"], 4)
        self.assertIsNone(state["effective"])
        self.assertEqual(state["provenance"], "missing")
        self.assertIn("battery_1", state["error"])

    def manual(self, value, at=None, *, state_index=0, unit=None, expected=None):
        states = self.states(at)
        state = states["items"][state_index]
        return post_json_with_csrf(self.client,
            f"{self.root}/initial-states/{state['object_id']}/{state['signal_key']}/manual",
            {**self.params, "at": at or self.at, "expected": expected or states["expected"],
             "unit": unit or state["unit"], "value": value, "reason": "Lectura corregida", "confirm": True})

    def test_explicit_manual_zero_is_scoped_to_the_instant_and_can_be_withdrawn(self):
        saved = self.manual(0)
        self.assertEqual(saved.status_code, 201, saved.text)
        state = self.states()["items"][0]
        self.assertEqual((state["original"], state["manual"], state["effective"], state["provenance"]),
                         (None, 0, 0, "manual"))
        self.assertEqual(state["history"][0]["reason"], "Lectura corregida")
        self.assertIsNone(self.states("2026-10-20T01:00:00-03:00")["items"][0]["effective"])
        removed = self.manual(None)
        self.assertEqual(removed.status_code, 201, removed.text)
        self.assertEqual(self.states()["items"][0]["provenance"], "missing")

    def execution_payload(self):
        return {**self.params, "range_start": self.at, "range_end": "2026-10-20T02:00:00-03:00",
                "timezone": "America/Santiago", "resolution_hours": 1}

    def test_execution_refuses_missing_initial_state_instead_of_using_the_inherited_parameter(self):
        response = post_json_with_csrf(self.client, self.root + "/execution/runs", {
            **self.execution_payload(), "expected_preparation_hash": "0" * 64, "idempotency_key": "missing-state"})
        self.assertEqual(response.status_code, 400, response.text)
        for text in ("estado inicial real", "battery_1", "battery_energy_mwh", "2026-10-20T03:00:00"):
            self.assertIn(text, response.text)
        self.assertIsNone(self.client.get(self.root + "/execution", params=self.params).json()["run"])

    def publish_state(self, values=(3, 6), *, set_id=None, kind="real", convention="period_start",
                      semantic="stored_energy", unit="mwh", aggregation="last", periods=None):
        return self.store.publish_canonical_set_revision(project_id=self.fixture["project"]["id"],
            set_id=set_id, name="Estado observado", data_class_key=kind, timezone="America/Santiago",
            timestamp_convention=convention,
            signals=[{"series_key": "state", "display_name": "Estado observado", "semantic_type_key": semantic,
                "unit_key": unit, "signal_role": "input", "aggregation": aggregation}],
            periods=periods or [
                {"timestamp_start": "2026-10-20T00:00:00-03:00", "timestamp_end": "2026-10-20T01:00:00-03:00", "duration_hours": 1},
                {"timestamp_start": "2026-10-20T01:00:00-03:00", "timestamp_end": "2026-10-20T02:00:00-03:00", "duration_hours": 1}],
            values={"state": list(values)}, actor="measurement-loader")

    def bind(self, receipt, *, convention="period_start", index=0):
        states = self.states()
        state = states["items"][index]
        return post_json_with_csrf(self.client,
            f"{self.root}/initial-states/{state['object_id']}/{state['signal_key']}/source",
            {**self.params, "at": self.at, "expected": states["expected"], "confirm": True,
             "signal_id": receipt["signal_ids"]["state"], "timestamp_convention": convention})

    def test_current_real_measurement_and_manual_correction_keep_independent_provenance(self):
        source = self.publish_state()
        response = self.bind(source)
        self.assertEqual(response.status_code, 201, response.text)
        state = self.states()["items"][0]
        self.assertEqual((state["original"], state["effective"], state["provenance"]), (3, 3, "original"))
        self.assertEqual(state["source"]["timestamp_convention"], "period_start")
        self.assertEqual(self.manual(2).status_code, 201)
        latest = self.publish_state((7, 8), set_id=source["set_id"])
        state = self.states()["items"][0]
        self.assertEqual((state["original"], state["manual"], state["effective"]), (7, 2, 2))
        self.assertEqual(state["source"]["revision_id"], latest["revision_id"])
        self.assertEqual(self.manual(None).status_code, 201)
        self.assertEqual(self.states()["items"][0]["effective"], 7)

    def test_initial_energy_enforces_physical_limits_and_unit_without_saving_invalid_values(self):
        for value, unit in ((-1, "MWh"), (11, "MWh"), (2, "MW")):
            with self.subTest(value=value, unit=unit):
                response = self.manual(value, unit=unit)
                self.assertEqual(response.status_code, 400, response.text)
                self.assertIsNone(self.states()["items"][0]["effective"])
        source = self.publish_state((11, 6))
        self.assertEqual(self.bind(source).status_code, 201)
        state = self.states()["items"][0]
        self.assertIn("fuera de límites", state["error"])
        self.assertEqual(self.manual(2).status_code, 201)
        self.assertEqual(self.states()["items"][0]["error"], "")

    def wait_run(self, run_id):
        deadline = time.monotonic() + 240
        while time.monotonic() < deadline:
            run = self.client.get(f"/api/runs/{run_id}").json()["run"]
            if run["status"] in ("succeeded", "failed", "cancelled"):
                break
            time.sleep(0.2)
        self.assertEqual(run["status"], "succeeded", run)

    def test_electrical_execution_freezes_the_shown_energy_and_rejects_stale_measurements(self):
        source = self.publish_state()
        self.assertEqual(self.bind(source).status_code, 201)
        self.assertEqual(self.manual(2).status_code, 201)
        payload = self.execution_payload()
        preview = post_json_with_csrf(self.client, self.root + "/execution/preview", payload)
        self.assertEqual(preview.status_code, 200, preview.text)
        self.assertEqual(preview.json()["initial_states"][0]["effective"], 2)
        self.publish_state((5, 6), set_id=source["set_id"])
        stale = post_json_with_csrf(self.client, self.root + "/execution/runs", {**payload,
            "expected_preparation_hash": preview.json()["preparation_hash"], "idempotency_key": "stale-state"})
        self.assertEqual(stale.status_code, 409, stale.text)
        preview = post_json_with_csrf(self.client, self.root + "/execution/preview", payload)
        self.assertEqual(preview.status_code, 200, preview.text)
        launched = post_json_with_csrf(self.client, self.root + "/execution/runs", {**payload,
            "expected_preparation_hash": preview.json()["preparation_hash"], "idempotency_key": "state-run"})
        self.assertEqual(launched.status_code, 201, launched.text)
        self.wait_run(launched.json()["run_id"])
        target = f"/api/scenario-versions/{launched.json()['scenario_version_id']}"
        snapshot = self.client.get(target).json()["scenario_version"]
        battery = next(n for n in snapshot["system_case_json"]["nodes"] if n["type"] == "battery")
        self.assertEqual(battery["initial_energy_mwh"], 2)
        state = snapshot["generation_metadata"]["initial_states"][0]
        self.assertEqual((state["effective"], state["unit"], state["at"], state["provenance"]),
                         (2, "MWh", "2026-10-20T03:00:00+00:00", "manual"))
        self.assertEqual(self.manual(1).status_code, 201)
        self.publish_state((7, 8), set_id=source["set_id"])
        self.assertEqual(self.client.get(target).json()["scenario_version"], snapshot)

    def test_hydraulic_execution_requires_exact_observed_volume_and_freezes_the_correction(self):
        self.fixture = seed_executable_hydraulic_mesa(self.store, initial_states=False)
        self.root = f"/api/scenarios/{self.fixture['scenario']['id']}/mesa"
        self.params = {"case_id": self.fixture["case"]["id"], "variant_id": self.fixture["variant"]["id"]}
        self.at = "2026-10-20T00:00:00Z"
        variant_path = f"{self.root}/variants/{self.params['variant_id']}"
        variant = self.client.get(variant_path, params={"case_id": self.params["case_id"]}).json()
        csrf = self.client.get("/api/auth/csrf").json()["csrf_token"]
        saved = self.client.put(variant_path, headers={"X-CSRF-Token": csrf}, json={
            "case_id": self.params["case_id"], "expected_revision_id": variant["revision"]["id"],
            "base_scenario_version_id": self.fixture["version"]["id"], "parameters": {"objective": "energy"}})
        self.assertEqual(saved.status_code, 200, saved.text)
        payload = {**self.params, "range_start": self.at, "range_end": "2026-10-20T02:00:00Z", "resolution_hours": 2}
        missing = post_json_with_csrf(self.client, self.root + "/hydraulic-execution/runs", {**payload,
            "expected_preparation_hash": "0" * 64, "idempotency_key": "missing-volume"})
        self.assertEqual(missing.status_code, 400, missing.text)
        self.assertIn("reservoir_volume_hm3", missing.text)
        periods = [{"timestamp_start": "2026-10-19T23:00:00Z", "timestamp_end": self.at, "duration_hours": 1},
                   {"timestamp_start": self.at, "timestamp_end": "2026-10-20T01:00:00Z", "duration_hours": 1}]
        source = self.publish_state((10, 12), semantic="reservoir_volume", unit="hm3", convention="period_end", periods=periods)
        self.assertEqual(self.bind(source, convention="period_end").status_code, 201)
        self.assertEqual(self.states()["items"][0]["effective"], 10)
        self.assertEqual(self.manual(9).status_code, 201)
        self.assertEqual(self.manual(21).status_code, 400)
        preview = post_json_with_csrf(self.client, self.root + "/hydraulic-execution/preview", payload)
        self.assertEqual(preview.status_code, 200, preview.text)
        self.assertEqual(preview.json()["generation_metadata"]["initial_states"][0]["effective"], 9)
        launched = post_json_with_csrf(self.client, self.root + "/hydraulic-execution/runs", {**payload,
            "expected_preparation_hash": preview.json()["preparation_hash"], "idempotency_key": "volume-run"})
        self.assertEqual(launched.status_code, 201, launched.text)
        self.wait_run(launched.json()["run_id"])
        target = f"/api/scenario-versions/{launched.json()['scenario_version_id']}"
        snapshot = self.client.get(target).json()["scenario_version"]
        reservoir = next(n for n in snapshot["system_case_json"]["hydraulic_network"]["nodes"] if n["type"] == "reservoir")
        self.assertEqual(reservoir["reservoir"]["initial_storage_hm3"], 9)
        self.assertEqual(self.manual(None).status_code, 201)
        self.assertEqual(self.states()["items"][0]["effective"], 10)
        self.assertIsNone(self.states("2026-10-20T02:00:00Z")["items"][0]["effective"])
        self.assertEqual(self.client.get(target).json()["scenario_version"], snapshot)

    def test_existing_variant_validation_uses_the_configured_state_and_blocks_another_start(self):
        self.assertEqual(self.manual(2).status_code, 201)
        target = f"/api/scenarios/{self.fixture['scenario']['id']}/case/variants/{self.params['variant_id']}/validate"
        payload = {"range_start": self.at, "range_end": "2026-10-20T02:00:00-03:00"}
        response = post_json_with_csrf(self.client, target, payload)
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["initial_states"][0]["effective"], 2)
        missing = post_json_with_csrf(self.client, target, {**payload, "range_start": "2026-10-20T01:00:00-03:00"})
        self.assertEqual(missing.status_code, 400, missing.text)
        self.assertIn("battery_energy_mwh", missing.text)

    def test_end_samples_require_exact_instants_and_never_use_projections_or_averages(self):
        source = self.publish_state(convention="period_end")
        wrong = self.bind(source)
        self.assertEqual(wrong.status_code, 409, wrong.text)
        self.assertEqual(self.bind(source, convention="period_end").status_code, 201)
        self.assertIsNone(self.states()["items"][0]["effective"])
        self.assertEqual(self.states("2026-10-20T01:00:00-03:00")["items"][0]["effective"], 3)
        self.assertIsNone(self.states("2026-10-20T01:30:00-03:00")["items"][0]["effective"])
        self.assertEqual(self.states("2026-10-20T05:00:00Z")["items"][0]["effective"], 6)
        for kwargs in ({"kind": "forecast"}, {"aggregation": "mean"}, {"semantic": "reservoir_volume", "unit": "hm3"}):
            incompatible = self.publish_state(**kwargs)
            response = self.bind(incompatible)
            self.assertEqual(response.status_code, 400, response.text)
        state = self.states("2026-10-20T01:00:00-03:00")["items"][0]
        self.assertEqual(state["source"]["signal_id"], source["signal_ids"]["state"])

    def test_state_edits_enforce_revision_context_session_and_csrf(self):
        initial = self.states()
        state = initial["items"][0]
        target = f"{self.root}/initial-states/{state['object_id']}/{state['signal_key']}/manual"
        payload = {**self.params, "at": self.at, "expected": initial["expected"], "value": 2,
                   "unit": "MWh", "reason": "Corrección", "confirm": True}
        self.assertEqual(self.client.post(target, json=payload).status_code, 403)
        anonymous = TestClient(self.client.app)
        self.addCleanup(anonymous.close)
        self.assertEqual(anonymous.get(self.root + "/initial-states", params={**self.params, "at": self.at}).status_code, 401)
        second = AnalystStore(f"sqlite:///{Path(self.temp.name) / 'states.sqlite3'}")
        self.addCleanup(second.close)
        with TestClient(create_app(store=second, auth_enabled=True, artifact_root=self.temp.name)) as client:
            login_json_with_csrf(client, "mesa@example.local", "mesa test pass")
            self.assertEqual(post_json_with_csrf(client, target, payload).status_code, 201)
        conflict = post_json_with_csrf(self.client, target, {**payload, "value": 3})
        self.assertEqual(conflict.status_code, 409, conflict.text)
        self.assertEqual(self.states()["items"][0]["effective"], 2)
        other = seed_executable_mesa(self.store, name="Caso ajeno")
        inaccessible = self.client.get(self.root + "/initial-states", params={
            "case_id": other["case"]["id"], "variant_id": self.params["variant_id"], "at": self.at})
        self.assertEqual(inaccessible.status_code, 404)
        original_fixture = self.fixture
        self.fixture = other
        foreign = self.publish_state()
        self.fixture = original_fixture
        self.assertEqual(self.bind(foreign).status_code, 404)

    def test_production_copies_state_sources_but_keeps_its_corrections_independent(self):
        source = self.publish_state()
        self.assertEqual(self.bind(source).status_code, 201)
        self.assertEqual(self.manual(2).status_code, 201)
        analysis = self.params.copy()
        state = self.client.get(f"{self.root}/variants/{analysis['variant_id']}", params={"case_id": analysis["case_id"]}).json()
        activated = post_json_with_csrf(self.client, self.root + "/production", {
            "case_id": analysis["case_id"], "source_variant_id": analysis["variant_id"],
            "expected_revision_id": state["revision"]["id"], "resolution_hours": 1,
            "timezone": "America/Santiago", "grid_anchor": self.at})
        self.assertEqual(activated.status_code, 201, activated.text)
        self.params = {**analysis, "variant_id": activated.json()["production"]["variant_id"]}
        copied = self.states()["items"][0]
        self.assertEqual((copied["original"], copied["manual"], copied["effective"]), (3, 2, 2))
        self.assertEqual(self.manual(1).status_code, 201)
        target = f"/api/scenarios/{self.fixture['scenario']['id']}/case/variants/{self.params['variant_id']}/validate"
        prepared = post_json_with_csrf(self.client, target, {"range_start": self.at, "range_end": "2026-10-20T02:00:00-03:00"})
        self.assertEqual(prepared.status_code, 200, prepared.text)
        self.assertEqual(prepared.json()["initial_states"][0]["effective"], 1)
        self.params = analysis
        self.assertEqual(self.states()["items"][0]["effective"], 2)


if __name__ == "__main__":
    unittest.main()
