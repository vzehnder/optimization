"""MESA-MOD-003 behavior through the agreed authenticated HTTP interface."""
import tempfile
import time
import unittest
from pathlib import Path
from concurrent.futures import ThreadPoolExecutor

from fastapi.testclient import TestClient

from app.auth import hash_password
from app.main import create_app
from app.persistence import AnalystStore
from tests.auth_test_helpers import login_json_with_csrf, post_json_with_csrf
from tests.mesa_execution_fixture import seed_executable_mesa
from tests.mesa_hydraulic_execution_fixture import seed_executable_hydraulic_mesa
from tests.mesa_hydraulic_fixture import bind_hydraulic_mesa_inflow
from tests.mesa_comparison_fixture import seed_comparison_runs


class MesaInputSourcesTests(unittest.TestCase):
    def setUp(self):
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.store = AnalystStore(f"sqlite:///{Path(self.temp.name) / 'sources.sqlite3'}")
        self.addCleanup(self.store.close)
        self.store.create_user(email="mesa@example.local", display_name="Analista", role="analyst",
                               password_hash=hash_password("mesa test pass"))
        self.fixture = seed_executable_mesa(self.store)
        self.client = self.enterContext(TestClient(create_app(
            store=self.store, auth_enabled=True, artifact_root=self.temp.name)))
        login_json_with_csrf(self.client, "mesa@example.local", "mesa test pass")
        self.path = f"/api/scenarios/{self.fixture['scenario']['id']}/mesa"
        self.params = {"case_id": self.fixture["case"]["id"], "variant_id": self.fixture["variant"]["id"]}
        self.input = f"{self.path}/inputs/{self.fixture['object']['id']}/load_demand_mw"
        original = self.store.read_canonical_revision(self.fixture["receipt"]["revision_id"])
        self.forecast = self.store.publish_canonical_set_revision(
            project_id=self.fixture["project"]["id"], name="Demanda proyectada", data_class_key="forecast",
            timezone="America/Santiago", signals=[{"series_key": "forecast", "display_name": "Pronóstico demanda",
                "semantic_type_key": "load_demand", "unit_key": "mw", "signal_role": "input", "aggregation": "mean"}],
            periods=original["periods"], values={"forecast": [20, 30]}, actor="forecast-loader")

    def sources(self):
        response = self.client.get(self.input + "/sources", params=self.params)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def configure(self, policy="prefer_real"):
        return post_json_with_csrf(self.client, self.input + "/sources", {
            **self.params, "expected": self.sources()["expected"], "policy": policy,
            "real_signal_id": self.fixture["receipt"]["signal_ids"]["demand"],
            "projected_signal_id": self.forecast["signal_ids"]["forecast"], "confirm": True})

    def test_sources_and_policy_persist_per_input_without_replacing_real_original(self):
        initial = self.sources()
        self.assertEqual(initial["policy"], "prefer_real")
        self.assertEqual(initial["real"]["signal_id"], self.fixture["receipt"]["signal_ids"]["demand"])
        self.assertIsNone(initial["projected"])
        saved = self.configure("projected_only")
        self.assertEqual(saved.status_code, 201, saved.text)
        reloaded = self.sources()
        self.assertEqual(reloaded["policy"], "projected_only")
        self.assertEqual(reloaded["real"]["signal_id"], initial["real"]["signal_id"])
        self.assertEqual(reloaded["projected"]["signal_id"], self.forecast["signal_ids"]["forecast"])
        layers = self.client.get(self.input + "/real-layers", params=self.params)
        self.assertEqual(layers.status_code, 200, layers.text)
        self.assertEqual([r["original"] for r in layers.json()["rows"]], [10, 12])

    def test_projected_adjustments_have_their_own_original_history_and_zero(self):
        self.assertEqual(self.configure().status_code, 201)
        target = self.input + "/projected-layers"
        response = self.client.get(target, params=self.params)
        self.assertEqual(response.status_code, 200, response.text)
        layers = response.json()
        self.assertEqual([r["original"] for r in layers["rows"]], [20, 30])
        saved = post_json_with_csrf(self.client, target, {**self.params,
            "expected": layers["expected"], "unit": "MW", "confirm": True, "reason": "Proyección corregida",
            "changes": [{"start": layers["rows"][0]["start"], "end": layers["rows"][0]["end"], "value": 0}]})
        self.assertEqual(saved.status_code, 201, saved.text)
        reloaded = self.client.get(target, params=self.params).json()
        self.assertEqual([(r["original"], r["manual"], r["effective"]) for r in reloaded["rows"]],
                         [(20, 0, 0), (30, None, 30)])
        self.assertEqual(reloaded["history"][0]["reason"], "Proyección corregida")
        real = self.client.get(self.input + "/real-layers", params=self.params).json()
        self.assertEqual([r["effective"] for r in real["rows"]], [10, 12])
        self.assertEqual(real["history"], [])

    def publish_real(self, values=(11,), periods=None):
        source = self.store.read_canonical_revision(self.fixture["receipt"]["revision_id"])
        return self.store.publish_canonical_set_revision(project_id=self.fixture["project"]["id"],
            set_id=self.fixture["receipt"]["set_id"], name="Demanda medida", data_class_key="real",
            timezone="America/Santiago", signals=[{"series_key": "demand", "display_name": "Demanda medida",
                "semantic_type_key": "load_demand", "unit_key": "mw", "signal_role": "input", "aggregation": "mean"}],
            periods=periods or source["periods"][:len(values)], values={"demand": list(values)}, actor="measurement-loader")

    def test_mesa_chooses_real_then_projected_per_interval_with_truthful_provenance(self):
        self.assertEqual(self.configure().status_code, 201)
        self.publish_real()
        response = self.client.get(self.path, params=self.params)
        self.assertEqual(response.status_code, 200, response.text)
        series = next(c["series"] for c in response.json()["components"] if c["entity_id"] == "load_north")
        self.assertEqual([p["value"] for p in series["points"]], [11, 30])
        self.assertEqual([(r["selected_class"], r["provenance"]) for r in series["input_selection_rows"]],
                         [("real", "original"), ("projected", "original")])
        self.assertEqual(self.configure("projected_only").status_code, 201)
        response = self.client.get(self.path, params=self.params)
        series = next(c["series"] for c in response.json()["components"] if c["entity_id"] == "load_north")
        self.assertEqual([p["value"] for p in series["points"]], [20, 30])
        self.assertEqual([r["selected_class"] for r in series["input_selection_rows"]], ["projected", "projected"])

    def execution_payload(self):
        return {**self.params, "range_start": "2026-10-20T00:00:00-03:00", "range_end": "2026-10-20T02:00:00-03:00",
                "timezone": "America/Santiago", "resolution_hours": 1}

    def test_table_adjustment_wins_across_source_policies_until_cleared(self):
        def series():
            data = self.client.get(self.path, params=self.params).json()
            return next(c["series"] for c in data["components"] if c["entity_id"] == "load_north")
        def edit(value):
            current = series()
            row = current["real_layer_rows"][0]
            return post_json_with_csrf(self.client, self.path + "/table-adjustments", {**self.params,
                "input_key": current["adjustment_key"], "expected": current["adjustment_version"],
                "changes": [{"start": row["start"], "end": row["end"], "value": value}]})
        self.assertEqual(self.configure().status_code, 201)
        self.assertEqual(edit(0).status_code, 200)
        self.assertEqual(self.configure("projected_only").status_code, 201)
        self.publish_real()
        row = series()["real_layer_rows"][0]
        self.assertEqual((row["original"], row["manual"], row["effective"]), (20, 0, 0))
        preview = post_json_with_csrf(self.client, self.path + "/execution/preview", self.execution_payload())
        self.assertEqual(preview.status_code, 200, preview.text)
        demand = next(s for s in preview.json()["series_bindings"] if s["signal_key"] == "load_demand_mw")
        self.assertEqual([r["effective"] for r in demand["input_selection"]["rows"]], [0, 30])
        self.assertEqual(edit(None).status_code, 200)
        self.assertEqual([r["value"] for r in series()["points"]], [20, 30])

    def wait_run(self, run_id):
        deadline = time.monotonic() + 240
        while time.monotonic() < deadline:
            run = self.client.get(f"/api/runs/{run_id}").json()["run"]
            if run["status"] in ("succeeded", "failed"):
                break
            time.sleep(0.2)
        self.assertEqual(run["status"], "succeeded", run)

    def test_execution_freezes_selection_and_rejects_a_changed_original_before_running(self):
        self.assertEqual(self.configure().status_code, 201)
        self.publish_real()
        payload = self.execution_payload()
        preview = post_json_with_csrf(self.client, self.path + "/execution/preview", payload)
        self.assertEqual(preview.status_code, 200, preview.text)
        lineage = next(s for s in preview.json()["series_bindings"] if s["signal_key"] == "load_demand_mw")
        self.assertEqual([r["effective"] for r in lineage["input_selection"]["rows"]], [11, 30])
        self.assertEqual(lineage["input_selection"]["policy"], "prefer_real")
        self.publish_real((11, 14))
        obsolete = post_json_with_csrf(self.client, self.path + "/execution/runs", {**payload,
            "expected_preparation_hash": preview.json()["preparation_hash"], "idempotency_key": "obsolete-sources"})
        self.assertEqual(obsolete.status_code, 409, obsolete.text)
        preview = post_json_with_csrf(self.client, self.path + "/execution/preview", payload)
        self.assertEqual(preview.status_code, 200, preview.text)
        launched = post_json_with_csrf(self.client, self.path + "/execution/runs", {**payload,
            "expected_preparation_hash": preview.json()["preparation_hash"], "idempotency_key": "selected-sources"})
        self.assertEqual(launched.status_code, 201, launched.text)
        version_path = f"/api/scenario-versions/{launched.json()['scenario_version_id']}"
        snapshot = self.client.get(version_path).json()["scenario_version"]
        self.assertEqual([p["load_demand_mw"]["load_north"] for p in snapshot["system_case_json"]["time_series"]], [11, 14])
        self.wait_run(launched.json()["run_id"])
        self.publish_real((16, 18))
        self.assertEqual(self.client.get(version_path).json()["scenario_version"], snapshot)

    def test_existing_validation_endpoint_obeys_the_saved_projected_policy(self):
        self.assertEqual(self.configure("projected_only").status_code, 201)
        target = f"/api/scenarios/{self.fixture['scenario']['id']}/case/variants/{self.params['variant_id']}/validate"
        response = post_json_with_csrf(self.client, target, {
            "range_start": "2026-10-20T00:00:00-03:00", "range_end": "2026-10-20T02:00:00-03:00"})
        self.assertEqual(response.status_code, 200, response.text)
        source = next(s for s in response.json()["series_bindings"] if s["signal_key"] == "load_demand_mw")
        self.assertEqual([r["effective"] for r in source["input_selection"]["rows"]], [20, 30])

    def test_historical_comparison_keeps_the_executed_source_classes_after_real_updates(self):
        self.assertEqual(self.configure("projected_only").status_code, 201)
        seed_comparison_runs(self.store, self.fixture, self.temp.name)
        self.publish_real((22, 33))
        self.assertEqual(self.configure("prefer_real").status_code, 201)
        response = self.client.get(self.path + "/comparison", params={**self.params, "run_id": self.fixture["run"]["id"]})
        self.assertEqual(response.status_code, 200, response.text)
        demand = next(s for s in response.json()["series"] if s["signal_key"] == "load_demand_mw")
        self.assertEqual([p["value"] for p in demand["after"]["points"]], [20, 30])
        self.assertEqual(demand["after"]["input_policy"], "projected_only")
        self.assertEqual([r["selected_class"] for r in demand["after"]["input_selection_rows"]], ["projected", "projected"])

    def test_forced_projection_never_fills_its_gap_with_real_and_manual_real_wins_by_default(self):
        source = self.store.read_canonical_revision(self.forecast["revision_id"])
        self.store.publish_canonical_set_revision(project_id=self.fixture["project"]["id"],
            set_id=self.forecast["set_id"], name="Demanda proyectada", data_class_key="forecast",
            timezone="America/Santiago", signals=[{"series_key": "forecast", "display_name": "Pronóstico demanda",
                "semantic_type_key": "load_demand", "unit_key": "mw", "signal_role": "input", "aggregation": "mean"}],
            periods=source["periods"][:1], values={"forecast": [20]}, actor="forecast-loader")
        self.assertEqual(self.configure("projected_only").status_code, 201)
        response = post_json_with_csrf(self.client, self.path + "/execution/preview", self.execution_payload())
        self.assertEqual(response.status_code, 400, response.text)
        for label in ("load_north", "load_demand_mw", "2026-10-20T01:00:00"):
            self.assertIn(label, response.text)
        self.publish_real()
        self.assertEqual(self.configure().status_code, 201)
        target = self.input + "/real-layers"
        layers = self.client.get(target, params=self.params).json()
        saved = post_json_with_csrf(self.client, target, {**self.params, "expected": layers["expected"],
            "unit": "MW", "confirm": True, "reason": "Real manual sin medición",
            "changes": [{"start": "2026-10-20T01:00:00-03:00", "end": "2026-10-20T02:00:00-03:00", "value": 0}]})
        self.assertEqual(saved.status_code, 201, saved.text)
        mesa = self.client.get(self.path, params=self.params).json()
        series = next(c["series"] for c in mesa["components"] if c["entity_id"] == "load_north")
        self.assertEqual([r["effective"] for r in series["input_selection_rows"]], [11, 0])
        self.assertEqual(series["input_selection_rows"][1]["selected_class"], "real")
        self.assertEqual(series["input_selection_rows"][1]["provenance"], "manual")

    def test_hydraulic_run_combines_corrected_real_inflow_and_projected_price_with_explicit_resampling(self):
        fixture = seed_executable_hydraulic_mesa(self.store)
        real = bind_hydraulic_mesa_inflow(self.store, fixture, fixture["variant"])
        scenario_id, variant_id = fixture["scenario"]["id"], fixture["variant"]["id"]
        root = f"/api/scenarios/{scenario_id}/mesa"
        params = {"case_id": fixture["case"]["id"], "variant_id": variant_id}
        plant = next(o for o in self.store.list_linkable_objects(project_id=fixture["project"]["id"])
                     if o["object_kind"] == "hydraulic_plant" and o["object_key"] == "plant_1")
        prices = self.store.publish_canonical_set_revision(project_id=fixture["project"]["id"],
            name="CMg proyectado", data_class_key="forecast", timezone="UTC",
            signals=[{"series_key": "cmg", "display_name": "CMg proyectado", "semantic_type_key": "energy_price",
                      "unit_key": "usd_per_mwh", "signal_role": "input", "aggregation": "mean"}],
            periods=self.store.read_canonical_revision(real["revision_id"])["periods"], values={"cmg": [50, 70]}, actor="fixture")
        bindings = self.store.read_case_bindings(scenario_id=scenario_id, variant_id=variant_id)
        batch = {"expected_bindings_revision": bindings["meta"]["bindings_revision"], "operations": [{
            "client_operation_id": "prices", "action": "create", "linkable_object_id": plant["id"],
            "binding_role_key": "hydraulic_plant_price", "signal_id": prices["signal_ids"]["cmg"],
            "revision": {"mode": "current", "revision_id": prices["revision_id"], "content_hash": prices["content_hash"]},
            "catalog_association_id": None, "reason_code": "variant_input_selected"}]}
        pre = self.store.prevalidate_case_binding_batch(scenario_id=scenario_id, variant_id=variant_id, document=batch, actor_class="internal")
        self.store.commit_case_binding_batch(scenario_id=scenario_id, variant_id=variant_id, document=batch,
            actor_user={"id": 1, "email": "fixture", "role": "analyst"}, actor_class="internal", request_id="mixed-prices",
            prevalidation_token=pre["prevalidation_token"], if_match=pre["commit_etag"], idempotency_key="mixed-prices", confirmed=True)
        target = f"{root}/variants/{variant_id}"
        state = self.client.get(target, params={"case_id": params["case_id"]}).json()
        csrf = self.client.get("/api/auth/csrf").json()["csrf_token"]
        saved = self.client.put(target, headers={"X-CSRF-Token": csrf}, json={"case_id": params["case_id"],
            "expected_revision_id": state["revision"]["id"], "base_scenario_version_id": fixture["version"]["id"],
            "parameters": {"objective": "market_value"}})
        self.assertEqual(saved.status_code, 200, saved.text)
        price_input = f"{root}/inputs/{plant['id']}/price_usd_per_mwh"
        sources = self.client.get(price_input + "/sources", params=params).json()
        configured = post_json_with_csrf(self.client, price_input + "/sources", {**params, "expected": sources["expected"],
            "policy": "projected_only", "real_signal_id": None, "projected_signal_id": prices["signal_ids"]["cmg"], "confirm": True})
        self.assertEqual(configured.status_code, 201, configured.text)
        reservoir = next(c for c in self.client.get(root, params=params).json()["components"] if c["entity_id"] == "reservoir")
        for target, unit, index, value in ((f"{root}/inputs/{reservoir['linkable_object_id']}/natural_inflow_m3s/real-layers", "m3/s", 0, 5),
                                            (price_input + "/projected-layers", "USD/MWh", 1, 90)):
            layers = self.client.get(target, params=params)
            self.assertEqual(layers.status_code, 200, layers.text)
            layer = layers.json()
            row = layer["rows"][index]
            saved = post_json_with_csrf(self.client, target, {**params, "expected": layer["expected"], "unit": unit,
                "reason": "Corrección independiente", "confirm": True,
                "changes": [{"start": row["start"], "end": row["end"], "value": value}]})
            self.assertEqual(saved.status_code, 201, saved.text)
        payload = {**params, "range_start": "2026-10-20T00:00:00Z", "range_end": "2026-10-20T02:00:00Z", "resolution_hours": 2}
        preview = post_json_with_csrf(self.client, root + "/hydraulic-execution/preview", payload)
        self.assertEqual(preview.status_code, 200, preview.text)
        period = preview.json()["preview_periods"][0]
        self.assertEqual(period["natural_inflow_m3s"], {"reservoir": 7})
        self.assertEqual(period["plant_price_usd_per_mwh"], {"plant_1": 70})
        run = post_json_with_csrf(self.client, root + "/hydraulic-execution/runs", {**payload,
            "expected_preparation_hash": preview.json()["preparation_hash"], "idempotency_key": "mixed-hydraulic"})
        self.assertEqual(run.status_code, 201, run.text)
        self.wait_run(run.json()["run_id"])
        snapshot = self.client.get(f"/api/scenario-versions/{run.json()['scenario_version_id']}").json()["scenario_version"]
        sources = snapshot["generation_metadata"]["series_bindings"]
        inflow = next(s["input_selection"] for s in sources if s["signal_key"] == "natural_inflow_m3s")
        price = next(s["input_selection"] for s in sources if s["signal_key"] == "price_usd_per_mwh")
        self.assertEqual([r["selected_class"] for r in inflow["rows"]], ["real", "real"])
        self.assertEqual([r["effective"] for r in price["rows"]], [50, 90])
        self.assertEqual(price["policy"], "projected_only")
        self.assertEqual(price["transformation"], "duration_weighted_mean; finer_steps_constant")
        self.assertEqual(price["layers"]["projected"]["original_content_hash"], prices["content_hash"])

    def test_projected_publication_preserves_adjustments_and_rejects_an_obsolete_editor(self):
        self.assertEqual(self.configure("projected_only").status_code, 201)
        target = self.input + "/projected-layers"
        layers = self.client.get(target, params=self.params).json()
        row = layers["rows"][0]
        payload = {**self.params, "expected": layers["expected"], "unit": "MW", "reason": "Corrección", "confirm": True,
                   "changes": [{"start": row["start"], "end": row["end"], "value": 0}]}
        self.assertEqual(post_json_with_csrf(self.client, target, payload).status_code, 201)
        before = self.client.get(target, params=self.params).json()
        source = self.store.read_canonical_revision(self.forecast["revision_id"])
        self.store.publish_canonical_set_revision(project_id=self.fixture["project"]["id"], set_id=self.forecast["set_id"],
            name="Pronóstico actualizado", data_class_key="forecast", timezone="America/Santiago",
            signals=[{"series_key": "forecast", "display_name": "Pronóstico demanda", "semantic_type_key": "load_demand",
                      "unit_key": "mw", "signal_role": "input", "aggregation": "mean"}],
            periods=source["periods"], values={"forecast": [21, 31]}, actor="forecast-loader")
        refused = post_json_with_csrf(self.client, target, {**payload, "expected": before["expected"]})
        self.assertEqual(refused.status_code, 409, refused.text)
        updated = self.client.get(target, params=self.params).json()
        self.assertEqual([r["effective"] for r in updated["rows"]], [0, 31])
        self.assertEqual(updated["manual_revision_id"], before["manual_revision_id"])
        removed = post_json_with_csrf(self.client, target, {**payload, "expected": updated["expected"],
            "changes": [{"start": row["start"], "end": row["end"], "value": None}]})
        self.assertEqual(removed.status_code, 201, removed.text)
        self.assertEqual([r["effective"] for r in removed.json()["rows"]], [21, 31])

    def test_two_connections_cannot_overwrite_a_concurrent_source_policy(self):
        other_store = AnalystStore(self.store.database_url)
        self.addCleanup(other_store.close)
        other = self.enterContext(TestClient(create_app(store=other_store, auth_enabled=True)))
        login_json_with_csrf(other, "mesa@example.local", "mesa test pass")
        before = self.sources()
        payload = {**self.params, "expected": before["expected"], "real_signal_id": before["real"]["signal_id"],
                   "projected_signal_id": self.forecast["signal_ids"]["forecast"], "confirm": True}
        with ThreadPoolExecutor(max_workers=2) as pool:
            responses = list(pool.map(lambda pair: post_json_with_csrf(pair[0], self.input + "/sources",
                {**payload, "policy": pair[1]}), [(self.client, "prefer_real"), (other, "projected_only")]))
        self.assertEqual(sorted(r.status_code for r in responses), [201, 409], [r.text for r in responses])
        winner = next(r.json() for r in responses if r.status_code == 201)
        self.assertEqual(self.sources()["policy"], winner["policy"])

    def test_source_selection_enforces_scope_compatibility_session_and_csrf(self):
        foreign = seed_executable_mesa(self.store, name="Ajeno")
        before = self.sources()
        self.assertNotIn(foreign["receipt"]["signal_ids"]["demand"], [c["signal_id"] for c in before["candidates"]])
        payload = {**self.params, "expected": before["expected"], "policy": "prefer_real", "confirm": True,
            "real_signal_id": foreign["receipt"]["signal_ids"]["demand"], "projected_signal_id": self.forecast["signal_ids"]["forecast"]}
        denied = post_json_with_csrf(self.client, self.input + "/sources", payload)
        self.assertEqual(denied.status_code, 400, denied.text)
        self.assertEqual(self.sources(), before)
        for changed in ({"case_id": foreign["case"]["id"]}, {"variant_id": foreign["variant"]["id"]}):
            self.assertEqual(self.client.get(self.input + "/sources", params={**self.params, **changed}).status_code, 404)
        self.assertEqual(self.client.post(self.input + "/sources", json=payload).status_code, 403)
        outsider = self.enterContext(TestClient(self.client.app))
        self.assertEqual(outsider.get(self.input + "/sources", params=self.params).status_code, 401)
        self.store.create_user(email="external@example.local", display_name="Externo", role="external", password_hash=hash_password("external pass"))
        login_json_with_csrf(outsider, "external@example.local", "external pass")
        self.assertEqual(post_json_with_csrf(outsider, self.input + "/sources", payload).status_code, 404)
        wrong_class = post_json_with_csrf(self.client, self.input + "/sources", {**payload,
            "real_signal_id": self.forecast["signal_ids"]["forecast"]})
        self.assertEqual(wrong_class.status_code, 400, wrong_class.text)

    def test_incompatible_source_grids_are_rejected_before_replacing_the_saved_selection(self):
        self.store.publish_canonical_set_revision(project_id=self.fixture["project"]["id"], set_id=self.forecast["set_id"],
            name="Proyección desplazada", data_class_key="forecast", timezone="America/Santiago",
            signals=[{"series_key": "forecast", "display_name": "Pronóstico demanda", "semantic_type_key": "load_demand",
                      "unit_key": "mw", "signal_role": "input", "aggregation": "mean"}],
            periods=[{"timestamp_start": "2026-10-20T00:30:00-03:00", "timestamp_end": "2026-10-20T01:30:00-03:00", "duration_hours": 1},
                     {"timestamp_start": "2026-10-20T01:30:00-03:00", "timestamp_end": "2026-10-20T02:30:00-03:00", "duration_hours": 1}],
            values={"forecast": [20, 30]}, actor="forecast-loader")
        before = self.sources()
        saved = self.configure()
        self.assertEqual(saved.status_code, 400, saved.text)
        self.assertIn("grilla", saved.text)
        self.assertEqual(self.sources(), before)

    def test_removing_every_source_is_rejected_without_losing_the_editable_input(self):
        before = self.sources()
        response = post_json_with_csrf(self.client, self.input + "/sources", {**self.params,
            "expected": before["expected"], "policy": "prefer_real", "confirm": True,
            "real_signal_id": None, "projected_signal_id": None})
        self.assertEqual(response.status_code, 400, response.text)
        self.assertEqual(self.sources(), before)

    def test_explicit_selection_applies_to_an_input_previously_bound_to_synthetic_data(self):
        original = self.store.read_canonical_revision(self.fixture["receipt"]["revision_id"])
        synthetic = self.store.publish_canonical_set_revision(project_id=self.fixture["project"]["id"], name="Demanda sintética",
            data_class_key="synthetic", timezone="America/Santiago", signals=[{"series_key": "demand", "display_name": "Demanda sintética",
                "semantic_type_key": "load_demand", "unit_key": "mw", "signal_role": "input", "aggregation": "mean"}],
            periods=original["periods"], values={"demand": [6, 7]}, actor="fixture")
        scenario_id, variant_id = self.fixture["scenario"]["id"], self.params["variant_id"]
        bindings = self.store.read_case_bindings(scenario_id=scenario_id, variant_id=variant_id)
        binding = next(b for b in bindings["items"] if b["object"]["id"] == self.fixture["object"]["id"])
        batch = {"expected_bindings_revision": bindings["meta"]["bindings_revision"], "operations": [{
            "action": "replace", "client_operation_id": "synthetic", "binding_id": binding["binding_id"],
            "expected_lifecycle_revision": binding["lifecycle_revision"], "linkable_object_id": self.fixture["object"]["id"],
            "binding_role_key": "load_demand", "signal_id": synthetic["signal_ids"]["demand"],
            "revision": {"mode": "current", "revision_id": synthetic["revision_id"], "content_hash": synthetic["content_hash"]},
            "catalog_association_id": None, "reason_code": "variant_input_selected", "reason_text": "Fixture sintética"}]}
        pre = self.store.prevalidate_case_binding_batch(scenario_id=scenario_id, variant_id=variant_id, document=batch, actor_class="internal")
        self.store.commit_case_binding_batch(scenario_id=scenario_id, variant_id=variant_id, document=batch,
            actor_user={"id": 1, "email": "fixture", "role": "analyst"}, actor_class="internal", request_id="synthetic",
            prevalidation_token=pre["prevalidation_token"], if_match=pre["commit_etag"], idempotency_key="synthetic", confirmed=True)
        self.assertEqual(self.configure("projected_only").status_code, 201)
        mesa = self.client.get(self.path, params=self.params).json()
        series = next(c["series"] for c in mesa["components"] if c["entity_id"] == "load_north")
        self.assertEqual([p["value"] for p in series["points"]], [20, 30])
        target = f"/api/scenarios/{scenario_id}/case/variants/{variant_id}/validate"
        validation = post_json_with_csrf(self.client, target, {"range_start": "2026-10-20T00:00:00-03:00", "range_end": "2026-10-20T02:00:00-03:00"})
        self.assertEqual(validation.status_code, 200, validation.text)
        source = next(s for s in validation.json()["series_bindings"] if s["signal_key"] == "load_demand_mw")
        self.assertEqual([r["effective"] for r in source["input_selection"]["rows"]], [20, 30])
