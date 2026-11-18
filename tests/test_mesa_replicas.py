"""Historical production replicas through authenticated HTTP (S2)."""
import json
import os
import unittest
from pathlib import Path

from tests import test_mesa_modes as modes
from tests.auth_test_helpers import post_json_with_csrf


class ProductionReplicaTests(unittest.TestCase):
    setUp = modes.MesaModesTests.setUp
    connect = modes.MesaModesTests.connect
    mesa = modes.MesaModesTests.mesa
    state = modes.MesaModesTests.state
    activation = modes.MesaModesTests.activation
    activate = modes.MesaModesTests.activate

    def launch(self, variant_id, key):
        payload = {**self.payload, "variant_id": variant_id}
        preview = post_json_with_csrf(self.client, self.path + "/preview", payload)
        self.assertEqual(preview.status_code, 200, preview.text)
        response = post_json_with_csrf(self.client, self.path + "/runs", {
            **payload, "expected_preparation_hash": preview.json()["preparation_hash"], "idempotency_key": key})
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()

    def resource(self, run):
        return self.mesa + f"/production/runs/{run['id']}/replicas"

    def test_operator_can_inspect_frozen_inputs_before_results_exist(self):
        variant = self.activate()["production"]["variant_id"]
        original = self.launch(variant, "original")
        detail = self.client.get(self.resource(original), params={"case_id": self.params["case_id"]})
        self.assertEqual(detail.status_code, 200, detail.text)
        snapshot = detail.json()
        self.assertEqual(snapshot["scenario_version_id"], original["scenario_version_id"])
        self.assertEqual([p["load_demand_mw"]["load_north"] for p in snapshot["document"]["time_series"]], [10, 12])
        self.assertEqual(snapshot["provenance"]["input_variant"]["id"], variant)
        self.assertEqual(snapshot["provenance"]["initial_states"][0]["effective"], 4)
        self.assertEqual(snapshot["replicas"], [])

    def replicate(self, run, key="replica"):
        return post_json_with_csrf(self.client, self.resource(run), {
            "case_id": self.params["case_id"], "idempotency_key": key})

    def test_retry_recovers_one_isolated_run_without_displacing_production(self):
        variant = self.activate()["production"]["variant_id"]
        original = self.launch(variant, "original")
        created = self.replicate(original)
        self.assertEqual(created.status_code, 201, created.text)
        replica = created.json()
        self.assertNotEqual(replica["id"], original["id"])
        self.assertEqual(replica["purpose"], "replica")
        self.assertEqual(replica["original_run_id"], original["id"])
        self.assertEqual(replica["scenario_version_id"], original["scenario_version_id"])
        self.assertEqual(self.replicate(original).json()["id"], replica["id"])
        self.assertEqual(self.queue.enqueued_run_ids, [original["id"], replica["id"]])
        params = {**self.params, "variant_id": variant}
        self.assertEqual(self.client.get(self.path, params=params).json()["run"]["id"], original["id"])
        self.assertEqual([r["id"] for r in self.client.get(self.mesa + "/history", params=params).json()["runs"]], [original["id"]])
        detail = self.client.get(self.resource(original), params=params).json()
        self.assertEqual([(r["id"], r["status"]) for r in detail["replicas"]], [(replica["id"], "queued")])
        other = self.launch(variant, "second-original")
        self.assertEqual(self.replicate(other).status_code, 409)
        self.assertEqual(self.replicate(replica, "nested").status_code, 404)

    def test_unavailable_runtime_explains_block_and_restores_exact_contract(self):
        variant = self.activate()["production"]["variant_id"]
        original = self.launch(variant, "original")
        params = {"case_id": self.params["case_id"]}
        detail = self.client.get(self.resource(original), params=params).json()
        historical = detail["provenance"]["execution_environment"]
        self.assertEqual(historical["contract"], detail["document"]["schema_version"])
        self.assertEqual(historical["solver"], "HiGHS")
        self.assertTrue(historical["solver_version"])
        self.assertTrue(historical["julia_version"])
        self.assertEqual(len(historical["dependencies_sha256"]), 64)
        self.assertEqual(historical["dependencies"]["JuMP"][0]["uuid"], "4076af6c-e467-56ae-b986-b466b2749572")
        self.assertEqual(historical["dependencies"]["HiGHS_jll"][0]["version"], historical["solver_version"])
        from unittest.mock import patch
        with patch.dict(os.environ, JULIA=str(Path(self.temp.name) / "missing-julia")):
            blocked = self.client.get(self.resource(original), params=params).json()
            self.assertEqual(blocked["reproduction_status"], "incompatible_runtime")
            response = self.replicate(original)
            self.assertEqual(response.status_code, 409, response.text)
            self.assertIn("entorno", response.json()["detail"])
        self.assertEqual(self.replicate(original).status_code, 201)

    def test_legacy_run_without_recorded_runtime_keeps_its_inputs_inspectable(self):
        variant = self.activate()["production"]["variant_id"]
        original = self.launch(variant, "legacy")
        # Recreate a pre-008 persisted run. The immutable version and its receipt stay intact.
        lineage = dict(original["materialized_lineage"])
        del lineage["execution_environment"]
        with self.store._database_transaction():
            self.store.connection.execute("UPDATE runs SET materialized_lineage_json = ? WHERE id = ?",
                                          (json.dumps(lineage), original["id"]))
        response = self.client.get(self.resource(original), params=self.params)
        self.assertEqual(response.status_code, 200, response.text)
        detail = response.json()
        self.assertEqual(detail["reproduction_status"], "incompatible_runtime")
        self.assertIn("carece", detail["reason"])
        self.assertEqual(len(detail["document"]["time_series"]), 2)
        self.assertEqual(self.replicate(original).status_code, 409)

    def test_history_distinguishes_replaced_intervals_and_retired_dispatch_from_reproducibility(self):
        from tests.mesa_production_fixture import request_output, finish_output
        variant = self.activate(resolution_hours=24)["production"]["variant_id"]
        for values in ([11, 12], [21, 22]):
            requested = request_output(self.store, self.fixture, variant, "2026-11-01T00:00:00-03:00", values)
            path = finish_output(self.store, requested, self.temp.name)
            saved = post_json_with_csrf(self.client, self.mesa + f"/production/runs/{requested[0]['id']}/consolidate",
                                       {"case_id": self.params["case_id"]})
            self.assertEqual(saved.json()["status"], "consolidated")
            if values[0] == 11:
                path.unlink()
        history = self.client.get(self.mesa + "/history", params={**self.params, "variant_id": variant})
        self.assertEqual(history.status_code, 200, history.text)
        self.assertEqual([(r["production_history"]["current_intervals"], r["production_history"]["dispatch_status"],
                           r["production_history"]["reproduction_status"]) for r in history.json()["runs"]],
                         [(2, "available", "ready"), (0, "retired", "ready")])

    def test_unverifiable_input_receipt_blocks_execution_and_withholds_unverified_values(self):
        variant = self.activate()["production"]["variant_id"]
        original = self.launch(variant, "original")
        # Storage fixture: model an incomplete historical migration with no matching receipt.
        with self.store._database_transaction():
            self.store.connection.execute("UPDATE mesa_production_requests SET snapshot_hash = ? WHERE run_id = ?",
                                          ("0" * 64, original["id"]))
        detail = self.client.get(self.resource(original), params=self.params)
        self.assertEqual(detail.status_code, 200, detail.text)
        self.assertEqual(detail.json()["reproduction_status"], "missing_inputs")
        self.assertIsNone(detail.json()["document"])
        self.assertEqual(self.replicate(original).status_code, 409)
        self.assertEqual(self.queue.enqueued_run_ids, [original["id"]])

    def test_replica_requires_the_authorized_original_and_rejects_overrides(self):
        from fastapi.testclient import TestClient
        from tests.auth_test_helpers import login_json_with_csrf
        from app.auth import hash_password
        analysis = self.launch(self.params["variant_id"], "analysis")
        original = self.launch(self.activate()["production"]["variant_id"], "source")
        payload = {"case_id": self.params["case_id"], "idempotency_key": "access"}
        target = self.resource(original)
        self.assertEqual(self.client.post(target, json=payload).status_code, 403)
        self.assertEqual(self.replicate(analysis).status_code, 404)
        self.assertEqual(post_json_with_csrf(self.client, target, {**payload, "purpose": "production"}).status_code, 422)
        self.assertEqual(post_json_with_csrf(self.client, target, {**payload, "case_id": payload["case_id"] + 999}).status_code, 404)
        foreign = modes.seed_executable_mesa(self.store, name="Otro escenario")
        other_path = f"/api/scenarios/{foreign['scenario']['id']}/mesa/production/runs/{original['id']}/replicas"
        self.assertEqual(self.client.get(other_path, params={"case_id": foreign["case"]["id"]}).status_code, 404)
        anonymous = self.enterContext(TestClient(self.client.app))
        self.assertEqual(anonymous.get(target, params=self.params).status_code, 401)
        self.store.create_user(email="external@example.local", display_name="Externo", role="external",
                               password_hash=hash_password("external pass"))
        login_json_with_csrf(anonymous, "external@example.local", "external pass")
        self.assertEqual(post_json_with_csrf(anonymous, target, payload).status_code, 404)

    def test_unavailable_queue_leaves_a_failed_replica_that_can_be_requested_again(self):
        from unittest.mock import patch
        original = self.launch(self.activate()["production"]["variant_id"], "source")
        with patch.object(self.queue, "enqueue", side_effect=RuntimeError("cola detenida")):
            response = self.replicate(original, "failed-delivery")
        self.assertEqual(response.status_code, 201, response.text)
        failed = response.json()
        self.assertEqual(failed["status"], "failed")
        self.assertIn("cola", failed["error_message"])
        self.assertEqual(self.replicate(original, "failed-delivery").json()["id"], failed["id"])
        self.assertEqual(self.replicate(original, "new-delivery").json()["status"], "queued")

    def test_two_connections_submit_one_replica_for_the_same_request(self):
        from concurrent.futures import ThreadPoolExecutor
        from threading import Barrier
        from app.persistence import AnalystStore
        original = self.launch(self.activate()["production"]["variant_id"], "original")
        second_store = AnalystStore(self.database_url)
        self.addCleanup(second_store.close)
        clients = [self.client, self.connect(second_store)]
        barrier = Barrier(2)
        def submit(client):
            barrier.wait(timeout=10)
            return post_json_with_csrf(client, self.resource(original), {
                "case_id": self.params["case_id"], "idempotency_key": "two-connections"})
        with ThreadPoolExecutor(max_workers=2) as workers:
            first, second = workers.map(submit, clients)
        self.assertEqual(first.status_code, 201, first.text)
        self.assertEqual(second.status_code, 201, second.text)
        self.assertEqual(first.json()["id"], second.json()["id"])
        self.assertEqual(self.queue.enqueued_run_ids, [original["id"], first.json()["id"]])


@unittest.skipUnless(os.environ.get("MESA_POSTGRES_TEST_URL"), "Se requiere PostgreSQL de pruebas")
class ProductionReplicaPostgresTests(ProductionReplicaTests):
    setUp = modes.MesaModesPostgresTests.setUp
