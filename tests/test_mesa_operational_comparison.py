"""MESA-MOD-007 behavior through the agreed authenticated HTTP boundary."""
import os
import unittest
import uuid
from io import BytesIO

from openpyxl import load_workbook

from app.persistence import AnalystStore
from tests import test_mesa_production_outputs as outputs
from tests.mesa_production_fixture import request_output, finish_output
from tests.auth_test_helpers import post_json_with_csrf


class OperationalComparisonTests(unittest.TestCase):
    setUp = outputs.ProductionOutputTests.setUp
    connect = outputs.ProductionOutputTests.connect
    mesa = outputs.ProductionOutputTests.mesa
    state = outputs.ProductionOutputTests.state
    activation = outputs.ProductionOutputTests.activation
    activate = outputs.ProductionOutputTests.activate
    consolidate = outputs.ProductionOutputTests.consolidate

    def prepare(self):
        self.production = self.activate(resolution_hours=24)["production"]
        requested = request_output(self.store, self.fixture, self.production["variant_id"],
                                   "2026-11-01T00:00:00-03:00", [11, 12, 13])
        finish_output(self.store, requested, self.temp.name)
        self.consolidate(requested[0])
        self.run = requested[0]
        self.obj = next(o for o in self.store.list_linkable_objects(project_id=self.fixture["project"]["id"])
                        if o["object_type_key"] == "component:battery")
        self.window = {"case_id": self.params["case_id"], "range_start": "2026-11-01T00:00:00-03:00",
                       "range_end": "2026-11-04T00:00:00-03:00"}
        self.url = self.mesa + f"/production/comparison/{self.obj['id']}/bess_discharge_power_mw"

    def read(self):
        result = self.client.get(self.url, params=self.window)
        self.assertEqual(result.status_code, 200, result.text)
        return result.json()

    def publish(self, values=(10, 0), *, semantic="bess_discharge_power", unit="mw",
                convention="period_start", aggregation="mean", kind="real", set_id=None, periods=None,
                timezone="America/Santiago"):
        return self.store.publish_canonical_set_revision(project_id=self.fixture["project"]["id"],
            set_id=set_id, name=f"Medición de operación {set_id or uuid.uuid4().hex}", data_class_key=kind, timezone=timezone,
            timestamp_convention=convention,
            signals=[{"series_key": "measurement", "display_name": "Medición de operación",
                      "semantic_type_key": semantic, "unit_key": unit, "signal_role": "input", "aggregation": aggregation}],
            periods=periods or [
                {"timestamp_start": "2026-11-01T00:00:00-03:00", "timestamp_end": "2026-11-02T00:00:00-03:00", "duration_hours": 24},
                {"timestamp_start": "2026-11-02T00:00:00-03:00", "timestamp_end": "2026-11-03T00:00:00-03:00", "duration_hours": 24}],
            values={"measurement": list(values)}, actor="measurement-loader")

    def bind(self, source, **changes):
        return post_json_with_csrf(self.client, self.url + "/source", {
            **self.window, "expected": self.read()["expected"], "confirm": True,
            "signal_id": source["signal_ids"]["measurement"], "timestamp_convention": "period_start", **changes})

    def test_measurement_binding_survives_reload_and_compares_only_observed_intervals(self):
        self.prepare()
        empty = self.read()
        self.assertEqual([p["effective"] for p in empty["rows"]], [None, None, None])
        source = self.publish()
        saved = self.bind(source)
        self.assertEqual(saved.status_code, 201, saved.text)
        other = AnalystStore(self.database_url)
        self.addCleanup(other.close)
        self.client = self.connect(other)
        result = self.read()
        self.assertEqual(result["source"]["signal_id"], source["signal_ids"]["measurement"])
        self.assertEqual(result["source"]["revision_id"], source["revision_id"])
        self.assertEqual([p["original"] for p in result["rows"]], [10, 0, None])
        self.assertEqual([p["optimal"] for p in result["rows"]], [11, 12, 13])
        self.assertEqual([p["difference"] for p in result["rows"]], [1, 12, None])
        self.assertEqual(result["rows"][0]["optimal_origin"]["run_id"], self.run["id"])

    def adjust(self, value, index=0, **changes):
        current = self.read()
        row = current["rows"][index]
        return post_json_with_csrf(self.client, self.url + "/manual", {
            **self.window, "expected": current["expected"], "confirm": True, "unit": current["unit"],
            "reason": "Medición corregida", "changes": [{"start": row["start"], "end": row["end"], "value": value}], **changes})

    def test_manual_correction_preserves_original_snapshot_and_updated_measurement(self):
        self.prepare()
        source = self.publish()
        self.assertEqual(self.bind(source).status_code, 201)
        before = self.client.get(f"/api/scenario-versions/{self.run['scenario_version_id']}").json()
        self.assertIn("scenario_version", before)
        analysis = self.state()
        response = self.adjust(0)
        self.assertEqual(response.status_code, 201, response.text)
        result = self.read()
        self.assertEqual([(r["original"], r["manual"], r["effective"], r["difference"]) for r in result["rows"]],
                         [(10, 0, 0, 11), (0, None, 0, 12), (None, None, None, None)])
        self.assertEqual(result["history"][0]["reason"], "Medición corregida")
        self.assertTrue(result["manual_revision_id"])
        updated = self.publish((20, 2), set_id=source["set_id"])
        self.assertEqual(self.read()["source"]["revision_id"], updated["revision_id"])
        self.assertEqual(self.read()["rows"][0]["effective"], 0)
        self.assertEqual(self.adjust(None).status_code, 201)
        self.assertEqual(self.read()["rows"][0]["difference"], -9)
        self.assertEqual(self.adjust(5, 2).status_code, 201)
        self.assertEqual(self.read()["rows"][2]["difference"], 8)
        self.assertEqual(self.adjust(None, 2).status_code, 201)
        self.assertIsNone(self.read()["rows"][2]["effective"])
        self.assertEqual(self.state(), analysis)
        self.assertEqual(self.client.get(f"/api/scenario-versions/{self.run['scenario_version_id']}").json(), before)

    def test_energy_uses_exact_end_instant_and_the_same_real_adjustment_as_initial_state(self):
        self.prepare()
        self.url = self.mesa + f"/production/comparison/{self.obj['id']}/bess_stored_energy_mwh"
        source = self.publish((3, 5), semantic="stored_energy", unit="mwh", aggregation="last")
        response = self.bind(source)
        self.assertEqual(response.status_code, 201, response.text)
        result = self.read()
        self.assertEqual([p["original"] for p in result["rows"]], [5, None, None])
        self.assertEqual([p["difference"] for p in result["rows"]], [-3, None, None])
        self.assertEqual(result["rows"][0]["at"], "2026-11-02T03:00:00+00:00")
        self.assertEqual(self.adjust(4).status_code, 201)
        states = self.client.get(self.mesa + "/initial-states", params={"case_id": self.params["case_id"],
            "variant_id": self.production["variant_id"], "at": "2026-11-02T00:00:00-03:00"})
        self.assertEqual(states.status_code, 200, states.text)
        self.assertEqual(states.json()["items"][0]["effective"], 4)
        self.assertEqual(states.json()["items"][0]["original"], 5)
        self.assertEqual(self.adjust(99).status_code, 400)
        self.assertEqual(self.read()["rows"][0]["effective"], 4)

    def test_catalog_supports_bess_charge_and_renewable_operation_without_mixing_magnitudes(self):
        self.prepare()
        output = self.client.get(self.mesa + "/production/outputs", params=self.window).json()
        for key, semantic, values, delta in (
            ("bess_charge_power_mw", "bess_charge_power", [1, 0], [-1, 0, None]),
            ("renewable_used_power_mw", "renewable_generation", [1, 0], [0, 1, None]),
            ("renewable_curtailed_power_mw", "renewable_curtailment", [2, 0], [-2, 0, None]),
        ):
            with self.subTest(signal=key):
                target = next(s for s in output["series"] if s["signal_key"] == key)
                self.url = self.mesa + f"/production/comparison/{target['object_id']}/{key}"
                self.read()
                source = self.publish(values, semantic=semantic)
                self.assertEqual(self.bind(source).status_code, 201)
                self.assertEqual([r["difference"] for r in self.read()["rows"]], delta)
                incompatible = self.publish((3, 4), semantic="bess_discharge_power")
                self.assertEqual(self.bind(incompatible).status_code, 400)
                self.assertEqual(self.read()["source"]["signal_id"], source["signal_ids"]["measurement"])

    def test_forecasts_incompatible_intervals_and_changed_temporal_contract_never_supply_real(self):
        self.prepare()
        source = self.publish()
        self.assertEqual(self.bind(source).status_code, 201)
        before = self.read()
        for candidate in (
            self.publish(kind="forecast"),
            self.publish(semantic="stored_energy", unit="mwh", aggregation="last"),
            self.publish(periods=[
                {"timestamp_start": "2026-11-01T00:30:00-03:00", "timestamp_end": "2026-11-02T00:30:00-03:00", "duration_hours": 24},
                {"timestamp_start": "2026-11-02T00:30:00-03:00", "timestamp_end": "2026-11-03T00:30:00-03:00", "duration_hours": 24}]),
        ):
            self.assertEqual(self.bind(candidate).status_code, 400)
            self.assertEqual(self.read()["rows"], before["rows"])
        self.publish((19, 21), set_id=source["set_id"], timezone="UTC")
        invalid = self.read()
        self.assertIn("zona", invalid["error"])
        self.assertEqual([r["effective"] for r in invalid["rows"]], [None, None, None])
        self.assertEqual([r["difference"] for r in invalid["rows"]], [None, None, None])
        self.assertEqual([r["optimal"] for r in invalid["rows"]], [11, 12, 13])

    def test_stale_edit_is_rejected_and_repeated_manual_save_is_idempotent(self):
        self.prepare()
        source = self.publish()
        self.assertEqual(self.bind(source).status_code, 201)
        stale = self.read()["expected"]
        self.assertEqual(self.adjust(9).status_code, 201)
        self.assertEqual(self.adjust(8, expected=stale).status_code, 409)
        previous = self.read()
        self.assertEqual(self.adjust(9).status_code, 201)
        self.assertEqual(self.read(), previous)
        changed = self.publish((20, 21), set_id=source["set_id"])
        self.assertEqual(self.adjust(8, expected=previous["expected"]).status_code, 409)
        self.assertEqual(self.read()["source"]["revision_id"], changed["revision_id"])
        self.assertEqual(self.read()["rows"][0]["effective"], 9)

    def test_two_connections_cannot_overwrite_the_same_measurement_revision(self):
        from concurrent.futures import ThreadPoolExecutor
        self.prepare()
        source = self.publish()
        self.assertEqual(self.bind(source).status_code, 201)
        current = self.read()
        other = AnalystStore(self.database_url)
        self.addCleanup(other.close)
        second = self.connect(other)
        row = current["rows"][0]
        def change(client, value):
            return post_json_with_csrf(client, self.url + "/manual", {**self.window, "expected": current["expected"],
                "unit": "MW", "confirm": True, "reason": "Corrección concurrente",
                "changes": [{"start": row["start"], "end": row["end"], "value": value}]}).status_code
        with ThreadPoolExecutor(max_workers=2) as pool:
            first, second_result = pool.submit(change, self.client, 8), pool.submit(change, second, 9)
            statuses = [first.result(), second_result.result()]
        self.assertEqual(sorted(statuses), [201, 409])
        self.assertEqual(self.read()["rows"][0]["effective"], 8 if statuses[0] == 201 else 9)

    def test_repeated_local_hour_keeps_distinct_real_and_optimal_intervals(self):
        production = self.activate()["production"]
        request = request_output(self.store, self.fixture, production["variant_id"], "2026-04-05T02:00:00Z", [11, 12, 13], resolution_hours=1)
        finish_output(self.store, request, self.temp.name)
        self.consolidate(request[0])
        obj = next(o for o in self.store.list_linkable_objects(project_id=self.fixture["project"]["id"])
                   if o["object_type_key"] == "component:battery")
        self.url = self.mesa + f"/production/comparison/{obj['id']}/bess_discharge_power_mw"
        self.window = {"case_id": self.params["case_id"], "range_start": "2026-04-04T23:00:00-03:00", "range_end": "2026-04-05T01:00:00-04:00"}
        source = self.publish((10, 20), periods=[
            {"timestamp_start": "2026-04-04T23:00:00-03:00", "timestamp_end": "2026-04-04T23:00:00-04:00", "duration_hours": 1},
            {"timestamp_start": "2026-04-04T23:00:00-04:00", "timestamp_end": "2026-04-05T00:00:00-04:00", "duration_hours": 1}])
        self.assertEqual(self.bind(source).status_code, 201)
        rows = self.read()["rows"]
        self.assertEqual([r["difference"] for r in rows], [1, -8, None])
        self.assertEqual([r["start"] for r in rows], ["2026-04-05T02:00:00+00:00", "2026-04-05T03:00:00+00:00", "2026-04-05T04:00:00+00:00"])
        self.assertEqual(self.adjust(0, 1).status_code, 201)
        self.assertEqual([r["effective"] for r in self.read()["rows"]], [10, 0, None])

    def test_comparison_checks_context_session_role_csrf_and_source_ownership(self):
        from fastapi.testclient import TestClient
        from app.main import create_app
        from app.auth import hash_password
        from tests.auth_test_helpers import login_json_with_csrf
        from tests.mesa_execution_fixture import seed_executable_mesa
        self.prepare()
        source = self.publish()
        self.assertEqual(self.bind(source).status_code, 201)
        before = self.read()
        body = {**self.window, "expected": before["expected"], "confirm": True,
                "signal_id": source["signal_ids"]["measurement"], "timestamp_convention": "period_start"}
        self.assertEqual(self.client.post(self.url + "/source", json=body).status_code, 403)
        alien = seed_executable_mesa(self.store, name="Otra operación")
        wrong = self.url.replace(f"/scenarios/{self.fixture['scenario']['id']}/", f"/scenarios/{alien['scenario']['id']}/")
        self.assertEqual(self.client.get(wrong, params=self.window).status_code, 404)
        original_fixture, self.fixture = self.fixture, alien
        foreign_source = self.publish()
        self.fixture = original_fixture
        self.assertEqual(self.bind(foreign_source).status_code, 404)
        isolated = TestClient(create_app(store=self.store, auth_enabled=True, run_queue=self.queue, artifact_root=self.temp.name))
        self.addCleanup(isolated.close)
        self.assertEqual(isolated.get(self.url, params=self.window).status_code, 401)
        self.store.create_user(email="external@example.local", display_name="Externo", role="external", password_hash=hash_password("external pass"))
        login_json_with_csrf(isolated, "external@example.local", "external pass")
        self.assertEqual(isolated.get(self.url, params=self.window).status_code, 404)
        self.assertEqual(post_json_with_csrf(isolated, self.url + "/source", body).status_code, 404)
        self.assertEqual(self.read()["rows"], before["rows"])

    def test_existing_object_catalog_can_create_and_load_an_operational_measurement(self):
        from tests.auth_test_helpers import csrf_headers
        self.prepare()
        root = f"/api/projects/{self.fixture['project']['id']}/linkable-objects/{self.obj['id']}/time-series/object-series"
        created = self.client.post(root, headers={**csrf_headers(self.client), "Idempotency-Key": "operational-definition"}, json={
            "object_series_key": "observed_discharge", "display_name": "Descarga real de planta",
            "intended_binding_role_key": "observed_bess_discharge_power", "semantic_type_key": "bess_discharge_power",
            "unit_key": "mw", "data_class_key": "real", "timezone": "America/Santiago",
            "temporal_contract": {"regularity": "regular", "nominal_resolution_seconds": 86400, "timestamp_convention": "period_start"},
            "source_expectation": {"kind": "manual", "display_name": "Medidor"}})
        self.assertEqual(created.status_code, 201, created.text)
        local = created.json()["object_series"]
        resource = root + f"/{local['signal_id']}"
        ingested = post_json_with_csrf(self.client, resource + "/revision-ingestions/points", {"mode": "replace_full", "expected_base": None,
            "points": [{"timestamp_start": "2026-11-01T00:00:00-03:00", "duration_seconds": 86400,
                        "values": {"observed_discharge": {"value": 7}}}]})
        self.assertEqual(ingested.status_code, 201, ingested.text)
        ingestion = ingested.json()["ingestion"]
        published = self.client.post(resource + f"/revision-ingestions/{ingestion['ingestion_id']}/publications",
            headers={**csrf_headers(self.client), "If-Match": created.headers["etag"], "Idempotency-Key": "operational-publication"},
            json={"validation_token": ingestion["validation_token"], "confirm": True, "reason_code": "observed_operation"})
        self.assertEqual(published.status_code, 201, published.text)
        bound = self.bind({"signal_ids": {"measurement": local["signal_id"]}})
        self.assertEqual(bound.status_code, 201, bound.text)
        self.assertEqual([r["difference"] for r in self.read()["rows"]], [4, None, None])
        self.assertIn(local["signal_id"], [s["signal_id"] for s in self.read()["candidates"]])

    def test_object_owned_state_is_available_to_comparison_and_next_initial_instant(self):
        from tests.auth_test_helpers import csrf_headers
        self.prepare()
        root = f"/api/projects/{self.fixture['project']['id']}/linkable-objects/{self.obj['id']}/time-series/object-series"
        created = self.client.post(root, headers={**csrf_headers(self.client), "Idempotency-Key": "state-definition"}, json={
            "object_series_key": "observed_energy", "display_name": "Energía medida",
            "intended_binding_role_key": "observed_stored_energy", "semantic_type_key": "stored_energy",
            "unit_key": "mwh", "data_class_key": "real", "timezone": "America/Santiago",
            "temporal_contract": {"regularity": "regular", "nominal_resolution_seconds": 86400, "timestamp_convention": "period_end"}})
        self.assertEqual(created.status_code, 201, created.text)
        local = created.json()["object_series"]
        resource = root + f"/{local['signal_id']}"
        prepared = post_json_with_csrf(self.client, resource + "/revision-ingestions/points", {"mode": "replace_full", "expected_base": None,
            "points": [{"timestamp_start": "2026-11-01T00:00:00-03:00", "duration_seconds": 86400,
                        "values": {"observed_energy": {"value": 6}}}]})
        self.assertEqual(prepared.status_code, 201, prepared.text)
        ingestion = prepared.json()["ingestion"]
        published = self.client.post(resource + f"/revision-ingestions/{ingestion['ingestion_id']}/publications",
            headers={**csrf_headers(self.client), "If-Match": created.headers["etag"], "Idempotency-Key": "state-publication"},
            json={"validation_token": ingestion["validation_token"], "confirm": True, "reason_code": "observed_state"})
        self.assertEqual(published.status_code, 201, published.text)
        self.url = self.mesa + f"/production/comparison/{self.obj['id']}/bess_stored_energy_mwh"
        bound = self.bind({"signal_ids": {"measurement": local["signal_id"]}}, timestamp_convention="period_end")
        self.assertEqual(bound.status_code, 201, bound.text)
        self.assertEqual([r["difference"] for r in self.read()["rows"]], [-4, None, None])
        state = self.client.get(self.mesa + "/initial-states", params={"case_id": self.params["case_id"],
            "variant_id": self.production["variant_id"], "at": "2026-11-02T00:00:00-03:00"})
        self.assertEqual(state.status_code, 200, state.text)
        observed = state.json()["items"][0]
        self.assertEqual(observed["original"], 6)
        self.assertEqual(observed["source"]["signal_id"], local["signal_id"])
        self.assertIn(local["signal_id"], [s["signal_id"] for s in observed["candidates"]])


class HydraulicOperationalComparisonTests(unittest.TestCase):
    setUp = outputs.HydraulicProductionOutputTests.setUp
    connect = outputs.HydraulicProductionOutputTests.connect
    mesa = outputs.HydraulicProductionOutputTests.mesa
    state = outputs.HydraulicProductionOutputTests.state
    activation = outputs.HydraulicProductionOutputTests.activation
    activate = outputs.HydraulicProductionOutputTests.activate
    consolidate = outputs.HydraulicProductionOutputTests.consolidate
    output = outputs.HydraulicProductionOutputTests.output
    read = OperationalComparisonTests.read
    publish = OperationalComparisonTests.publish
    bind = OperationalComparisonTests.bind
    adjust = OperationalComparisonTests.adjust

    def test_compares_imported_generation_means_and_end_elevations_to_production(self):
        from tests.mesa_hydraulic_fixture import seed_hydraulic_mesa_run
        from tests.test_mesa_variant_template import VariantTemplateTests
        fixture = self.fixture
        scenario = fixture["scenario"]["id"]
        variants = f"/api/scenarios/{scenario}/case/variants"
        path = f"{variants}/{fixture['variant']['id']}/excel-template"
        revision = self.client.get(path).json()["revision_id"]
        template = self.client.get(path + "/download", params={"revision_id": revision, "start_date": "2026-10-20",
            "end_date": "2026-10-20", "resolution_minutes": 30})
        book = VariantTemplateTests.open_download(self, template)
        power = book["Generación real"]
        power["B2"], power["B3"], power["B4"] = 0, 4, 1
        levels = book["Cota de embalse"]
        levels["B2"], levels["B4"] = 708, 710
        imported = VariantTemplateTests.upload(self, fixture, book)
        self.assertEqual(imported.status_code, 201, imported.text)
        production = self.activate(source_variant_id=imported.json()["variant_id"], expected_revision_id=imported.json()["revision_id"],
                                   timezone="UTC", grid_anchor="2026-10-20T00:00:00Z")["production"]
        run = seed_hydraulic_mesa_run(self.store, fixture, self.temp.name, variant_id=production["variant_id"])
        self.assertEqual(self.consolidate(run)["status"], "consolidated")
        self.window = {"case_id": self.params["case_id"], "range_start": "2026-10-20T00:00:00Z", "range_end": "2026-10-20T02:00:00Z"}
        outputs = self.output(**{k: self.window[k] for k in ("range_start", "range_end")})["series"]
        for entity, signal, expected in [("plant_1", "hydro_generation_power_mw", 2), ("reservoir", "hydro_reservoir_elevation_masl", 710)]:
            target = next(s for s in outputs if s["entity_id"] == entity and s["signal_key"] == signal)
            self.url = self.mesa + f"/production/comparison/{target['object_id']}/{signal}"
            first, partial = self.read()["rows"]
            self.assertEqual((first["original"], first["provenance"]), (expected, "excel"))
            self.assertAlmostEqual(first["difference"], first["optimal"] - expected)
            self.assertEqual((partial["original"], partial["difference"], partial["provenance"]), (None, None, "missing"))
            if signal == "hydro_generation_power_mw":
                self.assertEqual(self.adjust(3, index=1).status_code, 201)
        prod_path = f"{variants}/{production['variant_id']}/excel-template"
        revision = self.client.get(prod_path).json()["revision_id"]
        copied = self.client.get(prod_path + "/download", params={"revision_id": revision, "start_date": "2026-10-20",
            "end_date": "2026-10-20", "resolution_minutes": 30, "prefill": True})
        copy = VariantTemplateTests.open_download(self, copied)
        self.assertEqual([row[1] for row in list(copy["Generación real"].values)[1:6]], [0, 4, 3, 3, None])

    def test_volume_power_and_flows_keep_their_measurement_contract_and_provenance(self):
        from tests.mesa_hydraulic_fixture import seed_hydraulic_mesa_run
        production = self.activate(timezone="UTC", grid_anchor="2026-10-20T00:00:00Z")["production"]
        run = seed_hydraulic_mesa_run(self.store, self.fixture, self.temp.name, variant_id=production["variant_id"])
        self.consolidate(run)
        self.window = {"case_id": self.params["case_id"], "range_start": "2026-10-20T00:00:00Z", "range_end": "2026-10-20T03:00:00Z"}
        result = self.output(range_start=self.window["range_start"], range_end=self.window["range_end"])
        contracts = [
            ("reservoir", "hydro_storage_volume_hm3", "reservoir_volume", "hm3", "last", [9, 8], [0.8, 1.6, None]),
            ("plant_1", "hydro_generation_power_mw", "hydro_generation", "mw", "mean", [2, 0], [1, 6, None]),
            ("reach", "hydraulic_flow_m3s", "hydraulic_flow", "m3_per_s", "mean", [15, 20], [1, 4, None]),
            ("reservoir", "hydro_spill_flow_m3s", "hydro_spill_flow", "m3_per_s", "mean", [0, 0], None),
            ("plant_1", "hydro_turbine_flow_m3s", "hydro_turbine_flow", "m3_per_s", "mean", [0, 0], None),
            ("reservoir", "hydro_reservoir_elevation_masl", "reservoir_elevation", "m", "last", [700, 701], None),
        ]
        for entity, key, semantic, unit, aggregation, values, differences in contracts:
            with self.subTest(signal=key):
                target = next(s for s in result["series"] if s["entity_id"] == entity and s["signal_key"] == key)
                self.url = self.mesa + f"/production/comparison/{target['object_id']}/{key}"
                self.read()
                receipt = self.publish(values, semantic=semantic, unit=unit, aggregation=aggregation, convention="period_end", timezone="UTC",
                    periods=[{"timestamp_start": "2026-10-20T00:00:00Z", "timestamp_end": "2026-10-20T01:00:00Z", "duration_hours": 1},
                             {"timestamp_start": "2026-10-20T01:00:00Z", "timestamp_end": "2026-10-20T02:00:00Z", "duration_hours": 1}])
                saved = self.bind(receipt, timestamp_convention="period_end")
                self.assertEqual(saved.status_code, 201, saved.text)
                if key == "hydro_storage_volume_hm3":
                    self.assertEqual(self.read()["rows"][0]["manual"], 10)
                    self.assertEqual(self.adjust(None).status_code, 201)
                observed = self.read()
                self.assertEqual([r["original"] for r in observed["rows"]], [*values, None])
                if differences:
                    for row, expected in zip(observed["rows"], differences):
                        if expected is None:
                            self.assertIsNone(row["difference"])
                        else:
                            self.assertAlmostEqual(row["difference"], expected)
                self.assertEqual(observed["rows"][0]["optimal_origin"]["run_id"], run["id"])
                self.assertEqual(self.adjust(0).status_code, 201)
                self.assertEqual(self.read()["rows"][0]["effective"], 0)

        path = f"/api/scenarios/{self.fixture['scenario']['id']}/case/variants/{production['variant_id']}/excel-template"
        revision = self.client.get(path).json()["revision_id"]
        response = self.client.get(path + "/download", params={"revision_id": revision, "start_date": "2026-10-20",
            "end_date": "2026-10-20", "resolution_minutes": 30, "prefill": True})
        self.assertEqual(response.status_code, 200, response.text if response.status_code != 200 else "")
        book = load_workbook(BytesIO(response.content))
        self.addCleanup(book.close)
        self.assertEqual([r[1] for r in list(book["Cota de embalse"].values)[1:8]],
                         [710, 705, 0, 350.5, 701, None, None])
        self.assertEqual([r[1] for r in list(book["Generación real"].values)[1:6]], [0, 0, 0, 0, None])
        self.assertNotIn("Volumen calculado", book.sheetnames)
        self.assertNotIn("Curvas de embalse", book.sheetnames)


@unittest.skipUnless(os.environ.get("MESA_POSTGRES_TEST_URL"), "MESA_POSTGRES_TEST_URL is not configured")
class OperationalComparisonPostgresTests(OperationalComparisonTests):
    setUp = outputs.ProductionOutputPostgresTests.setUp


if __name__ == "__main__":
    unittest.main()
