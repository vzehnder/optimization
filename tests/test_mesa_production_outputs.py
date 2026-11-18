"""MESA-MOD-006: consolidated operation observed at the agreed HTTP seam S2."""
import unittest
import time
import os
import threading
from concurrent.futures import ThreadPoolExecutor

from fastapi.testclient import TestClient
from app.main import create_app
from app.persistence import AnalystStore

from tests import test_mesa_modes as modes
from tests.auth_test_helpers import post_json_with_csrf, login_json_with_csrf
from tests.mesa_production_fixture import request_output, finish_output


class ProductionOutputTests(unittest.TestCase):
    setUp = modes.MesaModesTests.setUp
    connect = modes.MesaModesTests.connect
    mesa = modes.MesaModesTests.mesa
    state = modes.MesaModesTests.state
    activation = modes.MesaModesTests.activation
    activate = modes.MesaModesTests.activate

    def output(self, **changes):
        response = self.client.get(self.mesa + "/production/outputs", params={
            "case_id": self.params["case_id"],
            "range_start": "2026-10-19T00:00:00-03:00",
            "range_end": "2026-10-30T00:00:00-03:00", **changes})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def test_activation_starts_with_empty_operational_output(self):
        self.activate()
        result = self.output()
        self.assertEqual(result["series"], [])
        self.assertEqual(result["requests"], [])
        self.assertEqual(result["output_status"], "empty")

    def consolidate(self, run):
        response = post_json_with_csrf(self.client, self.mesa + f"/production/runs/{run['id']}/consolidate",
                                      {"case_id": self.params["case_id"]})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def test_completed_horizon_is_durable_with_values_and_frozen_provenance(self):
        variant = self.activate(resolution_hours=24)["production"]["variant_id"]
        requested = request_output(self.store, self.fixture, variant, "2026-11-01T00:00:00-03:00", [11, 12, 13, 14, 15, 16, 17])
        path = finish_output(self.store, requested, self.temp.name)
        self.assertEqual(self.consolidate(requested[0])["status"], "consolidated")
        path.unlink()  # Removal at the filesystem boundary must not remove operational values.
        other = AnalystStore(self.database_url)
        self.addCleanup(other.close)
        self.client = self.connect(other)
        output = self.output(range_start="2026-10-31T00:00:00-03:00", range_end="2026-11-12T00:00:00-03:00")
        series = next(s for s in output["series"] if s["signal_key"] == "bess_discharge_power_mw")
        self.assertEqual([p["value"] for p in series["points"]], [None, 11, 12, 13, 14, 15, 16, 17, None, None, None, None])
        point = series["points"][1]
        self.assertEqual(point["run_id"], requested[0]["id"])
        self.assertEqual(point["scenario_version_id"], requested[0]["scenario_version_id"])
        self.assertEqual(point["request_order"], 1)
        self.assertEqual(len(point["snapshot_hash"]), 64)
        self.assertEqual(output["output_status"], "available")

    def test_latest_request_wins_overlap_even_when_old_run_finishes_late(self):
        variant = self.activate(resolution_hours=24)["production"]["variant_id"]
        first = request_output(self.store, self.fixture, variant, "2026-11-01T00:00:00-03:00", [11, 12, 13, 14, 15, 16, 17])
        second = request_output(self.store, self.fixture, variant, "2026-11-05T00:00:00-03:00", [25, 26, 27, 28, 29, 30])
        finish_output(self.store, second, self.temp.name)
        self.consolidate(second[0])
        finish_output(self.store, first, self.temp.name)
        self.consolidate(first[0])
        output = self.output(range_start="2026-10-31T00:00:00-03:00", range_end="2026-11-12T00:00:00-03:00")
        series = next(s for s in output["series"] if s["signal_key"] == "bess_discharge_power_mw")
        self.assertEqual([p["value"] for p in series["points"]], [None, 11, 12, 13, 14, 25, 26, 27, 28, 29, 30, None])
        self.assertEqual([p.get("request_order") for p in series["points"]], [None, 1, 1, 1, 1, 2, 2, 2, 2, 2, 2, None])
        self.assertEqual(series["points"][4]["run_id"], first[0]["id"])
        self.assertEqual(series["points"][5]["scenario_version_id"], second[0]["scenario_version_id"])
        self.consolidate(first[0])
        self.assertEqual(self.output(range_start="2026-10-31T00:00:00-03:00", range_end="2026-11-12T00:00:00-03:00"), output)

    def test_incomplete_result_keeps_previous_horizon_and_can_be_retried(self):
        variant = self.activate(resolution_hours=24)["production"]["variant_id"]
        first = request_output(self.store, self.fixture, variant, "2026-11-01T00:00:00-03:00", [11, 12])
        finish_output(self.store, first, self.temp.name)
        self.consolidate(first[0])
        window = {"range_start": "2026-11-01T00:00:00-03:00", "range_end": "2026-11-03T00:00:00-03:00"}
        previous = self.output(**window)["series"]
        second = request_output(self.store, self.fixture, variant, "2026-11-01T00:00:00-03:00", [21, 22])
        path = finish_output(self.store, second, self.temp.name)
        complete = path.read_text(encoding="utf8")
        path.write_text("\n".join(complete.splitlines()[:-1]) + "\n", encoding="utf8")
        failure = self.consolidate(second[0])
        self.assertEqual(failure["status"], "failed")
        self.assertIn("incompleto", failure["error"])
        observed = self.output(**window)
        self.assertEqual(observed["series"], previous)
        self.assertEqual(observed["requests"][0]["solver_status"], "succeeded")
        self.assertEqual(observed["requests"][0]["status"], "failed")
        path.write_text(complete, encoding="utf8")
        self.assertEqual(self.consolidate(second[0])["status"], "consolidated")
        self.assertEqual([p["value"] for s in self.output(**window)["series"] if s["signal_key"] == "bess_discharge_power_mw" for p in s["points"]], [21, 22])

    def test_real_electrical_worker_publishes_without_manual_recovery(self):
        variant = self.activate()["production"]["variant_id"]
        with TestClient(create_app(store=self.store, auth_enabled=True, artifact_root=self.temp.name)) as client:
            self.client = client
            login_json_with_csrf(client, "mesa@example.local", "mesa test pass")
            payload = {**self.payload, "variant_id": variant}
            preview = post_json_with_csrf(client, self.path + "/preview", payload)
            self.assertEqual(preview.status_code, 200, preview.text)
            response = post_json_with_csrf(client, self.path + "/runs", {**payload,
                "expected_preparation_hash": preview.json()["preparation_hash"], "idempotency_key": "production-worker"})
            self.assertEqual(response.status_code, 201, response.text)
            run = response.json()
            deadline = time.monotonic() + 180
            while time.monotonic() < deadline:
                observed = client.get(f"/api/runs/{run['id']}").json()["run"]
                if observed["status"] in {"succeeded", "failed"}:
                    break
                time.sleep(0.2)
            self.assertEqual(observed["status"], "succeeded", observed)
            window = {"range_start": "2026-10-20T00:00:00-03:00", "range_end": "2026-10-20T02:00:00-03:00"}
            deadline = time.monotonic() + 10
            while time.monotonic() < deadline:
                result = self.output(**window)
                if result["requests"][0]["status"] != "pending":
                    break
                time.sleep(0.1)
            self.assertEqual(result["requests"][0]["status"], "consolidated", result["requests"])
            discharge = next(s for s in result["series"] if s["signal_key"] == "bess_discharge_power_mw")
            self.assertEqual(len(discharge["points"]), 2)
            self.assertTrue(all(p["run_id"] == run["id"] for p in discharge["points"]))

    def test_existing_variant_run_api_joins_the_same_production_request_order(self):
        variant = self.activate()["production"]["variant_id"]
        response = post_json_with_csrf(self.client,
            f"/api/scenarios/{self.fixture['scenario']['id']}/case/variants/{variant}/run",
            {"range_start": self.payload["range_start"] + "-03:00", "range_end": self.payload["range_end"] + "-03:00"})
        self.assertEqual(response.status_code, 201, response.text)
        self.assertEqual(response.json()["purpose"], "production")
        requests = self.output()["requests"]
        self.assertEqual([(r["run_id"], r["request_order"]) for r in requests], [(response.json()["id"], 1)])

    def test_topology_change_leaves_explicit_absence_instead_of_old_output(self):
        variant = self.activate(resolution_hours=24)["production"]["variant_id"]
        first = request_output(self.store, self.fixture, variant, "2026-11-01T00:00:00-03:00", [11, 12])
        finish_output(self.store, first, self.temp.name)
        self.consolidate(first[0])
        second = request_output(self.store, self.fixture, variant, "2026-11-02T00:00:00-03:00", [22], omit_entities=("solar_north",))
        finish_output(self.store, second, self.temp.name)
        self.consolidate(second[0])
        result = self.output(range_start="2026-11-01T00:00:00-03:00", range_end="2026-11-04T00:00:00-03:00")
        solar = next(s for s in result["series"] if s["signal_key"] == "renewable_used_power_mw")
        self.assertEqual([p["value"] for p in solar["points"]], [1, None, None])
        self.assertEqual(solar["points"][1]["absence_reason"], "not_in_snapshot")
        self.assertEqual(solar["points"][2]["absence_reason"], "never_optimized")
        empty_window = self.output(range_start="2026-11-03T00:00:00-03:00", range_end="2026-11-04T00:00:00-03:00")
        self.assertTrue(empty_window["series"])
        self.assertTrue(all(s["points"][0]["value"] is None for s in empty_window["series"]))

    def test_rejected_snapshot_with_retired_asset_does_not_leave_an_orphan_run(self):
        variant = self.activate(resolution_hours=24)["production"]["variant_id"]
        first = request_output(self.store, self.fixture, variant, "2026-11-01T00:00:00-03:00", [11])
        root = f"/api/scenarios/{self.fixture['scenario']['id']}/runs"
        before = self.client.get(root).json()
        solar = next(o for o in self.store.list_linkable_objects(project_id=self.fixture["project"]["id"]) if o["object_key"] == "solar_north")
        self.store.archive_linkable_object(linkable_object_id=solar["id"])
        rejected = post_json_with_csrf(self.client, f"/api/scenario-versions/{first[0]['scenario_version_id']}/runs", {})
        self.assertEqual(rejected.status_code, 400, rejected.text)
        self.assertEqual(self.client.get(root).json(), before)

    def test_simple_hydro_v2_includes_power_volume_and_zero_spill(self):
        import json
        from pathlib import Path
        variant = self.activate(resolution_hours=24)["production"]["variant_id"]
        draft = self.store.get_scenario_draft(self.fixture["scenario"]["id"])["document"]
        hydro = next(n for n in json.loads(Path("data/cases/linear_hydro_system/system_case.json").read_text())["nodes"] if n["type"] == "hydro")
        draft["assets"].append(hydro)
        self.store.create_or_replace_scenario_draft(scenario_id=self.fixture["scenario"]["id"], document=draft)
        self.store.materialize_project_linkable_objects(project_id=self.fixture["project"]["id"])
        requested = request_output(self.store, self.fixture, variant, "2026-11-01T00:00:00-03:00", [11])
        finish_output(self.store, requested, self.temp.name)
        self.consolidate(requested[0])
        series = self.output(range_start="2026-11-01T00:00:00-03:00", range_end="2026-11-02T00:00:00-03:00")["series"]
        hydro_series = {s["signal_key"]: s for s in series if s["entity_id"] == hydro["id"]}
        self.assertEqual(hydro_series["hydro_generation_power_mw"]["points"][0]["value"], 5)
        self.assertEqual(hydro_series["hydro_storage_volume_hm3"]["points"][0]["value"], 9)
        self.assertEqual(hydro_series["hydro_spill_flow_m3s"]["points"][0]["value"], 0)
        self.assertEqual(hydro_series["hydro_storage_volume_hm3"]["temporal_convention"], "period_end")

    def test_failed_cancelled_and_analysis_runs_cannot_replace_production(self):
        variant = self.activate(resolution_hours=24)["production"]["variant_id"]
        first = request_output(self.store, self.fixture, variant, "2026-11-01T00:00:00-03:00", [0, 12])
        finish_output(self.store, first, self.temp.name)
        self.consolidate(first[0])
        window = {"range_start": "2026-11-01T00:00:00-03:00", "range_end": "2026-11-03T00:00:00-03:00"}
        previous = self.output(**window)["series"]
        for status in ("failed", "cancelled", "analysis", "replica"):
            requested = request_output(self.store, self.fixture, self.params["variant_id"] if status == "analysis" else variant,
                                       "2026-11-01T00:00:00-03:00", [21, 22])
            if status == "failed":
                self.store.mark_run_failed(requested[0]["id"], exit_code=1, stdout="", stderr="infeasible", error_payload={"message": "infeasible"})
            elif status == "cancelled":
                self.store.cancel_run(requested[0]["id"], actor="fixture")
            else:
                finish_output(self.store, requested, self.temp.name)
                if status == "replica":
                    import json
                    lineage = {**requested[0]["materialized_lineage"], "purpose": "replica"}
                    self.store.connection.execute("UPDATE runs SET materialized_lineage_json = ? WHERE id = ?",
                                                  (json.dumps(lineage), requested[0]["id"]))
                    self.store.connection.commit()
            response = post_json_with_csrf(self.client, self.mesa + f"/production/runs/{requested[0]['id']}/consolidate", {"case_id": self.params["case_id"]})
            self.assertEqual(response.status_code, 404 if status == "analysis" else 400, response.text)
            self.assertEqual(self.output(**window)["series"], previous)

    def test_concurrent_requests_and_retries_survive_a_second_connection(self):
        variant = self.activate()["production"]["variant_id"]
        payload = {**self.payload, "variant_id": variant}
        preview = post_json_with_csrf(self.client, self.path + "/preview", payload).json()
        other_store = AnalystStore(self.database_url)
        self.addCleanup(other_store.close)
        clients = [self.client, self.connect(other_store)]
        barrier = threading.Barrier(2)
        def launch(index):
            barrier.wait()
            return post_json_with_csrf(clients[index], self.path + "/runs", {**payload,
                "expected_preparation_hash": preview["preparation_hash"], "idempotency_key": f"concurrent-{index}"})
        with ThreadPoolExecutor(max_workers=2) as pool:
            responses = list(pool.map(launch, [0, 1]))
        for response in responses:
            self.assertEqual(response.status_code, 201, response.text)
        self.client = clients[1]
        requests = self.output()["requests"]
        self.assertEqual([r["request_order"] for r in requests], [2, 1])
        retried = post_json_with_csrf(self.client, self.path + "/runs", {**payload,
            "expected_preparation_hash": preview["preparation_hash"], "idempotency_key": "concurrent-0"})
        self.assertEqual(retried.json()["id"], responses[0].json()["id"])
        self.assertEqual(self.output()["requests"], requests)

    def test_production_state_reports_that_operational_output_is_available(self):
        variant = self.activate(resolution_hours=24)["production"]["variant_id"]
        requested = request_output(self.store, self.fixture, variant, "2026-11-01T00:00:00-03:00", [11])
        finish_output(self.store, requested, self.temp.name)
        self.consolidate(requested[0])
        state = self.client.get(self.mesa + "/production", params={"case_id": self.params["case_id"]})
        self.assertEqual(state.json()["output_status"], "available")

    def test_storage_failure_rolls_back_every_interval_and_allows_concurrent_retry(self):
        if self.store.database_backend != "sqlite":
            self.skipTest("SQLite fault injection; HTTP concurrency is shared across stores")
        variant = self.activate(resolution_hours=24)["production"]["variant_id"]
        first = request_output(self.store, self.fixture, variant, "2026-11-01T00:00:00-03:00", [11, 12])
        finish_output(self.store, first, self.temp.name)
        self.consolidate(first[0])
        window = {"range_start": "2026-11-01T00:00:00-03:00", "range_end": "2026-11-03T00:00:00-03:00"}
        previous = self.output(**window)["series"]
        second = request_output(self.store, self.fixture, variant, "2026-11-01T00:00:00-03:00", [21, 22])
        finish_output(self.store, second, self.temp.name)
        self.store.connection.execute("""CREATE TRIGGER fail_publication BEFORE INSERT ON mesa_production_intervals
            WHEN NEW.request_order = 2 AND NEW.start = '2026-11-02T03:00:00+00:00'
            BEGIN SELECT RAISE(ABORT, 'storage unavailable'); END""")
        self.store.connection.commit()
        try:
            self.assertEqual(self.consolidate(second[0])["status"], "failed")
            self.assertEqual(self.output(**window)["series"], previous)
        finally:
            self.store.connection.execute("DROP TRIGGER fail_publication")
            self.store.connection.commit()
        other = AnalystStore(self.database_url)
        self.addCleanup(other.close)
        clients = [self.client, self.connect(other)]
        barrier = threading.Barrier(2)
        def retry(index):
            barrier.wait()
            return post_json_with_csrf(clients[index], self.mesa + f"/production/runs/{second[0]['id']}/consolidate", {"case_id": self.params["case_id"]})
        with ThreadPoolExecutor(max_workers=2) as pool:
            responses = list(pool.map(retry, [0, 1]))
        for response in responses:
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json()["status"], "consolidated")
        self.client = clients[1]
        final = self.output(**window)
        discharge = next(s for s in final["series"] if s["signal_key"] == "bess_discharge_power_mw")
        self.assertEqual([p["value"] for p in discharge["points"]], [21, 22])

    def test_real_v1_worker_consolidates_its_supported_outputs(self):
        from app.draft_editor import generate_system_case_from_draft
        model = generate_system_case_from_draft(self.store.get_scenario_draft(self.fixture["scenario"]["id"])["document"])
        model["schema_version"] = "bess_system_dispatch.v1"
        base = self.store.create_scenario_version(scenario_id=self.fixture["scenario"]["id"], system_case_json=model,
            validation_payload={"status": "ok"}, generation_metadata={})
        state = self.state()
        token = self.client.get("/api/auth/csrf").json()["csrf_token"]
        saved = self.client.put(self.mesa + f"/variants/{self.params['variant_id']}", headers={"X-CSRF-Token": token}, json={
            "case_id": self.params["case_id"], "expected_revision_id": state["revision"]["id"],
            "base_scenario_version_id": base["id"], "parameters": {}})
        self.assertEqual(saved.status_code, 200, saved.text)
        self.test_real_electrical_worker_publishes_without_manual_recovery()

    def test_output_and_recovery_require_authorized_case_session_and_csrf(self):
        from app.auth import hash_password
        variant = self.activate(resolution_hours=24)["production"]["variant_id"]
        requested = request_output(self.store, self.fixture, variant, "2026-11-01T00:00:00-03:00", [11])
        finish_output(self.store, requested, self.temp.name)
        path = self.mesa + f"/production/runs/{requested[0]['id']}/consolidate"
        self.assertEqual(self.client.post(path, json={"case_id": self.params["case_id"]}).status_code, 403)
        wrong = post_json_with_csrf(self.client, path, {"case_id": self.params["case_id"] + 5000})
        self.assertEqual(wrong.status_code, 404)
        other_fixture = modes.seed_executable_mesa(self.store, name="Ajeno")
        other_path = f"/api/scenarios/{other_fixture['scenario']['id']}/mesa/production/runs/{requested[0]['id']}/consolidate"
        self.assertEqual(post_json_with_csrf(self.client, other_path, {"case_id": other_fixture["case"]["id"]}).status_code, 404)
        isolated = TestClient(create_app(store=self.store, auth_enabled=True, run_queue=self.queue, artifact_root=self.temp.name))
        self.addCleanup(isolated.close)
        self.assertEqual(isolated.get(self.mesa + "/production/outputs", params=self.params).status_code, 401)
        self.assertEqual(post_json_with_csrf(isolated, path, {"case_id": self.params["case_id"]}).status_code, 401)
        self.store.create_user(email="external@example.local", display_name="Externo", role="external", password_hash=hash_password("external pass"))
        login_json_with_csrf(isolated, "external@example.local", "external pass")
        self.assertEqual(isolated.get(self.mesa + "/production/outputs", params=self.params).status_code, 404)
        self.assertEqual(post_json_with_csrf(isolated, path, {"case_id": self.params["case_id"]}).status_code, 404)
        self.assertEqual(self.output()["output_status"], "empty")

    def test_output_range_requires_offsets_alignment_and_a_bounded_window(self):
        self.activate()
        for start, end in (("2026-11-01T00:00:00", "2026-11-02T00:00:00"),
                           ("2026-11-01T00:30:00Z", "2026-11-02T00:30:00Z"),
                           ("2026-11-01T00:00:00Z", "2100-11-02T00:00:00Z")):
            with self.subTest(start=start, end=end):
                response = self.client.get(self.mesa + "/production/outputs", params={"case_id": self.params["case_id"],
                    "range_start": start, "range_end": end})
                self.assertEqual(response.status_code, 400, response.text[:500])

    def test_real_simple_hydro_v2_worker_consolidates_volume_and_power(self):
        import json
        from pathlib import Path
        variant = self.activate()["production"]["variant_id"]
        document = json.loads(Path("data/cases/linear_hydro_system/system_case.json").read_text())
        for node in document["nodes"]:
            if node["type"] in {"hydro", "renewable", "battery"}:
                self.store.ensure_project_component(project_id=self.fixture["project"]["id"], component_key=node["id"],
                                                    component_type=node["type"], display_name=node["id"])
        for index, period in enumerate(document["time_series"]):
            period["timestamp"] = f"2026-10-20T0{index}:00:00-03:00"
        version = self.store.create_scenario_version(scenario_id=self.fixture["scenario"]["id"], system_case_json=document,
            validation_payload={"status": "ok"}, generation_metadata={"input_variant": {"id": variant}})
        with TestClient(create_app(store=self.store, auth_enabled=True, artifact_root=self.temp.name)) as client:
            self.client = client
            login_json_with_csrf(client, "mesa@example.local", "mesa test pass")
            launched = post_json_with_csrf(client, f"/api/scenario-versions/{version['id']}/runs", {})
            self.assertEqual(launched.status_code, 201, launched.text)
            deadline = time.monotonic() + 240
            while time.monotonic() < deadline:
                result = self.output(range_start="2026-10-20T00:00:00-03:00", range_end="2026-10-20T02:00:00-03:00")
                state = result["requests"][0]
                if state["status"] != "pending" or state["solver_status"] in {"failed", "cancelled"}:
                    break
                time.sleep(0.2)
            self.assertEqual(state["status"], "consolidated", state)
            hydro = {s["signal_key"]: s for s in result["series"] if s["entity_id"] == "hydro_1"}
            self.assertEqual([p["value"] for p in hydro["hydro_generation_power_mw"]["points"]], [1, 1])
            for point, expected in zip(hydro["hydro_storage_volume_hm3"]["points"], [2.572, 2.644]):
                self.assertAlmostEqual(point["value"], expected, places=6)


class HydraulicProductionOutputTests(unittest.TestCase):
    setUp = modes.MesaHydraulicModesTests.setUp
    connect = modes.MesaHydraulicModesTests.connect
    mesa = modes.MesaHydraulicModesTests.mesa
    state = modes.MesaHydraulicModesTests.state
    activation = modes.MesaHydraulicModesTests.activation
    activate = modes.MesaHydraulicModesTests.activate
    output = ProductionOutputTests.output
    consolidate = ProductionOutputTests.consolidate

    def test_hydraulic_output_preserves_plant_reservoir_and_reach_identities(self):
        from tests.mesa_hydraulic_fixture import seed_hydraulic_mesa_run
        variant = self.activate(timezone="UTC", grid_anchor="2026-10-20T00:00:00Z")["production"]["variant_id"]
        run = seed_hydraulic_mesa_run(self.store, self.fixture, self.temp.name, variant_id=variant)
        self.assertEqual(self.consolidate(run)["status"], "consolidated")
        result = self.output(range_start="2026-10-20T00:00:00Z", range_end="2026-10-20T03:00:00Z")
        def series(entity, signal):
            return next(s for s in result["series"] if s["entity_id"] == entity and s["signal_key"] == signal)
        plant = series("plant_1", "hydro_generation_power_mw")
        reservoir = series("reservoir", "hydro_storage_volume_hm3")
        reach = series("reach", "hydraulic_flow_m3s")
        self.assertEqual([p["value"] for p in plant["points"]], [3, 6, None])
        self.assertEqual([p["value"] for p in reservoir["points"]], [9.8, 9.6, None])
        self.assertEqual([p["value"] for p in reach["points"]], [16, 24, None])
        self.assertEqual(reservoir["temporal_convention"], "period_end")
        self.assertEqual(plant["temporal_convention"], "period_average")
        self.assertNotEqual(plant["object_id"], reservoir["object_id"])

    def test_real_hydraulic_worker_consolidates_the_complete_network(self):
        variant = self.activate(timezone="UTC", grid_anchor="2026-10-20T00:00:00Z")["production"]["variant_id"]
        with TestClient(create_app(store=self.store, auth_enabled=True, artifact_root=self.temp.name)) as client:
            self.client = client
            login_json_with_csrf(client, "mesa@example.local", "mesa test pass")
            payload = {"case_id": self.params["case_id"], "variant_id": variant,
                       "range_start": "2026-10-20T00:00:00Z", "range_end": "2026-10-20T02:00:00Z", "resolution_hours": 1}
            preview = post_json_with_csrf(client, self.path + "/preview", payload)
            self.assertEqual(preview.status_code, 200, preview.text)
            launched = post_json_with_csrf(client, self.path + "/runs", {**payload,
                "expected_preparation_hash": preview.json()["preparation_hash"], "idempotency_key": "hydraulic-consolidation"})
            self.assertEqual(launched.status_code, 201, launched.text)
            deadline = time.monotonic() + 240
            while time.monotonic() < deadline:
                result = self.output(range_start=payload["range_start"], range_end=payload["range_end"])
                state = result["requests"][0]
                if state["status"] != "pending" or state["solver_status"] in {"failed", "cancelled"}:
                    break
                time.sleep(0.2)
            self.assertEqual(state["status"], "consolidated", state)
            plant = next(s for s in result["series"] if s["entity_id"] == "plant_1" and s["signal_key"] == "hydro_generation_power_mw")
            self.assertEqual([p["value"] for p in plant["points"]], [30, 30])
            self.assertTrue(all(len(s["points"]) == 2 and all(p["value"] is not None for p in s["points"]) for s in result["series"]))


@unittest.skipUnless(os.environ.get("MESA_POSTGRES_TEST_URL"), "MESA_POSTGRES_TEST_URL is not configured")
class ProductionOutputPostgresTests(ProductionOutputTests):
    setUp = modes.MesaModesPostgresTests.setUp
