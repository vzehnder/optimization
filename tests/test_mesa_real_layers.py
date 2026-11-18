"""MESA-MOD-002: real inputs through the agreed authenticated HTTP seam."""
import tempfile
import json
import unittest
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from fastapi.testclient import TestClient

from app.auth import hash_password
from app.main import create_app
from app.persistence import AnalystStore
from tests.auth_test_helpers import login_json_with_csrf, post_json_with_csrf
from tests.mesa_fixture import seed_mesa_case
from tests.mesa_execution_fixture import seed_executable_mesa
from tests.mesa_hydraulic_execution_fixture import seed_executable_hydraulic_mesa
from tests.mesa_hydraulic_fixture import bind_hydraulic_mesa_inflow


class MesaRealLayersTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.url = f"sqlite:///{Path(self.temp.name) / 'layers.sqlite3'}"
        self.store = AnalystStore(self.url)
        self.addCleanup(self.store.close)
        self.store.create_user(email="mesa@example.local", display_name="Analista", role="analyst",
                               password_hash=hash_password("mesa test pass"))
        self.fixture = seed_mesa_case(self.store, values=(100, 120))
        self.client = self.enterContext(TestClient(create_app(
            store=self.store, auth_enabled=True, artifact_root=self.temp.name)))
        login_json_with_csrf(self.client, "mesa@example.local", "mesa test pass")
        self.path = f"/api/scenarios/{self.fixture['scenario']['id']}/mesa"
        self.params = {"case_id": self.fixture["case"]["id"], "variant_id": self.fixture["variant"]["id"]}
        self.target = f"{self.path}/inputs/{self.fixture['object']['id']}/load_demand_mw/real-layers"

    def layers(self):
        response = self.client.get(self.target, params=self.params)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def save(self, layers, value=95, index=0):
        point = layers["rows"][index]
        return post_json_with_csrf(self.client, self.target, {
            **self.params, "expected": layers["expected"], "unit": "MW",
            "changes": [{"start": point["start"], "end": point["end"], "value": value}],
            "reason": "Corrección de medición", "confirm": True,
        })

    def test_manual_correction_keeps_original_and_is_visible_after_reload(self):
        original = self.layers()
        self.assertEqual([r["original"] for r in original["rows"]], [100, 120])
        saved = self.save(original)
        self.assertEqual(saved.status_code, 201, saved.text)
        current = self.layers()
        self.assertEqual([(r["original"], r["manual"], r["effective"], r["provenance"])
                          for r in current["rows"]], [(100, 95, 95, "manual"), (120, None, 120, "original")])
        self.assertEqual(current["original_revision_id"], original["original_revision_id"])
        self.assertEqual(current["history"][0]["created_by"], "mesa@example.local")
        self.assertEqual(current["history"][0]["reason"], "Corrección de medición")
        mesa = self.client.get(self.path, params=self.params).json()
        series = next(c["series"] for c in mesa["components"] if c["entity_id"] == "load_north")
        self.assertEqual([p["value"] for p in series["points"]], [95, 120])
        self.assertEqual(series["signal_id"], self.fixture["receipt"]["signal_ids"]["demand"])

    def test_simultaneous_mesa_context_requests_keep_the_same_case_and_original(self):
        paths = [self.path, self.path + "/variants", self.path + "/preferences",
                 f"{self.path}/variants/{self.params['variant_id']}", self.target]
        with ThreadPoolExecutor(max_workers=5) as pool:
            responses = list(pool.map(lambda path: self.client.get(path, params=self.params), paths * 4))
        for response in responses:
            self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual([r["original"] for r in self.layers()["rows"]], [100, 120])
        self.assertIsNone(self.layers()["manual_revision_id"])

    def publish_original(self, values=(110, 130), periods=None):
        source = self.store.read_canonical_revision(self.fixture["receipt"]["revision_id"])
        return self.store.publish_canonical_set_revision(
            project_id=self.fixture["project"]["id"], set_id=self.fixture["receipt"]["set_id"],
            name="Demanda horaria", data_class_key="real", timezone="America/Santiago",
            signals=[{"series_key": "demand", "display_name": "Demanda medida",
                      "semantic_type_key": "load_demand", "unit_key": "mw", "signal_role": "input", "aggregation": "mean"}],
            periods=periods or source["periods"], values={"demand": list(values)}, actor="carga-automatica")

    def test_new_original_keeps_correction_until_explicit_removal(self):
        self.assertEqual(self.save(self.layers()).status_code, 201)
        before = self.layers()
        self.publish_original()
        changed = self.layers()
        self.assertNotEqual(changed["original_revision_id"], before["original_revision_id"])
        self.assertEqual(changed["manual_revision_id"], before["manual_revision_id"])
        self.assertEqual([(r["original"], r["effective"]) for r in changed["rows"]], [(110, 95), (130, 130)])
        self.assertEqual(self.save(changed, None).status_code, 201)
        removed = self.layers()
        self.assertEqual([(r["manual"], r["effective"], r["provenance"]) for r in removed["rows"]],
                         [(None, 110, "original"), (None, 130, "original")])

    def test_zero_is_persistent_and_repeated_save_does_not_invent_revisions(self):
        self.assertEqual(self.save(self.layers(), 0).status_code, 201)
        zero = self.layers()
        self.assertEqual(zero["rows"][0]["effective"], 0)
        self.assertEqual(self.save(zero, 0).status_code, 201)
        again = self.layers()
        self.assertEqual(again["manual_revision_id"], zero["manual_revision_id"])
        self.assertEqual(len(again["history"]), 1)
        other_store = AnalystStore(self.url)
        self.addCleanup(other_store.close)
        other = TestClient(create_app(store=other_store, auth_enabled=True))
        self.addCleanup(other.close)
        login_json_with_csrf(other, "mesa@example.local", "mesa test pass")
        reloaded = other.get(self.target, params=self.params).json()
        self.assertEqual(reloaded["rows"][0]["effective"], 0)
        self.assertEqual(reloaded["manual_revision_id"], zero["manual_revision_id"])

    def test_a_gap_can_be_filled_and_removal_restores_absence(self):
        self.assertEqual(self.save(self.layers()).status_code, 201)
        self.publish_original((110, 140), periods=[
            {"timestamp_start": "2026-10-20T00:00:00-03:00", "timestamp_end": "2026-10-20T01:00:00-03:00", "duration_hours": 1},
            {"timestamp_start": "2026-10-20T02:00:00-03:00", "timestamp_end": "2026-10-20T03:00:00-03:00", "duration_hours": 1}])
        missing = self.layers()
        self.assertEqual([r["effective"] for r in missing["rows"]], [95, None, 140])
        self.assertEqual(missing["rows"][1]["provenance"], "missing")
        self.assertEqual(self.save(missing, 0, index=1).status_code, 201)
        complete = self.layers()
        self.assertEqual([r["effective"] for r in complete["rows"]], [95, 0, 140])
        self.assertEqual(self.save(complete, None, index=1).status_code, 201)
        self.assertIsNone(self.layers()["rows"][1]["effective"])

    def test_invalid_measurement_does_not_change_any_layer(self):
        before = self.layers()
        for value in (-1, True):
            with self.subTest(value=value):
                rejected = self.save(before, value)
                self.assertIn(rejected.status_code, (400, 422), rejected.text)
                self.assertEqual(self.layers(), before)

    def test_unadjusted_real_tracks_the_valid_original_in_the_mesa(self):
        self.publish_original()
        response = self.client.get(self.path, params=self.params)
        self.assertEqual(response.status_code, 200, response.text)
        series = next(c["series"] for c in response.json()["components"] if c["entity_id"] == "load_north")
        self.assertEqual([p["value"] for p in series["points"]], [110, 130])
        self.assertTrue(series["editable"])
        self.assertEqual(self.layers()["history"], [])

    def test_two_editors_cannot_overwrite_a_concurrent_manual_revision(self):
        other_store = AnalystStore(self.url)
        self.addCleanup(other_store.close)
        other = TestClient(create_app(store=other_store, auth_enabled=True))
        self.addCleanup(other.close)
        login_json_with_csrf(other, "mesa@example.local", "mesa test pass")
        before = self.layers()
        point = before["rows"][0]
        payload = {**self.params, "expected": before["expected"], "unit": "MW", "confirm": True, "reason": "Dos editores"}
        with ThreadPoolExecutor(max_workers=2) as workers:
            requests = [workers.submit(post_json_with_csrf, client, self.target, {**payload,
                "changes": [{"start": point["start"], "end": point["end"], "value": value}]})
                for client, value in ((self.client, 95), (other, 90))]
            responses = [request.result() for request in requests]
        self.assertEqual(sorted(r.status_code for r in responses), [201, 409], [r.text for r in responses])
        winner = next(r.json() for r in responses if r.status_code == 201)
        self.assertEqual(other.get(self.target, params=self.params).json()["rows"], winner["rows"])
        self.assertEqual(len(self.layers()["history"]), 1)

    def test_user_can_complete_an_unmeasured_interval_on_the_source_grid(self):
        params = {**self.params, "range_start": "2026-10-20T01:00:00-03:00", "range_end": "2026-10-20T03:00:00-03:00"}
        response = self.client.get(self.target, params=params)
        self.assertEqual(response.status_code, 200, response.text)
        layers = response.json()
        self.assertEqual([r["original"] for r in layers["rows"]], [120, None])
        self.assertEqual(self.save(layers, 0, index=1).status_code, 201)
        self.assertEqual([r["effective"] for r in self.layers()["rows"]], [100, 120, 0])
        self.assertEqual(self.save(self.layers(), None, index=2).status_code, 201)
        self.assertIsNone(self.client.get(self.target, params=params).json()["rows"][1]["effective"])

    def test_an_original_with_a_changed_grid_cannot_reinterpret_existing_adjustments(self):
        self.assertEqual(self.save(self.layers()).status_code, 201)
        self.publish_original((110, 130), periods=[
            {"timestamp_start": "2026-10-20T00:30:00-03:00", "timestamp_end": "2026-10-20T01:30:00-03:00", "duration_hours": 1},
            {"timestamp_start": "2026-10-20T01:30:00-03:00", "timestamp_end": "2026-10-20T02:30:00-03:00", "duration_hours": 1}])
        response = self.client.get(self.target, params=self.params)
        self.assertEqual(response.status_code, 409, response.text)
        self.assertIn("grilla", response.text)

    def test_real_layers_enforce_context_authentication_and_csrf(self):
        layers = self.layers()
        other = seed_mesa_case(self.store, name="Ajeno")
        for changed in ({"case_id": other["case"]["id"]}, {"variant_id": other["variant"]["id"]}):
            response = self.client.get(self.target, params={**self.params, **changed})
            self.assertEqual(response.status_code, 404, response.text)
        foreign = f"{self.path}/inputs/{other['object']['id']}/load_demand_mw/real-layers"
        self.assertEqual(self.client.get(foreign, params=self.params).status_code, 404)
        point = layers["rows"][0]
        payload = {**self.params, "expected": layers["expected"], "unit": "MW", "confirm": True,
                   "reason": "Acceso", "changes": [{"start": point["start"], "end": point["end"], "value": 95}]}
        self.assertEqual(self.client.post(self.target, json=payload).status_code, 403)
        outsider = TestClient(self.client.app)
        self.addCleanup(outsider.close)
        self.assertEqual(outsider.get(self.target, params=self.params).status_code, 401)
        self.store.create_user(email="external@example.local", display_name="Externo", role="external", password_hash=hash_password("external pass"))
        login_json_with_csrf(outsider, "external@example.local", "external pass")
        self.assertEqual(post_json_with_csrf(outsider, self.target, payload).status_code, 404)
        self.assertEqual(self.layers(), layers)

    def test_production_and_analysis_keep_independent_adjustments_on_a_shared_original(self):
        self.assertEqual(self.save(self.layers()).status_code, 201)
        analysis = self.layers()
        state = self.client.get(f"{self.path}/variants/{self.params['variant_id']}", params={"case_id": self.params["case_id"]}).json()
        activated = post_json_with_csrf(self.client, self.path + "/production", {
            "case_id": self.params["case_id"], "source_variant_id": self.params["variant_id"],
            "expected_revision_id": state["revision"]["id"], "resolution_hours": 1,
            "timezone": "America/Santiago", "grid_anchor": "2026-10-20T00:00:00-03:00"})
        self.assertEqual(activated.status_code, 201, activated.text)
        analysis_id = self.params["variant_id"]
        production_id = activated.json()["production"]["variant_id"]
        self.params["variant_id"] = production_id
        self.assertNotEqual(self.layers()["manual_revision_id"], analysis["manual_revision_id"])
        self.assertEqual(self.save(self.layers(), 80).status_code, 201)
        self.publish_original()
        self.assertEqual([r["effective"] for r in self.layers()["rows"]], [80, 130])
        self.params["variant_id"] = analysis_id
        self.assertEqual([r["effective"] for r in self.layers()["rows"]], [95, 130])
        self.assertEqual(self.save(self.layers(), None).status_code, 201)
        self.assertEqual(self.layers()["rows"][0]["effective"], 110)
        self.params["variant_id"] = production_id
        self.assertEqual(self.layers()["rows"][0]["effective"], 80)

    def test_missing_effective_input_blocks_execution_and_identifies_asset_and_interval(self):
        self.fixture = seed_executable_mesa(self.store)
        self.path = f"/api/scenarios/{self.fixture['scenario']['id']}/mesa"
        self.params = {"case_id": self.fixture["case"]["id"], "variant_id": self.fixture["variant"]["id"]}
        self.publish_original((11,), periods=[{"timestamp_start": "2026-10-20T00:00:00-03:00",
            "timestamp_end": "2026-10-20T01:00:00-03:00", "duration_hours": 1}])
        response = post_json_with_csrf(self.client, self.path + "/execution/preview", {
            **self.params, "range_start": "2026-10-20T00:00:00-03:00", "range_end": "2026-10-20T02:00:00-03:00",
            "timezone": "America/Santiago", "resolution_hours": 1})
        self.assertEqual(response.status_code, 400, response.text)
        for text in ("load_north", "load_demand_mw", "2026-10-20T01:00:00"):
            self.assertIn(text, response.text)

    def test_existing_variant_run_endpoint_cannot_bypass_the_manual_layer(self):
        self.fixture = seed_executable_mesa(self.store)
        self.path = f"/api/scenarios/{self.fixture['scenario']['id']}/mesa"
        self.params = {"case_id": self.fixture["case"]["id"], "variant_id": self.fixture["variant"]["id"]}
        self.target = f"{self.path}/inputs/{self.fixture['object']['id']}/load_demand_mw/real-layers"
        self.assertEqual(self.save(self.layers(), 9).status_code, 201)
        run_path = f"/api/scenarios/{self.fixture['scenario']['id']}/case/variants/{self.params['variant_id']}/run"
        response = post_json_with_csrf(self.client, run_path, {"range_start": "2026-10-20T00:00:00-03:00",
            "range_end": "2026-10-20T02:00:00-03:00"})
        self.assertEqual(response.status_code, 201, response.text)
        snapshot = self.client.get(f"/api/scenario-versions/{response.json()['scenario_version_id']}").json()["scenario_version"]
        self.assertEqual([p["load_demand_mw"]["load_north"] for p in snapshot["system_case_json"]["time_series"]], [9, 12])
        source = next(s for s in snapshot["generation_metadata"]["series_bindings"] if s["signal_key"] == "load_demand_mw")
        self.assertEqual(source["real_layers"]["manual_revision_id"], self.layers()["manual_revision_id"])
        deadline = time.monotonic() + 180
        while time.monotonic() < deadline:
            run = self.client.get(f"/api/runs/{response.json()['id']}").json()["run"]
            if run["status"] in ("succeeded", "failed"):
                break
            time.sleep(0.2)
        self.assertEqual(run["status"], "succeeded", run)

    def test_existing_validation_path_resolves_a_new_original_without_losing_the_adjustment(self):
        self.fixture = seed_executable_mesa(self.store)
        self.path = f"/api/scenarios/{self.fixture['scenario']['id']}/mesa"
        self.params = {"case_id": self.fixture["case"]["id"], "variant_id": self.fixture["variant"]["id"]}
        self.target = f"{self.path}/inputs/{self.fixture['object']['id']}/load_demand_mw/real-layers"
        self.assertEqual(self.save(self.layers(), 9).status_code, 201)
        self.publish_original((11, 16))
        root = f"/api/scenarios/{self.fixture['scenario']['id']}/case/variants/{self.params['variant_id']}"
        response = post_json_with_csrf(self.client, root + "/validate", {
            "range_start": "2026-10-20T00:00:00-03:00", "range_end": "2026-10-20T02:00:00-03:00"})
        self.assertEqual(response.status_code, 200, response.text)
        source = next(s for s in response.json()["series_bindings"] if s["signal_key"] == "load_demand_mw")
        self.assertEqual([r["effective"] for r in source["real_layers"]["rows"]], [9, 16])

    def test_repeated_local_hour_keeps_two_distinct_measurements(self):
        self.publish_original((100, 120), periods=[
            {"timestamp_start": "2026-04-05T02:00:00Z", "timestamp_end": "2026-04-05T03:00:00Z", "duration_hours": 1},
            {"timestamp_start": "2026-04-05T03:00:00Z", "timestamp_end": "2026-04-05T04:00:00Z", "duration_hours": 1}])
        layers = self.layers()
        self.assertEqual([r["start"] for r in layers["rows"]], ["2026-04-04T23:00:00-03:00", "2026-04-04T23:00:00-04:00"])
        self.assertEqual(self.save(layers, 0, index=1).status_code, 201)
        self.assertEqual([r["effective"] for r in self.layers()["rows"]], [100, 0])

    def test_an_old_full_copy_can_be_an_explicit_original_without_invented_adjustments(self):
        target = self.target.removesuffix("/real-layers")
        edit = self.client.get(target, params=self.params).json()
        saved = post_json_with_csrf(self.client, target + "/revisions", {
            **self.params, "expected": edit["expected"], "unit": "MW", "confirm": True, "reason": "Editor anterior",
            "points": [edit["series"]["points"][0], {**edit["series"]["points"][1], "value": 125}]})
        self.assertEqual(saved.status_code, 201, saved.text)
        layers = self.layers()
        self.assertEqual([r["original"] for r in layers["rows"]], [100, 125])
        self.assertEqual([r["manual"] for r in layers["rows"]], [None, None])
        self.assertEqual(layers["history"], [])
        self.assertEqual(self.save(layers).status_code, 201)
        self.assertEqual(self.layers()["original_revision_id"], saved.json()["revision_id"])
        self.assertEqual([r["effective"] for r in self.layers()["rows"]], [95, 125])

    def test_real_hydraulic_execution_uses_manual_inflow_and_refuses_obsolete_preparation(self):
        fixture = seed_executable_hydraulic_mesa(self.store)
        receipt = bind_hydraulic_mesa_inflow(self.store, fixture, fixture["variant"])
        root = f"/api/scenarios/{fixture['scenario']['id']}/mesa"
        params = {"case_id": fixture["case"]["id"], "variant_id": fixture["variant"]["id"]}
        state = self.client.get(f"{root}/variants/{params['variant_id']}", params={"case_id": params["case_id"]}).json()
        csrf = self.client.get("/api/auth/csrf").json()["csrf_token"]
        saved = self.client.put(f"{root}/variants/{params['variant_id']}", headers={"X-CSRF-Token": csrf}, json={
            "case_id": params["case_id"], "expected_revision_id": state["revision"]["id"],
            "base_scenario_version_id": fixture["version"]["id"], "parameters": {"objective": "energy"}})
        self.assertEqual(saved.status_code, 200, saved.text)
        mesa = self.client.get(root, params=params).json()
        reservoir = next(c for c in mesa["components"] if c["entity_id"] == "reservoir")
        target = f"{root}/inputs/{reservoir['linkable_object_id']}/natural_inflow_m3s/real-layers"
        def correct(value):
            layer_response = self.client.get(target, params=params)
            self.assertEqual(layer_response.status_code, 200, layer_response.text)
            layers = layer_response.json()
            row = layers["rows"][0]
            response = post_json_with_csrf(self.client, target, {**params, "expected": layers["expected"],
                "unit": "m3/s", "confirm": True, "reason": "Aforo corregido",
                "changes": [{"start": row["start"], "end": row["end"], "value": value}]})
            self.assertEqual(response.status_code, 201, response.text)
            return response.json()
        with TestClient(create_app(store=self.store, auth_enabled=True, artifact_root=self.temp.name)) as client:
            self.client = client
            login_json_with_csrf(client, "mesa@example.local", "mesa test pass")
            correct(5)
            payload = {**params, "range_start": "2026-10-20T00:00:00Z", "range_end": "2026-10-20T02:00:00Z", "resolution_hours": 2}
            preview = post_json_with_csrf(client, root + "/hydraulic-execution/preview", payload)
            self.assertEqual(preview.status_code, 200, preview.text)
            self.assertEqual(preview.json()["preview_periods"][0]["natural_inflow_m3s"], {"reservoir": 7})
            correct(0)
            refused = post_json_with_csrf(client, root + "/hydraulic-execution/runs", {**payload,
                "expected_preparation_hash": preview.json()["preparation_hash"], "idempotency_key": "obsolete"})
            self.assertEqual(refused.status_code, 409, refused.text)
            preview = post_json_with_csrf(client, root + "/hydraulic-execution/preview", payload)
            self.assertEqual(preview.status_code, 200, preview.text)
            self.assertEqual(preview.json()["preview_periods"][0]["natural_inflow_m3s"], {"reservoir": 4.5})
            launched = post_json_with_csrf(client, root + "/hydraulic-execution/runs", {**payload,
                "expected_preparation_hash": preview.json()["preparation_hash"], "idempotency_key": "hydro-effective"})
            self.assertEqual(launched.status_code, 201, launched.text)
            snapshot = client.get(f"/api/scenario-versions/{launched.json()['scenario_version_id']}").json()["scenario_version"]
            self.assertEqual(snapshot["system_case_json"]["time_series"][0]["natural_inflow_m3s"], {"reservoir": 4.5})
            lineage = next(s for s in snapshot["generation_metadata"]["series_bindings"] if s["signal_key"] == "natural_inflow_m3s")
            self.assertEqual(lineage["real_layers"]["original_revision_id"], receipt["revision_id"])
            self.assertEqual([r["provenance"] for r in lineage["real_layers"]["rows"]], ["manual", "original"])
            deadline = time.monotonic() + 240
            while time.monotonic() < deadline:
                run = client.get(root + "/hydraulic-execution", params=params).json()["run"]
                if run["status"] in ("succeeded", "failed"):
                    break
                time.sleep(0.2)
            self.assertEqual(run["status"], "succeeded", run)

    def test_hydraulic_coverage_checks_only_the_requested_execution_window(self):
        fixture = seed_executable_hydraulic_mesa(self.store)
        bind_hydraulic_mesa_inflow(self.store, fixture, fixture["variant"])
        root = f"/api/scenarios/{fixture['scenario']['id']}/mesa"
        params = {"case_id": fixture["case"]["id"], "variant_id": fixture["variant"]["id"]}
        state = self.client.get(f"{root}/variants/{params['variant_id']}", params={"case_id": params["case_id"]}).json()
        csrf = self.client.get("/api/auth/csrf").json()["csrf_token"]
        saved = self.client.put(f"{root}/variants/{params['variant_id']}", headers={"X-CSRF-Token": csrf}, json={
            "case_id": params["case_id"], "expected_revision_id": state["revision"]["id"],
            "base_scenario_version_id": fixture["version"]["id"], "parameters": {"objective": "energy"}})
        self.assertEqual(saved.status_code, 200, saved.text)
        reservoir = next(c for c in self.client.get(root, params=params).json()["components"] if c["entity_id"] == "reservoir")
        target = f"{root}/inputs/{reservoir['linkable_object_id']}/natural_inflow_m3s/real-layers"
        layers = self.client.get(target, params=params).json()
        saved = post_json_with_csrf(self.client, target, {**params, "expected": layers["expected"],
            "unit": "m3/s", "confirm": True, "reason": "Medición futura, con hueco intermedio",
            "changes": [{"start": "2026-10-20T03:00:00Z", "end": "2026-10-20T04:00:00Z", "value": 5}]})
        self.assertEqual(saved.status_code, 201, saved.text)
        payload = {**params, "range_start": "2026-10-20T00:00:00Z", "range_end": "2026-10-20T02:00:00Z", "resolution_hours": 1}
        preview = post_json_with_csrf(self.client, root + "/hydraulic-execution/preview", payload)
        self.assertEqual(preview.status_code, 200, preview.text)
        self.assertEqual([p["natural_inflow_m3s"]["reservoir"] for p in preview.json()["preview_periods"]], [7, 9])
        missing = post_json_with_csrf(self.client, root + "/hydraulic-execution/preview", {**payload, "range_end": "2026-10-20T04:00:00Z"})
        self.assertEqual(missing.status_code, 400, missing.text)
        for text in ("reservoir", "natural_inflow_m3s", "2026-10-20T02:00:00"):
            self.assertIn(text, missing.text)

    def test_real_execution_freezes_the_effective_values_and_their_provenance(self):
        self.exercise_real_electrical_execution("bess_system_dispatch.v2")

    def test_legacy_v1_execution_uses_the_same_effective_input_contract(self):
        self.exercise_real_electrical_execution("bess_system_dispatch.v1")

    def exercise_real_electrical_execution(self, contract):
        self.fixture = seed_executable_mesa(self.store)
        self.path = f"/api/scenarios/{self.fixture['scenario']['id']}/mesa"
        self.params = {"case_id": self.fixture["case"]["id"], "variant_id": self.fixture["variant"]["id"]}
        self.target = f"{self.path}/inputs/{self.fixture['object']['id']}/load_demand_mw/real-layers"
        with TestClient(create_app(store=self.store, auth_enabled=True, artifact_root=self.temp.name)) as client:
            self.client = client
            login_json_with_csrf(client, "mesa@example.local", "mesa test pass")
            if contract == "bess_system_dispatch.v1":
                from app.draft_editor import generate_system_case_from_draft
                model = generate_system_case_from_draft(self.store.get_scenario_draft(self.fixture["scenario"]["id"])["document"])
                model["schema_version"] = contract
                base = self.store.create_scenario_version(scenario_id=self.fixture["scenario"]["id"], system_case_json=model,
                    validation_payload={"status": "ok"}, generation_metadata={})
                target = f"{self.path}/variants/{self.params['variant_id']}"
                state = client.get(target, params={"case_id": self.params["case_id"]}).json()
                csrf = client.get("/api/auth/csrf").json()["csrf_token"]
                saved = client.put(target, headers={"X-CSRF-Token": csrf}, json={"case_id": self.params["case_id"],
                    "expected_revision_id": state["revision"]["id"], "base_scenario_version_id": base["id"], "parameters": {}})
                self.assertEqual(saved.status_code, 200, saved.text)
            self.assertEqual(self.save(self.layers(), 9).status_code, 201)
            self.publish_original((11, 16))
            payload = {**self.params, "range_start": "2026-10-20T00:00:00-03:00", "range_end": "2026-10-20T02:00:00-03:00",
                       "timezone": "America/Santiago", "resolution_hours": 1}
            preview = post_json_with_csrf(client, self.path + "/execution/preview", payload)
            self.assertEqual(preview.status_code, 200, preview.text)
            source = next(s for s in preview.json()["series_bindings"] if s["signal_key"] == "load_demand_mw")
            self.assertEqual([r["effective"] for r in source["real_layers"]["rows"]], [9, 16])
            self.assertEqual(source["real_layers"]["unit"], "MW")
            self.publish_original((11, 17))
            obsolete = post_json_with_csrf(client, self.path + "/execution/runs", {**payload,
                "expected_preparation_hash": preview.json()["preparation_hash"], "idempotency_key": "changed-original"})
            self.assertEqual(obsolete.status_code, 409, obsolete.text)
            preview = post_json_with_csrf(client, self.path + "/execution/preview", payload)
            self.assertEqual(preview.status_code, 200, preview.text)
            launched = post_json_with_csrf(client, self.path + "/execution/runs", {**payload,
                "expected_preparation_hash": preview.json()["preparation_hash"], "idempotency_key": "real-effective"})
            self.assertEqual(launched.status_code, 201, launched.text)
            version_path = f"/api/scenario-versions/{launched.json()['scenario_version_id']}"
            snapshot = client.get(version_path).json()["scenario_version"]
            self.assertEqual(snapshot["system_case_json"]["schema_version"], contract)
            self.assertEqual([p["load_demand_mw"]["load_north"] for p in snapshot["system_case_json"]["time_series"]], [9, 17])
            self.assertEqual(self.save(self.layers(), 0).status_code, 201)
            self.assertEqual(client.get(version_path).json()["scenario_version"], snapshot)
            deadline = time.monotonic() + 180
            while time.monotonic() < deadline:
                run = client.get(self.path + "/execution", params=self.params).json()["run"]
                if run["status"] in ("succeeded", "failed"):
                    break
                time.sleep(0.2)
            self.assertEqual(run["status"], "succeeded", run)

    def test_simple_v2_hydro_executes_its_corrected_real_inflow(self):
        self.fixture = seed_executable_mesa(self.store, initial_states=False)
        scenario_id = self.fixture["scenario"]["id"]
        draft = self.store.get_scenario_draft(scenario_id)["document"]
        example = json.loads((Path(__file__).parents[1] / "data/cases/linear_hydro_system/system_case.json").read_text())
        draft["assets"].append(next(n for n in example["nodes"] if n["type"] == "hydro"))
        self.store.create_or_replace_scenario_draft(scenario_id=scenario_id, document=draft)
        self.store.materialize_project_linkable_objects(project_id=self.fixture["project"]["id"])
        obj = self.store.ensure_project_component(project_id=self.fixture["project"]["id"], component_key="hydro_1",
            component_type="hydro", display_name="Hidro simple")
        receipt = self.store.publish_canonical_set_revision(project_id=self.fixture["project"]["id"],
            name="Aporte real simple", data_class_key="real", timezone="America/Santiago",
            signals=[{"series_key": "inflow", "display_name": "Aporte", "semantic_type_key": "hydro_inflow",
                "unit_key": "m3_per_s", "signal_role": "input", "aggregation": "mean"}],
            periods=self.store.read_canonical_revision(self.fixture["receipt"]["revision_id"])["periods"],
            values={"inflow": [30, 30]}, actor="mesa-fixture")
        variant_id = self.fixture["variant"]["id"]
        bindings = self.store.read_case_bindings(scenario_id=scenario_id, variant_id=variant_id)
        document = {"expected_bindings_revision": bindings["meta"]["bindings_revision"], "operations": [{
            "client_operation_id": "hydro", "action": "create", "linkable_object_id": obj["id"],
            "binding_role_key": "hydro_inflow", "signal_id": receipt["signal_ids"]["inflow"],
            "revision": {"mode": "current", "revision_id": receipt["revision_id"], "content_hash": receipt["content_hash"]},
            "catalog_association_id": None, "reason_code": "variant_input_selected"}]}
        document["operations"].extend({"client_operation_id": f"refresh-{binding['binding_id']}",
            "action": "revalidate_current", "binding_id": binding["binding_id"],
            "expected_lifecycle_revision": binding["lifecycle_revision"], "reason_code": "model_changed"}
            for binding in bindings["items"])
        pre = self.store.prevalidate_case_binding_batch(scenario_id=scenario_id, variant_id=variant_id, document=document, actor_class="internal")
        self.store.commit_case_binding_batch(scenario_id=scenario_id, variant_id=variant_id, document=document,
            actor_user={"id": 1, "email": "mesa-fixture", "role": "analyst"}, actor_class="internal",
            request_id="simple-hydro", prevalidation_token=pre["prevalidation_token"],
            if_match=pre["commit_etag"], idempotency_key="simple-hydro", confirmed=True)
        root = f"/api/scenarios/{scenario_id}/mesa"
        params = {"case_id": self.fixture["case"]["id"], "variant_id": variant_id}
        # Bind the edited model explicitly: the existing variant keeps its saved base.
        from app.draft_editor import generate_system_case_from_draft
        base = self.store.create_scenario_version(scenario_id=scenario_id,
            system_case_json=generate_system_case_from_draft(draft),
            validation_payload={"status": "ok"}, generation_metadata={})
        variant_path = f"{root}/variants/{variant_id}"
        variant_state = self.client.get(variant_path, params={"case_id": params["case_id"]}).json()
        csrf = self.client.get("/api/auth/csrf").json()["csrf_token"]
        selected = self.client.put(variant_path, headers={"X-CSRF-Token": csrf}, json={
            "case_id": params["case_id"], "expected_revision_id": variant_state["revision"]["id"],
            "base_scenario_version_id": base["id"], "parameters": {}})
        self.assertEqual(selected.status_code, 200, selected.text)
        target = f"{root}/inputs/{obj['id']}/hydro_inflow_m3s/real-layers"
        layers_response = self.client.get(target, params=params)
        self.assertEqual(layers_response.status_code, 200, layers_response.text)
        layers = layers_response.json()
        row = layers["rows"][0]
        saved = post_json_with_csrf(self.client, target, {**params, "expected": layers["expected"], "unit": "m3/s",
            "reason": "Aforo simple corregido", "confirm": True, "changes": [{"start": row["start"], "end": row["end"], "value": 25}]})
        self.assertEqual(saved.status_code, 201, saved.text)
        payload = {**params, "range_start": "2026-10-20T00:00:00-03:00", "range_end": "2026-10-20T02:00:00-03:00",
            "timezone": "America/Santiago", "resolution_hours": 1}
        from tests.mesa_initial_state_fixture import seed_initial_reading
        seed_initial_reading(self.store, self.fixture)
        states = self.client.get(root + "/initial-states", params={**params, "at": payload["range_start"]})
        self.assertEqual(states.status_code, 200, states.text)
        hydro = next(s for s in states.json()["items"] if s["entity_id"] == "hydro_1")
        initial = post_json_with_csrf(self.client, f"{root}/initial-states/{hydro['object_id']}/{hydro['signal_key']}/manual", {
            **params, "at": payload["range_start"], "expected": states.json()["expected"], "value": 2.6,
            "unit": "hm³", "reason": "Volumen observado hidro simple", "confirm": True})
        self.assertEqual(initial.status_code, 201, initial.text)
        prepared = post_json_with_csrf(self.client, root + "/execution/preview", payload)
        self.assertEqual(prepared.status_code, 200, prepared.text)
        self.assertEqual(prepared.json()["model_contract"], "bess_system_dispatch.v2")
        launched = post_json_with_csrf(self.client, root + "/execution/runs", {**payload,
            "expected_preparation_hash": prepared.json()["preparation_hash"], "idempotency_key": "simple-hydro-effective"})
        self.assertEqual(launched.status_code, 201, launched.text)
        snapshot = self.client.get(f"/api/scenario-versions/{launched.json()['scenario_version_id']}").json()["scenario_version"]
        self.assertEqual([p["hydro_inflow_m3s"]["hydro_1"] for p in snapshot["system_case_json"]["time_series"]], [25, 30])
        self.assertEqual(next(n for n in snapshot["system_case_json"]["nodes"] if n["id"] == "hydro_1")["initial_storage_hm3"], 2.6)
        deadline = time.monotonic() + 180
        while time.monotonic() < deadline:
            run = self.client.get(f"/api/runs/{launched.json()['id']}").json()["run"]
            if run["status"] in ("succeeded", "failed"):
                break
            time.sleep(0.2)
        self.assertEqual(run["status"], "succeeded", run)
