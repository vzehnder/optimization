"""Acceptance at the authenticated HTTP/SQLite seam, including two connections."""
import copy
import json
import threading
import unittest
import os
import tempfile
import uuid
from pathlib import Path
from urllib.parse import urlsplit, urlunsplit
from concurrent.futures import ThreadPoolExecutor

from app.persistence import AnalystStore
from app.variant_revisions import canonical, fingerprint
from tests.auth_test_helpers import post_json_with_csrf
from tests import test_mesa_hydraulic_execution as hydraulic_tests
from tests import test_mesa_execution as electrical_tests
from tests.mesa_hydraulic_fixture import bind_hydraulic_mesa_inflow, seed_hydraulic_mesa_run
from tests.mesa_hydraulic_execution_fixture import seed_executable_hydraulic_mesa
from tests.test_ts3_case_variant_api import RecordingRunQueue
from app.auth import hash_password


class HydraulicVariantRevisionTests(unittest.TestCase):
    setUp = hydraulic_tests.MesaHydraulicExecutionTests.setUp
    connect = hydraulic_tests.MesaHydraulicExecutionTests.connect

    def state(self, variant_id=None):
        variant_id = variant_id or self.fixture["variant"]["id"]
        path = self.path.removesuffix("/hydraulic-execution") + f"/variants/{variant_id}"
        response = self.client.get(path, params=self.params)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def save(self, state=None, value=1000, **changes):
        state = state or self.state()
        csrf = self.client.get("/api/auth/csrf").json()["csrf_token"]
        response = self.client.put(self.path.removesuffix("/hydraulic-execution") + f"/variants/{state['variant']['id']}",
            headers={"X-CSRF-Token": csrf}, json={"case_id": self.params["case_id"],
                "expected_revision_id": state["revision"]["id"], "base_scenario_version_id": self.fixture["version"]["id"],
                "parameters": {"objective": "market_value", "mip_rel_gap": 0.01,
                    "terminal_water_values_usd_per_hm3": {"reservoir": value},
                    "price_time_series_set_id": self.fixture["prices"]["id"], "price_signal_key": "price_usd_per_mwh"}, **changes})
        return response

    def prepare(self, variant_id=None, **changes):
        state = self.state(variant_id)
        payload = {"case_id": self.params["case_id"], "variant_id": state["variant"]["id"],
            "variant_revision_id": state["revision"]["id"], "range_start": "2026-10-20T00:00:00Z",
            "range_end": "2026-10-20T02:00:00Z", "resolution_hours": 1, **changes}
        response = post_json_with_csrf(self.client, self.path + "/preview", payload)
        self.assertEqual(response.status_code, 200, response.text)
        return payload, response.json()

    def launch(self, preparation, key):
        payload, preview = preparation
        response = post_json_with_csrf(self.client, self.path + "/runs", {**payload,
            "expected_preparation_hash": preview["preparation_hash"], "idempotency_key": key})
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()

    def set_initial_volume(self, variant_id, at, value=10):
        root = self.path.removesuffix("/hydraulic-execution") + "/initial-states"
        params = {"case_id": self.params["case_id"], "variant_id": variant_id, "at": at}
        response = self.client.get(root, params=params)
        self.assertEqual(response.status_code, 200, response.text)
        state = response.json()["items"][0]
        saved = post_json_with_csrf(self.client, f"{root}/{state['object_id']}/{state['signal_key']}/manual", {
            **params, "expected": response.json()["expected"], "unit": "hm³", "value": value,
            "reason": "Volumen observado para el inicio de prueba", "confirm": True})
        self.assertEqual(saved.status_code, 201, saved.text)

    def test_same_variant_new_runs_reuse_version_after_reload_and_period_round_trip(self):
        self.assertEqual(self.save().status_code, 200)
        first = self.prepare()
        r1 = self.launch(first, "first")
        other = AnalystStore(self.database_url)
        self.addCleanup(other.close)
        self.client = self.connect(other)
        r2 = self.launch(self.prepare(), "second")
        r3 = self.launch(self.prepare(range_start="2026-10-20T01:00:00Z"), "other-period")
        r4 = self.launch(self.prepare(), "return")
        self.assertEqual(len({r["id"] for r in (r1, r2, r3, r4)}), 4)
        self.assertEqual(r1["scenario_version_id"], r2["scenario_version_id"])
        self.assertEqual(r1["scenario_version_id"], r4["scenario_version_id"])
        self.assertNotEqual(r1["scenario_version_id"], r3["scenario_version_id"])
        self.assertFalse(r1["scenario_version_reused"])
        self.assertTrue(r2["scenario_version_reused"])
        self.assertEqual(r1["variant_revision_id"], r4["variant_revision_id"])
        snapshot = other.get_scenario_version(r1["scenario_version_id"])
        self.assertEqual(snapshot["system_case_json"]["time_series"], first[1]["preview_periods"])
        self.assertEqual(other.get_scenario_version_hydraulic_diagram_snapshot(r1["scenario_version_id"])["source_case_id"], self.params["case_id"])

    def test_bind_deferred_reservoir_inflow_alongside_price_before_execution(self):
        scenario_id = self.fixture["scenario"]["id"]
        document = self.store.get_scenario_version(self.fixture["version"]["id"])["system_case_json"]
        document["time_series"] = []
        base = self.store.create_scenario_version(scenario_id=scenario_id, system_case_json=document,
            validation_payload={"status": "ok"}, generation_metadata={"kind": "hydraulic_diagram_v3",
                "deferred_natural_inflows": ["reservoir"]})
        saved = self.save(base_scenario_version_id=base["id"])
        self.assertEqual(saved.status_code, 200, saved.text)
        state = self.state()
        payload = {**self.params, "variant_id": state["variant"]["id"], "variant_revision_id": state["revision"]["id"],
            "range_start": "2026-10-20T00:00:00Z", "range_end": "2026-10-20T02:00:00Z", "resolution_hours": 1}
        missing = post_json_with_csrf(self.client, self.path + "/preview", payload)
        self.assertEqual(missing.status_code, 400, missing.text)
        self.assertIn("reservoir / natural_inflow_m3s", missing.json()["detail"])
        bind_hydraulic_mesa_inflow(self.store, self.fixture, state["variant"], values=(0, 9))
        preparation = self.prepare()
        self.assertEqual([p["natural_inflow_m3s"] for p in preparation[1]["preview_periods"]],
                         [{"reservoir": 0}, {"reservoir": 9}])
        self.launch(preparation, "deferred-inflow")

    def test_timeout_change_reuses_inputs_but_keeps_each_run_limit(self):
        self.assertEqual(self.save().status_code, 200)
        first = self.prepare(timeout_seconds=600)
        second = self.prepare(timeout_seconds=1800)
        self.assertNotEqual(first[1]["preparation_hash"], second[1]["preparation_hash"])
        r1 = self.launch(first, "timeout-600")
        r2 = self.launch(second, "timeout-1800")
        self.assertEqual(r1["scenario_version_id"], r2["scenario_version_id"])
        self.assertEqual(r1["variant_revision_id"], r2["variant_revision_id"])
        for run, seconds in ((r1, 600), (r2, 1800)):
            persisted = self.store.get_run(run["id"])
            self.assertEqual(persisted["materialized_lineage"]["mesa_hydraulic_execution"]["timeout_seconds"], seconds)

    def test_old_receipt_without_timeout_is_still_replayed(self):
        self.assertEqual(self.save().status_code, 200)
        preparation = self.prepare()
        run = self.launch(preparation, "before-timeout-option")
        payload, preview = preparation
        old_request = {**payload, "expected_preparation_hash": preview["preparation_hash"],
                       "idempotency_key": "before-timeout-option"}
        from app.mesa_hydraulic_execution import MesaHydraulicRunRequest
        old_hash = fingerprint(MesaHydraulicRunRequest(**old_request).model_dump(exclude={"timeout_seconds"}))
        self.store.connection.execute("UPDATE mesa_run_receipts SET request_hash = ? WHERE run_id = ?", (old_hash, run["id"]))
        self.store.connection.commit()
        self.assertEqual(self.launch(preparation, "before-timeout-option")["id"], run["id"])

    def test_editor_selects_the_network_for_all_variants_and_invalidates_old_preparations(self):
        original = self.state()
        version = self.fixture["version"]["id"]
        self.assertEqual(original["hydraulic_source"]["id"], version)
        # A fresh variant can validate and execute without saving a base first.
        first = self.prepare()
        run = self.launch(first, "before-selection")
        scenario_id = self.fixture["scenario"]["id"]
        clone = self.store.clone_case_input_variant(case_id=self.params["case_id"],
            source_variant_id=original["variant"]["id"], display_name="Otra alternativa")
        self.assertEqual(self.save(self.state(clone["id"])).status_code, 200)
        cloned_parameters = self.state(clone["id"])["revision"]["configuration"]["parameters"]
        document = self.store.get_scenario_version(version)["system_case_json"]
        document["time_series"][0]["natural_inflow_m3s"]["reservoir"] = 17
        promoted = self.store.create_scenario_version(scenario_id=scenario_id, system_case_json=document,
            validation_payload={"status": "ok"}, generation_metadata={"kind": "hydraulic_diagram_v3"})
        path = f"/api/scenarios/{scenario_id}/hydraulic-diagram/execution-version"
        for variant_id in (original["variant"]["id"], clone["id"]):
            self.assertEqual(self.state(variant_id)["hydraulic_source"]["id"], promoted["id"])
            self.assertEqual(self.prepare(variant_id)[1]["preview_periods"][0]["natural_inflow_m3s"]["reservoir"], 17)
        self.assertEqual(self.state(clone["id"])["revision"]["configuration"]["parameters"], cloned_parameters)
        stale = post_json_with_csrf(self.client, self.path + "/runs", {**first[0],
            "expected_preparation_hash": first[1]["preparation_hash"], "idempotency_key": "stale"})
        self.assertEqual(stale.status_code, 409, stale.text)
        self.assertEqual(self.store.get_run(run["id"])["materialized_lineage"]["source_scenario_version_id"], version)
        self.assertEqual(self.save(base_scenario_version_id=version).status_code, 400)
        self.assertEqual(post_json_with_csrf(self.client, f"{path}/{run['scenario_version_id']}", {}).status_code, 400)
        foreign = seed_executable_hydraulic_mesa(self.store, name="Otro escenario")
        self.assertEqual(post_json_with_csrf(self.client, f"{path}/{foreign['version']['id']}", {}).status_code, 404)
        activated = post_json_with_csrf(self.client, f"{path}/{version}", {})
        self.assertEqual(activated.status_code, 200, activated.text)
        other = AnalystStore(self.database_url)
        self.addCleanup(other.close)
        self.client = self.connect(other)
        for variant_id in (original["variant"]["id"], clone["id"]):
            self.assertEqual(self.state(variant_id)["hydraulic_source"]["id"], version)
            self.assertEqual(self.prepare(variant_id)[1]["preview_periods"][0]["natural_inflow_m3s"]["reservoir"], 2)

    def test_existing_scenario_adopts_its_last_promoted_diagram_when_migrated(self):
        scenario_id = self.fixture["scenario"]["id"]
        base_id = self.fixture["version"]["id"]
        document = self.store.get_scenario_version(base_id)["system_case_json"]
        for metadata in ({"kind": "hydraulic_diagram_v3", "input_variant": {"id": self.fixture["variant"]["id"]}},
                         {"kind": "hydraulic_simulation"}):
            self.store.create_scenario_version(scenario_id=scenario_id, system_case_json=document,
                validation_payload={"status": "ok"}, generation_metadata=metadata)
        self.assertEqual(self.store.hydraulic_execution_version_id(scenario_id), base_id)
        self.store.connection.execute("DELETE FROM scenario_hydraulic_execution_versions WHERE scenario_id = ?", (scenario_id,))
        self.store.connection.commit()
        other = AnalystStore(self.database_url)
        self.addCleanup(other.close)
        self.assertEqual(other.hydraulic_execution_version_id(scenario_id), base_id)

    def test_source_requires_valid_variant_and_new_variant_cannot_adopt_foreign_run(self):
        self.assertEqual(self.save().status_code, 200)
        run = self.launch(self.prepare(), "foreign-run")
        fresh = self.store.create_case_input_variant(case_id=self.params["case_id"], display_name="Sin base")
        sources = self.client.get(self.path + "/sources", params={**self.params, "variant_id": fresh["id"]})
        self.assertEqual(sources.status_code, 200, sources.text)
        self.assertEqual([v["id"] for v in sources.json()["sources"]], [self.fixture["version"]["id"]])
        refused = self.save(self.state(fresh["id"]), base_scenario_version_id=run["scenario_version_id"])
        self.assertEqual(refused.status_code, 400, refused.text)
        self.assertEqual(self.client.get(self.path + "/sources", params=self.params).status_code, 422)
        self.assertEqual(self.client.get(self.path + "/sources", params={**self.params, "variant_id": 999999}).status_code, 404)
        other = seed_executable_hydraulic_mesa(self.store, name="Otro caso")
        self.assertEqual(self.client.get(self.path + "/sources", params={**self.params,
            "variant_id": other["variant"]["id"]}).status_code, 404)

    def test_inflow_alternative_keeps_source_parameters_and_history_independent(self):
        from scripts.create_inflow_variant import create_variant
        bind_hydraulic_mesa_inflow(self.store, self.fixture, self.fixture["variant"], values=(2.833, 7.619))
        self.assertEqual(self.save(value=1200).status_code, 200)
        source = self.state()
        scenario_id = self.fixture["scenario"]["id"]
        versions = len(self.store.list_scenario_versions(scenario_id))
        before = self.prepare()[1]["preview_periods"]
        result = create_variant(self.store, scenario_id, source["variant"]["id"], "Aportes -5 %")
        after = self.prepare(result["variant_id"])[1]["preview_periods"]
        for original, scaled in zip(before, after):
            self.assertEqual(scaled["natural_inflow_m3s"].keys(), original["natural_inflow_m3s"].keys())
            for key, value in original["natural_inflow_m3s"].items():
                self.assertAlmostEqual(scaled["natural_inflow_m3s"][key], value * 0.95, places=12)
            self.assertEqual({k: v for k, v in scaled.items() if k != "natural_inflow_m3s"},
                             {k: v for k, v in original.items() if k != "natural_inflow_m3s"})
        self.assertEqual(self.state(), source)
        clone = self.state(result["variant_id"])
        self.assertEqual(clone["revision"]["configuration"]["parameters"], source["revision"]["configuration"]["parameters"])
        self.assertEqual(len(self.store.list_scenario_versions(scenario_id)), versions)
        self.assertEqual(self.store.list_scenario_runs(scenario_id), [])
        with self.assertRaisesRegex(ValueError, "Ya existe"):
            create_variant(self.store, scenario_id, source["variant"]["id"], "Aportes -5 %")
        self.assertEqual(len(self.store.list_case_input_variants(self.params["case_id"])), 2)

    def test_november_december_and_back_use_two_versions_without_new_revision(self):
        document = self.store.get_scenario_version(self.fixture["version"]["id"])["system_case_json"]
        document["time_series"] = [
            {"timestamp": "2026-11-01T00:00:00Z", "duration_hours": 720, "natural_inflow_m3s": {"reservoir": 2}},
            {"timestamp": "2026-12-01T00:00:00Z", "duration_hours": 744, "natural_inflow_m3s": {"reservoir": 4}}]
        base = self.store.create_scenario_version(scenario_id=self.fixture["scenario"]["id"], system_case_json=document,
            validation_payload={"status": "ok"}, generation_metadata={"kind": "hydraulic_diagram_v3"})
        saved = self.save(base_scenario_version_id=base["id"], parameters={"objective": "energy", "terminal_water_values_usd_per_hm3": {"reservoir": 0}})
        self.assertEqual(saved.status_code, 200, saved.text)
        november = dict(range_start="2026-11-01T00:00:00Z", range_end="2026-12-01T00:00:00Z", resolution_hours=24)
        december = dict(range_start="2026-12-01T00:00:00Z", range_end="2027-01-01T00:00:00Z", resolution_hours=24)
        for period in (november, december):
            self.set_initial_volume(self.fixture["variant"]["id"], period["range_start"])
        saved_revision_id = self.state()["revision"]["id"]
        r1 = self.launch(self.prepare(**november), "november-1")
        r2 = self.launch(self.prepare(**november), "november-2")
        r3 = self.launch(self.prepare(**december), "december")
        r4 = self.launch(self.prepare(**november), "november-3")
        self.assertEqual({r["scenario_version_id"] for r in (r1, r2, r4)}, {r1["scenario_version_id"]})
        self.assertNotEqual(r1["scenario_version_id"], r3["scenario_version_id"])
        self.assertEqual({r["variant_revision_id"] for r in (r1, r2, r3, r4)}, {saved_revision_id})

    def test_water_value_save_noop_revert_and_unsolved_revision_history(self):
        initial = self.save().json()["revision"]
        r1 = self.launch(self.prepare(), "initial")
        edited = self.save(value=2000)
        self.assertEqual(edited.status_code, 200, edited.text)
        second = edited.json()["revision"]
        self.assertEqual(second["previous_revision_id"], initial["id"])
        self.assertEqual(self.save(value=2000).json()["revision"]["id"], second["id"])
        state = self.state()
        self.assertEqual(state["revision"]["configuration"]["parameters"]["terminal_water_values_usd_per_hm3"], {"reservoir": 2000})
        history = self.client.get(self.path.removesuffix("/hydraulic-execution") + "/history",
            params={**self.params, "variant_id": state["variant"]["id"]}).json()
        self.assertEqual(history["revisions"][0]["id"], second["id"])
        self.assertEqual(history["revisions"][0]["versions"], [])
        r2 = self.launch(self.prepare(), "edited")
        self.assertNotEqual(r1["scenario_version_id"], r2["scenario_version_id"])
        self.assertEqual(self.save(value=1000).status_code, 200)
        r3 = self.launch(self.prepare(), "reverted")
        self.assertEqual(r1["scenario_version_id"], r3["scenario_version_id"])
        self.assertNotEqual(r1["variant_revision_id"], r3["variant_revision_id"])
        old = self.store.get_scenario_version(r1["scenario_version_id"])["system_case_json"]
        reservoir = next(n for n in old["hydraulic_network"]["nodes"] if n["type"] == "reservoir")
        self.assertEqual(reservoir["reservoir"]["terminal_water_value_usd_per_hm3"], 1000)

    def test_price_signal_switch_and_clearing_selection_use_exact_saved_source(self):
        from app.time_series_catalog import CatalogImportRequest, CatalogSignalMappingRequest, prepare_time_series_catalog_import
        source = self.store.import_time_series_catalog_set(scenario_id=self.fixture["scenario"]["id"],
            source={"id": "two-prices", "original_filename": "prices.csv", "media_type": "text/csv", "checksum": "prices"},
            prepared_import=prepare_time_series_catalog_import(
                rows=[{"timestamp": f"2026-10-20T0{i}:00:00+00:00", "duration_hours": "1", "price": str(i+10), "export": str(i+40)} for i in range(2)],
                request=CatalogImportRequest(set_name="Two prices", version_label="v1", data_kind="synthetic", timezone="UTC",
                    timestamp_column="timestamp", duration_hours_column="duration_hours", signal_mappings=[
                        CatalogSignalMappingRequest(source_column="price", signal_key="price_usd_per_mwh"),
                        CatalogSignalMappingRequest(source_column="export", signal_key="export_price_usd_per_mwh")])))
        params = {"objective": "market_value", "price_time_series_set_id": source["id"], "price_signal_key": "price_usd_per_mwh"}
        self.assertEqual(self.save(parameters=params).status_code, 200)
        first = self.launch(self.prepare(), "price")
        params["price_signal_key"] = "export_price_usd_per_mwh"
        self.assertEqual(self.save(parameters=params).status_code, 200)
        second = self.launch(self.prepare(), "export-price")
        for run, expected in ((first, [10, 11]), (second, [40, 41])):
            periods = self.store.get_scenario_version(run["scenario_version_id"])["system_case_json"]["time_series"]
            self.assertEqual([p["price_usd_per_mwh"] for p in periods], expected)
        params.update(objective="energy", price_time_series_set_id=None)
        self.assertEqual(self.save(parameters=params).status_code, 200)
        self.assertFalse(any(r.get("parameter_selection") for r in self.state()["revision"]["configuration"]["series_references"]))
        self.prepare()

    def test_old_receipt_cannot_be_replayed_as_a_different_variant_request(self):
        from app.mesa_hydraulic_execution import MesaHydraulicRunRequest
        from app.mesa_execution import digest
        request = MesaHydraulicRunRequest(case_id=self.params["case_id"], source_scenario_version_id=self.fixture["version"]["id"],
            range_start="2026-10-20T00:00:00Z", range_end="2026-10-20T02:00:00Z", resolution_hours=1,
            expected_preparation_hash="a" * 64, idempotency_key="legacy-retry")
        user = self.store.connection.execute("SELECT id FROM users WHERE email = ?", ("mesa@example.local",)).fetchone()
        old = self.store.create_run(scenario_version_id=self.fixture["version"]["id"], materialized_lineage={
            "mesa_hydraulic_request": {"key": request.idempotency_key, "actor_id": user["id"],
                "hash": digest(request.model_dump(exclude={"variant_id", "variant_revision_id"}))}})
        replayed = post_json_with_csrf(self.client, self.path + "/runs", request.model_dump())
        self.assertEqual(replayed.status_code, 201, replayed.text)
        self.assertEqual(replayed.json()["id"], old["id"])
        changed = post_json_with_csrf(self.client, self.path + "/runs", {**request.model_dump(), "variant_id": self.fixture["variant"]["id"]})
        self.assertEqual(changed.status_code, 409, changed.text)

    def test_shared_inflow_local_edit_affects_only_selected_variant_and_keeps_unedited_samples(self):
        base = self.fixture["variant"]
        receipt = bind_hydraulic_mesa_inflow(self.store, self.fixture, base, values=(7, 9))
        dry = self.store.create_case_input_variant(case_id=self.params["case_id"], display_name="Seca")
        binding = self.store.read_case_bindings(scenario_id=self.fixture["scenario"]["id"], variant_id=base["id"])["items"][0]
        document = {"expected_bindings_revision": 0, "operations": [{"client_operation_id": "share", "action": "create",
            "linkable_object_id": binding["object"]["id"], "binding_role_key": "natural_inflow", "signal_id": binding["signal_id"],
            "revision": {"mode": "current", "revision_id": receipt["revision_id"], "content_hash": receipt["content_hash"]},
            "catalog_association_id": None, "reason_code": "variant_input_selected"}]}
        prepared = self.store.prevalidate_case_binding_batch(scenario_id=self.fixture["scenario"]["id"], variant_id=dry["id"], document=document, actor_class="internal")
        self.store.commit_case_binding_batch(scenario_id=self.fixture["scenario"]["id"], variant_id=dry["id"], document=document,
            actor_user={"id": 1, "email": "mesa@example.local", "role": "analyst"}, actor_class="internal", request_id="share",
            prevalidation_token=prepared["prevalidation_token"], if_match=prepared["commit_etag"], idempotency_key="share", confirmed=True)
        for variant in (base, dry):
            self.assertEqual(self.save(self.state(variant["id"])).status_code, 200)
        self.set_initial_volume(dry["id"], "2026-10-20T00:00:00Z")
        before = self.launch(self.prepare(dry["id"]), "before")
        target = self.path.removesuffix("/hydraulic-execution") + f"/inputs/{binding['object']['id']}/natural_inflow_m3s"
        edit = self.client.get(target, params={**self.params, "variant_id": dry["id"]}).json()
        points = copy.deepcopy(edit["series"]["points"])
        points[0]["value"] = 1.0
        saved = post_json_with_csrf(self.client, target + "/revisions", {**self.params, "variant_id": dry["id"],
            "expected": edit["expected"], "unit": edit["series"]["unit"], "points": points, "confirm": True, "reason": "Corrección seca"})
        self.assertEqual(saved.status_code, 201, saved.text)
        for variant, expected in ((base, [7, 9]), (dry, [1, 9])):
            preparation = self.prepare(variant["id"])
            run = self.launch(preparation, variant["variant_key"])
            periods = self.store.get_scenario_version(run["scenario_version_id"])["system_case_json"]["time_series"]
            self.assertEqual([p["natural_inflow_m3s"]["reservoir"] for p in periods], expected)
        old = self.store.get_scenario_version(before["scenario_version_id"])["system_case_json"]
        self.assertEqual([p["natural_inflow_m3s"]["reservoir"] for p in old["time_series"]], [7, 9])
        self.assertEqual(self.store.read_canonical_revision(receipt["revision_id"])["values"]["inflow"], [7, 9])

    def test_concurrent_intentional_runs_have_one_version_and_retry_returns_original(self):
        self.assertEqual(self.save().status_code, 200)
        payload, preview = self.prepare()
        other = AnalystStore(self.database_url)
        self.addCleanup(other.close)
        client2 = self.connect(other)
        barrier = threading.Barrier(2)
        def execute(client, key):
            barrier.wait(timeout=10)
            return post_json_with_csrf(client, self.path + "/runs", {**payload,
                "expected_preparation_hash": preview["preparation_hash"], "idempotency_key": key})
        with ThreadPoolExecutor(max_workers=2) as pool:
            futures = [pool.submit(execute, client, key) for client, key in ((self.client, "first"), (client2, "second"))]
            responses = [future.result(timeout=30) for future in futures]
        self.assertEqual([r.status_code for r in responses], [201, 201], [r.text for r in responses])
        r1, r2 = [r.json() for r in responses]
        self.assertNotEqual(r1["id"], r2["id"])
        self.assertEqual(r1["scenario_version_id"], r2["scenario_version_id"])
        self.assertEqual(self.launch((payload, preview), "first")["id"], r1["id"])
        refused = post_json_with_csrf(self.client, self.path + "/runs", {**payload, "resolution_hours": 2,
            "expected_preparation_hash": preview["preparation_hash"], "idempotency_key": "first"})
        self.assertEqual(refused.status_code, 409)

    def test_stale_editor_and_stale_preview_leave_no_partial_execution(self):
        self.assertEqual(self.save().status_code, 200)
        state = self.state()
        payload, preview = self.prepare()
        unsaved_price = post_json_with_csrf(self.client, self.path + "/preview", {**payload, "price_time_series_set_id": None})
        self.assertEqual(unsaved_price.status_code, 409, unsaved_price.text)
        self.assertEqual(self.save(state, value=2000).status_code, 200)
        refused = self.save(state, value=3000)
        self.assertEqual(refused.status_code, 409, refused.text)
        refused = post_json_with_csrf(self.client, self.path + "/runs", {**payload,
            "expected_preparation_hash": preview["preparation_hash"], "idempotency_key": "obsolete"})
        self.assertEqual(refused.status_code, 409, refused.text)
        self.assertEqual(len(self.store.list_scenario_versions(self.fixture["scenario"]["id"])), 1)
        self.assertEqual(self.store.list_scenario_runs(self.fixture["scenario"]["id"]), [])

    def test_legacy_runs_remain_unassigned_and_original_link_is_accessible(self):
        old = seed_hydraulic_mesa_run(self.store, self.fixture, self.temp.name)
        self.assertEqual(self.save(base_scenario_version_id=None).status_code, 200)
        params = {**self.params, "variant_id": self.fixture["variant"]["id"]}
        history = self.client.get(self.path.removesuffix("/hydraulic-execution") + "/history", params=params).json()
        self.assertIn(old["id"], [run["id"] for run in history["unassigned_runs"]])
        self.assertIsNone(next(run for run in history["runs"] if run["id"] == old["id"])["variant_id"])
        self.assertEqual(self.client.get(self.path.removesuffix("/hydraulic-execution"), params={**params, "run_id": old["id"]}).status_code, 200)


class ElectricalVariantRevisionTests(unittest.TestCase):
    setUp = electrical_tests.MesaExecutionApiTests.setUp
    connect = electrical_tests.MesaExecutionApiTests.connect
    preview = electrical_tests.MesaExecutionApiTests.preview
    launch = electrical_tests.MesaExecutionApiTests.launch

    def test_repeat_uses_one_version_and_distinct_runs(self):
        preview = self.preview()
        first, second = self.launch(preview, "one"), self.launch(preview, "two")
        self.assertEqual((first.status_code, second.status_code), (201, 201))
        self.assertNotEqual(first.json()["id"], second.json()["id"])
        self.assertEqual(first.json()["scenario_version_id"], second.json()["scenario_version_id"])
        self.assertEqual(first.json()["variant_revision_id"], second.json()["variant_revision_id"])


class CanonicalExecutableIdentityTests(unittest.TestCase):
    def test_equivalent_number_and_instant_forms_preserve_real_differences(self):
        self.assertEqual(fingerprint({"x": 1, "at": "2026-11-01T00:00:00Z"}), fingerprint({"at": "2026-10-31T21:00:00-03:00", "x": 1.0}))
        self.assertNotEqual(fingerprint({"x": 1}), fingerprint({"x": 1.000000000000001}))
        self.assertNotEqual(canonical(True), canonical(1))
        with self.assertRaises(ValueError):
            canonical(float("nan"))


@unittest.skipUnless(os.environ.get("MESA_POSTGRES_TEST_URL"), "Set MESA_POSTGRES_TEST_URL to an isolated PostgreSQL cluster")
class PostgresHydraulicVariantRevisionTests(HydraulicVariantRevisionTests):
    """Each test owns a disposable database, including concurrent connections."""
    def setUp(self):
        import psycopg
        from psycopg import sql
        root = os.environ["MESA_POSTGRES_TEST_URL"]
        database = "mesa_variants_" + uuid.uuid4().hex
        with psycopg.connect(root, autocommit=True) as connection:
            connection.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(database)))
        def drop_database():
            with psycopg.connect(root, autocommit=True) as connection:
                connection.execute(sql.SQL("DROP DATABASE {} WITH (FORCE)").format(sql.Identifier(database)))
        self.addCleanup(drop_database)
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.database_url = urlunsplit(urlsplit(root)._replace(path="/" + database))
        self.store = AnalystStore(self.database_url)
        self.addCleanup(self.store.close)
        self.store.create_user(email="mesa@example.local", display_name="Analista", role="analyst",
            password_hash=hash_password("mesa test pass"))
        self.fixture = seed_executable_hydraulic_mesa(self.store)
        self.queue = RecordingRunQueue()
        self.client = self.connect(self.store)
        self.path = f"/api/scenarios/{self.fixture['scenario']['id']}/mesa/hydraulic-execution"
        self.params = {"case_id": self.fixture["case"]["id"]}
