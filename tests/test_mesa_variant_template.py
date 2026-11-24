from io import BytesIO
import unittest

from fastapi.testclient import TestClient
from openpyxl import load_workbook

from app.auth import hash_password
from app.main import create_app
from app.persistence import AnalystStore
from app.time_series_catalog import CatalogImportRequest, CatalogSignalMappingRequest, prepare_time_series_catalog_import
from app.variant_revisions import VariantSaveRequest, ensure_revision, save_variant
from tests.auth_test_helpers import login_json_with_csrf
from tests.mesa_fixture import seed_mesa_case
from tests.mesa_hydraulic_fixture import seed_hydraulic_mesa


class VariantTemplateTests(unittest.TestCase):
    def setUp(self):
        self.store = AnalystStore("sqlite:///:memory:")
        self.addCleanup(self.store.close)
        self.store.create_user(email="analyst@test.local", display_name="Analista", role="analyst",
                               password_hash=hash_password("mesa test pass"))
        self.client = TestClient(create_app(store=self.store, auth_enabled=True))
        self.addCleanup(self.client.close)
        login_json_with_csrf(self.client, "analyst@test.local", "mesa test pass")

    def template_path(self, fixture):
        return f"/api/scenarios/{fixture['scenario']['id']}/case/variants/{fixture['variant']['id']}/excel-template"

    def download(self, fixture, day="2026-10-20", minutes=60, **changes):
        path = self.template_path(fixture)
        context = self.client.get(path)
        self.assertEqual(context.status_code, 200, context.text)
        return self.client.get(path + "/download", params={
            "revision_id": context.json()["revision_id"], "start_date": day,
            "end_date": day, "resolution_minutes": minutes, **changes})

    def open_download(self, response):
        self.assertEqual(response.status_code, 200, response.text if response.status_code != 200 else "")
        book = load_workbook(BytesIO(response.content))
        self.addCleanup(book.close)
        return book

    def test_saved_market_variant_identifies_both_plants_and_reservoir_states(self):
        f = seed_hydraulic_mesa(self.store, name="=1+1")
        scenario, variant = f["scenario"]["id"], f["variant"]["id"]
        base = self.store.create_scenario_version(scenario_id=scenario,
            system_case_json=self.store.generate_hydraulic_v3_preview(scenario),
            validation_payload={"status": "ok"}, generation_metadata={"kind": "hydraulic_diagram_v3"})
        revision = save_variant(self.store, scenario, variant, VariantSaveRequest(case_id=f["case"]["id"],
            expected_revision_id=ensure_revision(self.store, scenario, variant)["id"],
            base_scenario_version_id=base["id"], parameters={"objective": "market_value"}), "analyst")
        book = self.open_download(self.download(f))
        self.assertEqual(set(book.sheetnames), {"Referencia", "Precio", "Aporte natural", "Cota de embalse", "Volumen de embalse"})
        self.assertEqual(list(book["Precio"].values)[0][1:],
                         ("Central Norte [plant_1] (USD/MWh)", "Central Norte [plant_2] (USD/MWh)"))
        rows = list(book["Referencia"].values)
        context = {r[0]: r[1] for r in rows if r[2] is None}
        self.assertEqual((context["scenario_id"], context["variant_id"], context["revision_id"]),
                         (scenario, variant, revision["id"]))
        self.assertEqual(book["Referencia"]["B2"].data_type, "s")
        self.assertEqual(context["scenario_name"], "=1+1")
        destinations = [r[:6] for r in rows]
        self.assertIn(("Precio", "C", "hydraulic_plant", "plant_2", "price_usd_per_mwh", "USD/MWh"), destinations)
        self.assertIn(("Volumen de embalse", "B", "hydraulic_node", "reservoir", "reservoir_volume_hm3", "hm³"), destinations)
        self.assertIn(("Cota de embalse", "B", "hydraulic_node", "reservoir", "hydro_reservoir_elevation_masl", "m"), destinations)

    def test_initial_hydraulic_variant_can_export_its_saved_network_without_promotion(self):
        f = seed_hydraulic_mesa(self.store)
        # The desk can already have initialized this variant before any base was selected.
        scenario, variant = f["scenario"]["id"], f["variant"]["id"]
        desk = self.client.get(f"/api/scenarios/{scenario}/mesa/variants/{variant}",
                               params={"case_id": f["case"]["id"]})
        self.assertEqual(desk.status_code, 200)
        book = self.open_download(self.download(f))
        self.assertEqual(book["Aporte natural"]["B1"].value, "Embalse Alto [reservoir] (m3/s)")
        self.assertNotIn("Precio", book.sheetnames)
        rows = dict((r[0], r[1]) for r in book["Referencia"].values)
        saved = self.client.get(f"/api/scenarios/{scenario}/mesa/variants/{variant}",
                                params={"case_id": f["case"]["id"]}).json()["revision"]
        self.assertEqual(rows["revision_id"], saved["id"])
        self.assertEqual(saved["configuration"]["base_model"]["schema_version"], "bess_system_dispatch.v3")

    def test_santiago_clock_changes_use_the_whole_local_day_on_every_sheet(self):
        f = seed_mesa_case(self.store, electrical=True)
        for day, count, first, last in [
            ("2026-09-06", 23, "01:00:00-03:00", "23:00:00-03:00"),
            ("2026-04-04", 25, "00:00:00-03:00", "23:00:00-04:00"),
        ]:
            with self.subTest(day=day):
                book = self.open_download(self.download(f, day))
                for sheet in book.worksheets:
                    if sheet.sheet_state == "hidden":
                        continue
                    instants = [r[0] for r in list(sheet.values)[1:]]
                    self.assertEqual(len(instants), count)
                    self.assertEqual(instants[0], f"{day}T{first}")
                    self.assertEqual(instants[-1], f"{day}T{last}")
                    if count == 25:
                        self.assertEqual(instants[-2], "2026-04-04T23:00:00-03:00")
        incomplete = self.download(f, "2026-09-06", minutes=120)
        self.assertEqual(incomplete.status_code, 400)
        self.assertIn("pasos completos", incomplete.json()["detail"])

    def test_inherited_hydraulic_inputs_are_present_without_a_required_series_list(self):
        f = seed_hydraulic_mesa(self.store)
        scenario, variant = f["scenario"]["id"], f["variant"]["id"]
        document = self.store.generate_hydraulic_v3_preview(scenario)
        del document["hydraulic_network"]["required_time_series"]
        for period in document["time_series"]:
            period["minimum_flow_m3s"] = {"reach": 5}
        base = self.store.create_scenario_version(scenario_id=scenario, system_case_json=document,
            validation_payload={"status": "ok"}, generation_metadata={"kind": "hydraulic_diagram_v3"})
        save_variant(self.store, scenario, variant, VariantSaveRequest(case_id=f["case"]["id"],
            expected_revision_id=ensure_revision(self.store, scenario, variant)["id"],
            base_scenario_version_id=base["id"]), "analyst")
        book = self.open_download(self.download(f))
        self.assertEqual(book["Aporte natural"]["B1"].value, "Embalse Alto [reservoir] (m3/s)")
        self.assertEqual(book["Caudal mínimo"]["B1"].value, "Canal [reach] (m3/s)")
        self.assertIsNone(book["Caudal mínimo"]["B2"].value)

    def test_electrical_template_includes_the_battery_state_used_to_start_a_run(self):
        f = seed_mesa_case(self.store)
        book = self.open_download(self.download(f))
        self.assertEqual(book["Energía almacenada"]["B1"].value, "battery_1 [battery_1] (MWh)")
        self.assertIsNone(book["Energía almacenada"]["B2"].value)
        self.assertIn(("Energía almacenada", "B", "component:battery", "battery_1", "battery_energy_mwh", "MWh"),
                      [r[:6] for r in book["Referencia"].values])

    def test_reversed_dates_explain_how_to_correct_the_range(self):
        f = seed_hydraulic_mesa(self.store)
        response = self.download(f, "2026-10-21", end_date="2026-10-20")
        self.assertEqual(response.status_code, 400)
        self.assertIn("fecha de término", response.json()["detail"])

    def test_whole_steps_can_span_multiple_local_dates(self):
        f = seed_mesa_case(self.store)
        book = self.open_download(self.download(f, "2026-10-20", minutes=2880, end_date="2026-10-23"))
        self.assertEqual([r[0] for r in list(book["Demanda"].values)[1:]],
                         ["2026-10-20T00:00:00-03:00", "2026-10-22T00:00:00-03:00"])

    def test_download_checks_session_and_scenario_even_with_valid_variant_and_revision_ids(self):
        f = seed_hydraulic_mesa(self.store)
        other = seed_mesa_case(self.store, name="Otro escenario")
        path = self.template_path(f)
        params = {"revision_id": self.client.get(path).json()["revision_id"], "start_date": "2026-10-20",
                  "end_date": "2026-10-20", "resolution_minutes": 15}
        foreign = self.template_path({**f, "scenario": other["scenario"]})
        self.assertEqual(self.client.get(foreign + "/download", params=params).status_code, 404)
        self.store.create_user(email="external@test.local", display_name="Externo", role="external",
                               password_hash=hash_password("external test pass"))
        with TestClient(self.client.app) as client:
            self.assertEqual(client.get(path + "/download", params=params).status_code, 401)
            login_json_with_csrf(client, "external@test.local", "external test pass")
            self.assertEqual(client.get(path + "/download", params=params).status_code, 404)

    def test_workbook_keeps_the_identity_of_the_bound_object(self):
        f = seed_mesa_case(self.store)
        book = self.open_download(self.download(f))
        rows = list(book["Referencia"].values)
        header = next(r for r in rows if r[0] == "hoja")
        column = dict(zip(header, next(r for r in rows if r[0] == "Demanda")))
        self.assertEqual(column["linkable_object_id"], f["object"]["id"])

    def test_legacy_grid_keeps_its_saved_purchase_and_sale_contracts(self):
        f = seed_mesa_case(self.store, variant_name="Otra variante")
        f["variant"] = f["default_variant"]
        signals = ["import_price_usd_per_mwh", "export_price_usd_per_mwh"]
        source = self.store.import_time_series_catalog_set(scenario_id=f["scenario"]["id"],
            source={"id": "prices", "original_filename": "prices.csv", "media_type": "text/csv", "checksum": "prices"},
            prepared_import=prepare_time_series_catalog_import(
                rows=[{"start": "2026-10-20T00:00:00", "hours": "1", signals[0]: "12", signals[1]: "8"}],
                request=CatalogImportRequest(set_name="Precios", version_label="v1", data_kind="real", timezone="UTC",
                    timestamp_column="start", duration_hours_column="hours",
                    signal_mappings=[CatalogSignalMappingRequest(source_column=key, signal_key=key) for key in signals])))
        for signal in signals:
            self.store.upsert_case_time_series_binding(case_input_variant_id=f["variant"]["id"],
                                                       signal_key=signal, time_series_set_id=source["id"])
        book = self.open_download(self.download(f))
        self.assertIn("Precio de compra", book.sheetnames)
        self.assertIn("Precio de venta", book.sheetnames)
        self.assertNotIn("Precio", book.sheetnames)
