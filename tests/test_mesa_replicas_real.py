"""Acceptance of an isolated replay through the HTTP API and the Julia worker."""
import json
import time
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from app.main import create_app
from tests import test_mesa_replicas as replicas, test_mesa_analysis_variants as variants, test_mesa_input_sources as sources
from tests.auth_test_helpers import login_json_with_csrf, post_json_with_csrf


class RealProductionReplicaTests(unittest.TestCase):
    setUp = replicas.ProductionReplicaTests.setUp
    connect = replicas.ProductionReplicaTests.connect
    mesa = replicas.ProductionReplicaTests.mesa
    state = replicas.ProductionReplicaTests.state
    activation = replicas.ProductionReplicaTests.activation
    activate = replicas.ProductionReplicaTests.activate
    launch = replicas.ProductionReplicaTests.launch
    resource = replicas.ProductionReplicaTests.resource
    replicate = replicas.ProductionReplicaTests.replicate
    adjust = variants.MesaAnalysisVariantsTests.adjust
    layers = variants.MesaAnalysisVariantsTests.layers

    def worker_client(self):
        self.client = self.enterContext(TestClient(create_app(store=self.store, auth_enabled=True, artifact_root=self.temp.name)))
        login_json_with_csrf(self.client, "mesa@example.local", "mesa test pass")

    def completed(self, run_id):
        deadline = time.monotonic() + 240
        while time.monotonic() < deadline:
            response = self.client.get(f"/api/runs/{run_id}")
            self.assertEqual(response.status_code, 200, response.text)
            run = response.json()["run"]
            if run["status"] not in {"queued", "running"}:
                self.assertEqual(run["status"], "succeeded", run["error_message"])
                return run
            time.sleep(0.4)
        self.fail(f"Run #{run_id} no terminó.")

    def downloaded_input(self, run):
        artifacts = self.client.get(f"/api/runs/{run['id']}/artifacts").json()["artifacts"]
        target = next(a for a in artifacts if a["artifact_type"] == "input_snapshot")
        response = self.client.get(target["download_url"])
        self.assertEqual(response.status_code, 200, response.text)
        return response.content

    def production_output(self):
        response = self.client.get(self.mesa + "/production/outputs", params={
            "case_id": self.params["case_id"], "range_start": "2026-10-20T00:00:00-03:00",
            "range_end": "2026-10-20T02:00:00-03:00"})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def change_inputs(self, variant):
        original = self.store.read_canonical_revision(self.fixture["receipt"]["revision_id"])
        forecast = self.store.publish_canonical_set_revision(project_id=self.fixture["project"]["id"],
            name="Demanda proyectada", data_class_key="forecast", timezone="America/Santiago",
            signals=[{"series_key": "forecast", "display_name": "Demanda proyectada", "semantic_type_key": "load_demand",
                      "unit_key": "mw", "signal_role": "input", "aggregation": "mean"}],
            periods=original["periods"], values={"forecast": [7, 9]}, actor="forecast-loader")
        sources.MesaInputSourcesTests.publish_real(self, (11, 14))
        self.adjust(variant, 8)
        params = {**self.params, "variant_id": variant}
        url = f"{self.mesa}/inputs/{self.fixture['object']['id']}/load_demand_mw/sources"
        observed = self.client.get(url, params=params).json()
        configured = post_json_with_csrf(self.client, url, {**params, "expected": observed["expected"],
            "policy": "projected_only", "real_signal_id": self.fixture["receipt"]["signal_ids"]["demand"],
            "projected_signal_id": forecast["signal_ids"]["forecast"], "confirm": True})
        self.assertEqual(configured.status_code, 201, configured.text)
        csrf = self.client.get("/api/auth/csrf").json()["csrf_token"]
        saved = self.client.put(self.mesa + f"/variants/{variant}", headers={"X-CSRF-Token": csrf}, json={
            "case_id": self.params["case_id"], "expected_revision_id": self.state(variant)["revision"]["id"],
            "parameters": {"mip_rel_gap": 0.03}})
        self.assertEqual(saved.status_code, 200, saved.text)
        desk = self.client.get(self.mesa, params=params)
        self.assertEqual(desk.status_code, 200, desk.text)
        load = next(c["series"] for c in desk.json()["components"] if c["entity_id"] == "load_north")
        self.assertEqual([p["value"] for p in load["points"]], [7, 9])

    def test_electrical_recalculation_after_input_edits_and_withdrawn_outputs(self):
        self.worker_client()
        variant = self.activate()["production"]["variant_id"]
        original = self.completed(self.launch(variant, "historical-electric")["id"])
        deadline = time.monotonic() + 20
        while self.production_output()["requests"][0]["status"] == "pending" and time.monotonic() < deadline:
            time.sleep(0.2)
        output = self.production_output()
        self.assertEqual(output["requests"][0]["status"], "consolidated", output["requests"])
        original_input = self.downloaded_input(original)
        self.assertEqual([p["load_demand_mw"]["load_north"] for p in json.loads(original_input)["time_series"]], [10, 12])
        self.change_inputs(variant)
        state = self.state(variant)
        # Only replace the first hour. The second remains operational from the original.
        self.payload["range_end"] = "2026-10-20T01:00:00"
        replacement = self.completed(self.launch(variant, "replace-first-hour")["id"])
        deadline = time.monotonic() + 20
        while time.monotonic() < deadline:
            output = self.production_output()
            if output["requests"][-1]["retention_status"] == "retired":
                break
            time.sleep(0.1)
        self.assertEqual(output["requests"][-1]["retention_status"], "retired", output["requests"])
        discharge = next(s for s in output["series"] if s["signal_key"] == "bess_discharge_power_mw")
        self.assertEqual([p["run_id"] for p in discharge["points"]], [replacement["id"], original["id"]])
        folder = Path(original["output_dir"]).resolve()
        for name in ("asset_dispatch.csv", "dispatch.csv", "summary.json"):
            self.assertFalse((folder / name).exists())
        self.assertEqual(self.client.get(f"/api/runs/{original['id']}/results").status_code, 410)
        response = self.replicate(original)
        self.assertEqual(response.status_code, 201, response.text)
        replica = self.completed(response.json()["id"])
        self.assertEqual(self.downloaded_input(replica), original_input)
        self.assertEqual(self.client.get(f"/api/runs/{replica['id']}/results").status_code, 200)
        self.assertEqual(self.production_output(), output)
        self.assertEqual(self.state(variant), state)

    def test_simple_hydro_replay_uses_the_native_solver_recorded_for_production(self):
        self.worker_client()
        variant = self.activate()["production"]["variant_id"]
        document = json.loads(Path("data/cases/linear_hydro_system/system_case.json").read_text())
        for node in document["nodes"]:
            if node["type"] in {"hydro", "renewable", "battery"}:
                self.store.ensure_project_component(project_id=self.fixture["project"]["id"], component_key=node["id"],
                                                    component_type=node["type"], display_name=node["id"])
        for index, period in enumerate(document["time_series"]):
            period["timestamp"] = f"2026-10-20T0{index}:00:00-03:00"
        version = self.store.create_scenario_version(scenario_id=self.fixture["scenario"]["id"],
            system_case_json=document, validation_payload={"status": "ok"}, generation_metadata={"input_variant": {"id": variant}})
        response = post_json_with_csrf(self.client, f"/api/scenario-versions/{version['id']}/runs", {})
        self.assertEqual(response.status_code, 201, response.text)
        original = self.completed(response.json()["id"])
        env = original["materialized_lineage"]["execution_environment"]
        self.assertEqual(original["success_payload"]["runtime_versions"]["highs"], env["solver_version"].split("+")[0])
        response = self.replicate(original)
        self.assertEqual(response.status_code, 201, response.text)
        replica = self.completed(response.json()["id"])
        self.assertEqual(replica["success_payload"]["runtime_versions"], original["success_payload"]["runtime_versions"])
        rows = self.client.get(f"/api/runs/{replica['id']}/results").json()["results"]["asset_dispatch_table"]["rows"]
        hydro = [row for row in rows if row["asset_id"] == "hydro_1"]
        self.assertEqual([float(r["hydro_power_mw"]) for r in hydro], [1, 1])
        self.assertAlmostEqual(float(hydro[1]["hydro_storage_hm3"]), 2.644, places=6)

    def test_electrical_v1_recalculates_its_frozen_demand(self):
        from app.draft_editor import generate_system_case_from_draft
        model = generate_system_case_from_draft(self.store.get_scenario_draft(self.fixture["scenario"]["id"])["document"])
        model["schema_version"] = "bess_system_dispatch.v1"
        version = self.store.create_scenario_version(scenario_id=self.fixture["scenario"]["id"],
            system_case_json=model, validation_payload={"status": "ok"}, generation_metadata={})
        csrf = self.client.get("/api/auth/csrf").json()["csrf_token"]
        saved = self.client.put(self.mesa + f"/variants/{self.params['variant_id']}", headers={"X-CSRF-Token": csrf},
            json={"case_id": self.params["case_id"], "expected_revision_id": self.state()["revision"]["id"],
                  "base_scenario_version_id": version["id"], "parameters": {}})
        self.assertEqual(saved.status_code, 200, saved.text)
        variant = self.activate()["production"]["variant_id"]
        self.worker_client()
        original = self.completed(self.launch(variant, "historical-v1")["id"])
        response = self.replicate(original)
        self.assertEqual(response.status_code, 201, response.text)
        replica = self.completed(response.json()["id"])
        original_input = self.downloaded_input(original)
        self.assertEqual(self.downloaded_input(replica), original_input)
        document = json.loads(original_input)
        self.assertEqual(document["schema_version"], "bess_system_dispatch.v1")
        self.assertEqual([p["load_demand_mw"]["load_north"] for p in document["time_series"]], [10, 12])
        self.assertEqual(self.client.get(f"/api/runs/{replica['id']}/results").status_code, 200)
