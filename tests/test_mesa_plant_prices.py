import copy
import unittest

from tests import test_mesa_hydraulic_execution as execution_tests
from tests.mesa_hydraulic_fixture import seed_hydraulic_mesa, bind_hydraulic_plant_price
from tests.mesa_initial_state_fixture import seed_initial_reading
from tests.auth_test_helpers import post_json_with_csrf
from app.variant_revisions import ensure_revision, save_variant, VariantSaveRequest


class PlantPriceTests(unittest.TestCase):
    connect = execution_tests.MesaHydraulicExecutionTests.connect

    def setUp(self):
        execution_tests.MesaHydraulicExecutionTests.setUp(self)
        self.fixture = seed_hydraulic_mesa(self.store)
        f = self.fixture
        self.scenario, self.case, self.variant = f["scenario"]["id"], f["case"]["id"], f["variant"]["id"]
        self.path = f"/api/scenarios/{self.scenario}/mesa"
        self.params = {"case_id": self.case, "variant_id": self.variant}
        document = self.store.generate_hydraulic_v3_preview(self.scenario)
        self.base = self.store.create_scenario_version(scenario_id=self.scenario, system_case_json=document,
            validation_payload={"status": "ok"}, generation_metadata={"kind": "hydraulic_diagram_v3"})
        revision = ensure_revision(self.store, self.scenario, self.variant)
        save_variant(self.store, self.scenario, self.variant, VariantSaveRequest(case_id=self.case,
            expected_revision_id=revision["id"], base_scenario_version_id=self.base["id"], parameters={"objective": "market_value"}), "mesa-fixture")
        seed_initial_reading(self.store, f, hydraulic=True)

    def preview(self):
        return post_json_with_csrf(self.client, self.path + "/hydraulic-execution/preview", {
            **self.params, "range_start": "2026-10-20T00:00:00Z", "range_end": "2026-10-20T02:00:00Z", "resolution_hours": 1})

    def test_distinct_prices_are_saved_editable_and_used_by_plant_and_units(self):
        first = bind_hydraulic_plant_price(self.store, self.fixture, self.fixture["variant"], values=(-5, 90))
        bind_hydraulic_plant_price(self.store, self.fixture, self.fixture["variant"], "plant_2", (80, 20))
        response = self.preview()
        self.assertEqual(response.status_code, 200, response.text)
        self.assertEqual(response.json()["preview_periods"][0]["plant_price_usd_per_mwh"], {"plant_1": -5, "plant_2": 80})
        from app.input_variants import materialize_variant_time_series
        rows = lambda value: [{"timestamp": "2026-10-20T00:00:00Z", "duration_hours": 1, "price_usd_per_mwh": value}]
        merged = materialize_variant_time_series({("price_usd_per_mwh", "hydraulic_plant", "plant_1"): rows(-5),
            ("price_usd_per_mwh", "hydraulic_plant", "plant_2"): rows(80)})
        self.assertEqual(merged[0]["plant_price_usd_per_mwh"], {"plant_1": -5, "plant_2": 80})
        launched = post_json_with_csrf(self.client, self.path + "/hydraulic-execution/runs", {
            **self.params, "range_start": "2026-10-20T00:00:00Z", "range_end": "2026-10-20T02:00:00Z", "resolution_hours": 1,
            "expected_preparation_hash": response.json()["preparation_hash"], "idempotency_key": "plant-prices"})
        self.assertEqual(launched.status_code, 201, launched.text)
        mesa = self.client.get(self.path, params=self.params).json()
        for entity, expected in (("plant_1", [-5, 90]), ("unit_1", [-5, 90]), ("plant_2", [80, 20]), ("unit_2", [80, 20])):
            c = next(c for c in mesa["components"] if c["entity_id"] == entity)
            series = next(s for s in c["additional_series"] if s["signal_key"] == "price_usd_per_mwh")
            self.assertEqual([p["value"] for p in series["points"]], expected)
            self.assertEqual(series["editable"], entity.startswith("plant"))
        target = self.path + f"/inputs/{first['object_id']}/price_usd_per_mwh"
        edit = self.client.get(target, params=self.params)
        self.assertEqual(edit.status_code, 200, edit.text)
        edit = edit.json()
        points = copy.deepcopy(edit["series"]["points"])
        points[0]["value"] = 11.0
        result = post_json_with_csrf(self.client, target + "/revisions", {**self.params,
            "expected": edit["expected"], "unit": edit["series"]["unit"], "points": points, "confirm": True, "reason": "CMg de ejemplo"})
        self.assertEqual(result.status_code, 201, result.text)
        updated = self.preview()
        self.assertEqual(updated.status_code, 200, updated.text)
        self.assertEqual(updated.json()["preview_periods"][0]["plant_price_usd_per_mwh"], {"plant_1": 11, "plant_2": 80})
        snapshot = self.store.get_scenario_version(launched.json()["scenario_version_id"])["system_case_json"]
        self.assertEqual(snapshot["time_series"][0]["plant_price_usd_per_mwh"], {"plant_1": -5, "plant_2": 80})
        from app.optimization_mesa import _market_price_comparison
        historical = _market_price_comparison({**launched.json(), "timezone": "UTC"}, snapshot, "unit_2", "hydraulic_unit", None, None)
        self.assertEqual([p["value"] for p in historical["after"]["points"]], [80, 20])

    def test_partial_configuration_names_the_missing_plant(self):
        bind_hydraulic_plant_price(self.store, self.fixture, self.fixture["variant"])
        response = self.preview()
        self.assertEqual(response.status_code, 400, response.text)
        self.assertIn("plant_2", response.text)

    def test_table_override_on_plant_price_is_shared_with_its_unit_only(self):
        bind_hydraulic_plant_price(self.store, self.fixture, self.fixture["variant"], values=(-5, 90))
        bind_hydraulic_plant_price(self.store, self.fixture, self.fixture["variant"], "plant_2", (80, 20))
        def prices():
            mesa = self.client.get(self.path, params=self.params).json()
            return {c["entity_id"]: s for c in mesa["components"] for s in c["additional_series"]
                    if s["signal_key"] == "price_usd_per_mwh"}
        column = prices()["plant_1"]
        row = column["real_layer_rows"][0]
        edited = post_json_with_csrf(self.client, self.path + "/table-adjustments", {**self.params,
            "input_key": column["adjustment_key"], "expected": column["adjustment_version"],
            "changes": [{"start": row["start"], "end": row["end"], "value": -12}]})
        self.assertEqual(edited.status_code, 200, edited.text)
        updated = prices()
        self.assertEqual(updated["unit_1"]["real_layer_rows"][0]["original"], -5)
        self.assertEqual(updated["unit_1"]["points"][0]["value"], -12)
        self.assertEqual(updated["unit_2"]["points"][0]["value"], 80)
        self.assertEqual(self.preview().json()["preview_periods"][0]["plant_price_usd_per_mwh"], {"plant_1": -12, "plant_2": 80})


if __name__ == "__main__":
    unittest.main()
