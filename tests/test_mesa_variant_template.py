from io import BytesIO
from tempfile import TemporaryDirectory
import unittest

from fastapi.testclient import TestClient
from openpyxl import load_workbook

from app.auth import hash_password
from app.main import create_app
from app.persistence import AnalystStore
from app.time_series_catalog import CatalogImportRequest, CatalogSignalMappingRequest, prepare_time_series_catalog_import
from app.variant_revisions import VariantSaveRequest, ensure_revision, save_variant
from tests.auth_test_helpers import login_json_with_csrf, post_json_with_csrf
from tests.mesa_fixture import seed_mesa_case
from tests.mesa_execution_fixture import seed_executable_mesa
from tests.mesa_hydraulic_fixture import bind_hydraulic_mesa_inflow, seed_hydraulic_mesa, seed_hydraulic_mesa_run
from tests.mesa_hydraulic_execution_fixture import add_unbound_electrical_draft, seed_executable_hydraulic_mesa
from tests.test_ts3_case_variant_api import StubValidationService


class VariantTemplateTests(unittest.TestCase):
    def setUp(self):
        self.store = AnalystStore("sqlite:///:memory:")
        self.addCleanup(self.store.close)
        self.store.create_user(email="analyst@test.local", display_name="Analista", role="analyst",
                               password_hash=hash_password("mesa test pass"))
        self.client = TestClient(create_app(store=self.store, auth_enabled=True,
                                            validation_service=StubValidationService()))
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

    def upload(self, fixture, book, name="Análisis Excel", key="import-1", **form):
        if not isinstance(book, bytes):
            content = BytesIO()
            book.save(content)
            book = content.getvalue()
        path = f"/api/scenarios/{fixture['scenario']['id']}/case/variants/import-excel"
        csrf = self.client.get("/api/auth/csrf").json()["csrf_token"]
        return self.client.post(path, data={"display_name": name, **form},
                                files={"file": ("variante.xlsx", book)},
                                headers={"X-CSRF-Token": csrf, "Idempotency-Key": key})

    def test_prefilled_copy_keeps_the_effective_price_and_blanks_after_a_later_source_edit(self):
        f = seed_executable_mesa(self.store)
        scenario, variant = f["scenario"]["id"], f["variant"]["id"]
        params = {"case_id": f["case"]["id"], "variant_id": variant}
        object_id = self.store.ensure_global_signal_slot(project_id=f["project"]["id"], display_name="Sistema")["id"]
        path = f"/api/scenarios/{scenario}/mesa/inputs/{object_id}/import_price_usd_per_mwh/real-layers"

        def set_first_price(value):
            layers = self.client.get(path, params=params).json()
            saved = post_json_with_csrf(self.client, path, {
                **params, "expected": layers["expected"], "unit": "USD/MWh", "confirm": True,
                "reason": "Corrección del precio de compra", "changes": [{"start": "2026-10-20T00:00:00-03:00",
                    "end": "2026-10-20T01:00:00-03:00", "value": value}]})
            self.assertEqual(saved.status_code, 201, saved.text)

        set_first_price(-7)
        book = self.open_download(self.download(f, prefill=True))
        self.assertEqual([r[1] for r in list(book["Precio de compra"].values)[1:4]], [-7, 100, None])
        self.assertEqual([r[1] for r in list(book["Precio de venta"].values)[1:4]], [50, 100, None])
        self.assertEqual(book["Demanda"]["B2"].value, 10)
        self.assertEqual(book["Potencia disponible"]["B2"].value, 3)
        set_first_price(0)
        fresh = self.open_download(self.download(f, prefill=True))
        self.assertEqual(fresh["Precio de compra"]["B2"].value, 0)
        self.assertNotEqual(fresh["Referencia"]["B5"].value, book["Referencia"]["B5"].value)
        book["Precio de compra"]["B3"].value = None
        for cell in book["Demanda"]["B"][1:]:
            cell.value = None
        imported = self.upload(f, book)
        self.assertEqual(imported.status_code, 201, imported.text)
        copy = self.open_download(self.download({**f, "variant": {"id": imported.json()["variant_id"]}}, prefill=True))
        self.assertEqual([r[1] for r in list(copy["Precio de compra"].values)[1:4]], [-7, None, None])
        self.assertTrue(all(row[1] is None for row in list(copy["Demanda"].values)[1:]))

    def test_two_hour_template_averages_the_effective_electrical_inputs(self):
        f = seed_executable_mesa(self.store)
        book = self.open_download(self.download(f, minutes=120, prefill=True))
        for sheet, expected in (("Demanda", 11), ("Potencia disponible", 4),
                                ("Precio de compra", 75), ("Precio de venta", 75)):
            with self.subTest(sheet=sheet):
                self.assertEqual([r[1] for r in list(book[sheet].values)[1:3]], [expected, None])

    def test_demand_in_a_workbook_with_a_battery_reading_spans_both_occurrences_of_the_repeated_hour(self):
        f = seed_executable_mesa(self.store, initial_states=False)
        day = "2026-04-04"
        source = self.open_download(self.download(f, day, minutes=30))
        source["Energía almacenada"]["B2"] = 3
        demand = source["Demanda"]
        self.assertEqual([demand[f"A{i}"].value for i in range(48, 52)], [
            f"{day}T23:00:00-03:00", f"{day}T23:30:00-03:00",
            f"{day}T23:00:00-04:00", f"{day}T23:30:00-04:00"])
        for i, value in enumerate([60, 0, 20, 40], start=48):
            demand[f"B{i}"] = value
        response = self.upload(f, source)
        self.assertEqual(response.status_code, 201, response.text)
        variant = {**f, "variant": {"id": response.json()["variant_id"]}}
        book = self.open_download(self.download(variant, day, minutes=100, prefill=True))
        # The final 100 minutes comprise 10 minutes at 60 MW and three complete half-hours.
        self.assertEqual(list(book["Demanda"].values)[-1], (f"{day}T23:20:00-03:00", 24))
        self.assertIsNone(book["Demanda"]["B15"].value)
        self.assertEqual(book["Energía almacenada"]["B2"].value, 3)

    def test_download_of_one_day_only_needs_the_matching_intervals_of_a_long_source(self):
        f = seed_mesa_case(self.store)
        context = self.client.get(self.template_path(f)).json()
        self.store.publish_canonical_set_revision(project_id=f["project"]["id"], set_id=f["receipt"]["set_id"],
            name="Demanda horaria", data_class_key="real", timezone="America/Santiago",
            signals=[{"series_key": "demand", "display_name": "Demanda medida", "semantic_type_key": "load_demand",
                      "unit_key": "mw", "signal_role": "input", "aggregation": "mean"}], periods=[
                {"timestamp_start": "2010-10-20T00:00:00-03:00", "timestamp_end": "2010-10-20T01:00:00-03:00", "duration_hours": 1},
                {"timestamp_start": "2026-10-20T01:00:00-03:00", "timestamp_end": "2026-10-20T02:00:00-03:00", "duration_hours": 1}],
            values={"demand": [18, 27]}, actor="medición")
        book = self.open_download(self.download(f, prefill=True, revision_id=context["revision_id"]))
        self.assertEqual([r[1] for r in list(book["Demanda"].values)[1:4]], [None, 27, None])

    def test_prefilled_hydraulic_workbook_keeps_inherited_flows_and_each_plants_price(self):
        f = seed_hydraulic_mesa(self.store)
        scenario, variant = f["scenario"]["id"], f["variant"]["id"]
        document = self.store.generate_hydraulic_v3_preview(scenario)
        for period, prices, minimum in zip(document["time_series"], [(-4, 16), (0, 7)], [5, 8], strict=True):
            period["plant_price_usd_per_mwh"] = dict(zip(("plant_1", "plant_2"), prices))
            period["minimum_flow_m3s"] = {"reach": minimum}
        document["time_series"].reverse()
        base = self.store.create_scenario_version(scenario_id=scenario, system_case_json=document,
            validation_payload={"status": "ok"}, generation_metadata={"kind": "hydraulic_diagram_v3"})
        save_variant(self.store, scenario, variant, VariantSaveRequest(case_id=f["case"]["id"],
            expected_revision_id=ensure_revision(self.store, scenario, variant)["id"],
            base_scenario_version_id=base["id"], parameters={"objective": "market_value"}), "analyst")
        book = self.open_download(self.download(f, prefill=True))
        self.assertEqual([r[1:] for r in list(book["Precio"].values)[1:4]], [(-4, 16), (0, 7), (None, None)])
        self.assertEqual([r[1] for r in list(book["Aporte natural"].values)[1:4]], [2, 4, None])
        self.assertEqual([r[1] for r in list(book["Caudal mínimo"].values)[1:4]], [5, 8, None])
        crossed = self.open_download(self.download(f, minutes=40, prefill=True))
        self.assertEqual(list(crossed["Precio"].values)[2][1:], (-2, 11.5))
        self.assertEqual(crossed["Aporte natural"]["B3"].value, 3)
        self.assertEqual(crossed["Caudal mínimo"]["B3"].value, 8)

    def test_prefilled_plant_price_uses_the_common_market_source_selected_in_the_variant(self):
        f = seed_executable_hydraulic_mesa(self.store)
        scenario, variant = f["scenario"]["id"], f["variant"]["id"]
        save_variant(self.store, scenario, variant, VariantSaveRequest(case_id=f["case"]["id"],
            expected_revision_id=ensure_revision(self.store, scenario, variant)["id"],
            base_scenario_version_id=f["version"]["id"],
            parameters={"objective": "market_value", "price_time_series_set_id": f["prices"]["id"]}), "analyst")
        book = self.open_download(self.download(f, prefill=True))
        self.assertEqual([r[1] for r in list(book["Precio"].values)[1:4]], [10, 90, None])

    def test_overlapping_inherited_flows_cannot_supply_the_missing_quarter_of_an_hour(self):
        f = seed_hydraulic_mesa(self.store)
        scenario, variant = f["scenario"]["id"], f["variant"]["id"]
        document = self.store.generate_hydraulic_v3_preview(scenario)
        for period, at in zip(document["time_series"], ["08:00", "08:15"], strict=True):
            period.update(timestamp=f"2026-10-20T{at}:00+00:00", duration_hours=0.5)
        base = self.store.create_scenario_version(scenario_id=scenario, system_case_json=document,
            validation_payload={"status": "ok"}, generation_metadata={"kind": "hydraulic_diagram_v3"})
        save_variant(self.store, scenario, variant, VariantSaveRequest(case_id=f["case"]["id"],
            expected_revision_id=ensure_revision(self.store, scenario, variant)["id"],
            base_scenario_version_id=base["id"]), "analyst")
        response = self.download(f, prefill=True)
        self.assertEqual(response.status_code, 400)
        self.assertIn("Aporte natural", response.json()["detail"])
        self.assertIn("superpuestos", response.json()["detail"])

    def test_prefilled_states_use_the_selected_measurement_instant_and_manual_override(self):
        f = seed_executable_mesa(self.store, initial_states=False)
        initial = self.open_download(self.download(f))
        initial["Energía almacenada"]["B2"] = 9
        imported = self.upload(f, initial).json()
        source = self.store.publish_canonical_set_revision(project_id=f["project"]["id"], name="Lecturas",
            data_class_key="real", timezone="America/Santiago", timestamp_convention="period_end",
            signals=[{"series_key": "energy", "display_name": "Energía medida", "semantic_type_key": "stored_energy",
                      "unit_key": "mwh", "signal_role": "input", "aggregation": "last"}],
            periods=self.store.read_canonical_revision(f["receipt"]["revision_id"])["periods"],
            values={"energy": [3, 6]}, actor="medición")
        path = f"/api/scenarios/{f['scenario']['id']}/mesa/initial-states"
        params = {"case_id": f["case"]["id"], "variant_id": imported["variant_id"], "at": "2026-10-20T01:00:00-03:00"}
        states = self.client.get(path, params=params).json()
        target = path + f"/{states['items'][0]['object_id']}/battery_energy_mwh"
        selected = post_json_with_csrf(self.client, target + "/source", {**params, "expected": states["expected"],
            "signal_id": source["signal_ids"]["energy"], "timestamp_convention": "period_end", "confirm": True})
        self.assertEqual(selected.status_code, 201, selected.text)
        saved = post_json_with_csrf(self.client, target + "/manual", {**params, "expected": selected.json()["expected"],
            "value": 0, "unit": "MWh", "reason": "Lectura confirmada", "confirm": True})
        self.assertEqual(saved.status_code, 201, saved.text)
        book = self.open_download(self.download({**f, "variant": {"id": imported["variant_id"]}}, prefill=True))
        self.assertEqual([r[1] for r in list(book["Energía almacenada"].values)[1:5]], [None, 0, 6, None])

    def test_imported_elevation_drives_volume_and_cannot_be_overridden_by_a_second_input(self):
        f = seed_hydraulic_mesa(self.store)
        book = self.open_download(self.download(f))
        levels = book["Cota de embalse"]
        levels["B2"], levels["B3"], levels["B5"] = 712, 700, 706
        # Older downloads carried display sheets. Their contents are ignored on import.
        book.create_sheet("Volumen calculado")["B3"] = 19
        book.create_sheet("Curvas de embalse")["B2"] = 19
        created = self.upload(f, book)
        self.assertEqual(created.status_code, 201, created.text)
        variant_id = created.json()["variant_id"]
        path = f"/api/scenarios/{f['scenario']['id']}/mesa/initial-states"
        params = {"case_id": f["case"]["id"], "variant_id": variant_id, "at": "2026-10-20T01:00:00Z"}
        states = self.client.get(path, params=params).json()
        target = states["items"][0]
        self.assertEqual((target["effective"], target["source"]["value"]), (0, 700))
        saved = post_json_with_csrf(self.client, f"{path}/{target['object_id']}/reservoir_volume_hm3/manual",
            {**params, "expected": states["expected"], "value": 0, "unit": "hm³",
             "reason": "Lectura corregida del embalse", "confirm": True})
        self.assertEqual(saved.status_code, 400, saved.text)
        self.assertIn("Cota de embalse", saved.text)
        copy = self.open_download(self.download({**f, "variant": {"id": variant_id}}, minutes=15, prefill=True))
        self.assertEqual([r[1] for r in list(copy["Cota de embalse"].values)[1:15]],
                         [712, 709, 706, 703, 700, None, None, None, None, None, None, None, 706, None])

    def test_reservoir_measurements_interpolate_only_across_contiguous_source_periods(self):
        f = seed_hydraulic_mesa(self.store)
        context = self.client.get(self.template_path(f))
        self.assertEqual(context.status_code, 200, context.text)
        path = f"/api/scenarios/{f['scenario']['id']}/mesa/initial-states"
        params = {"case_id": f["case"]["id"], "variant_id": f["variant"]["id"], "at": "2026-10-20T01:00:00Z"}
        for convention, expected in (
            ("period_start", [12, 15, 18, None, None, None, 6, 3, 0, None, None, None]),
            ("period_end", [None, None, 12, 18, None, None, None, None, 6, 3, 0, None]),
        ):
            with self.subTest(convention=convention):
                source = self.store.publish_canonical_set_revision(project_id=f["project"]["id"],
                    name=f"Volúmenes {convention}", data_class_key="real", timezone="UTC", timestamp_convention=convention,
                    signals=[{"series_key": "volume", "display_name": "Volumen observado", "semantic_type_key": "reservoir_volume",
                              "unit_key": "hm3", "signal_role": "input", "aggregation": "last"}],
                    periods=[{"timestamp_start": f"2026-10-20T{start}:00Z", "timestamp_end": f"2026-10-20T{end}:00Z",
                              "duration_hours": hours} for start, end, hours in
                             [("00:00", "01:00", 1), ("01:00", "01:30", 0.5), ("03:00", "04:00", 1), ("04:00", "05:00", 1)]],
                    values={"volume": [12, 18, 6, 0]}, actor="medición")
                response = self.client.get(path, params=params)
                self.assertEqual(response.status_code, 200, response.text)
                states = response.json()
                target = f"{path}/{states['items'][0]['object_id']}/reservoir_volume_hm3/source"
                saved = post_json_with_csrf(self.client, target, {**params, "expected": states["expected"],
                    "signal_id": source["signal_ids"]["volume"], "timestamp_convention": convention, "confirm": True})
                self.assertEqual(saved.status_code, 201, saved.text)
                book = self.open_download(self.download(f, minutes=30, prefill=True))
                self.assertEqual([r[1] for r in list(book["Cota de embalse"].values)[1:13]],
                                 [None if v is None else 700 + v for v in expected])

    def test_existing_simple_hydro_variant_uses_the_objects_of_a_subsequently_saved_network(self):
        project = self.store.create_project(name="Red hidro")
        scenario = self.store.create_scenario(project_id=project["id"], name="Transición a red")
        sid = scenario["id"]
        case = self.store.get_or_create_case_for_scenario(sid)
        f = {"scenario": scenario, "variant": self.store.get_or_create_default_input_variant(case["id"])}
        add_unbound_electrical_draft(self.store, f)
        old = self.open_download(self.download(f))
        self.assertIn("[hydro_1]", old["Cota de embalse"]["B1"].value)
        old_id = old["Referencia"]["B5"].value
        empty = self.store.get_or_create_hydraulic_diagram(sid)
        nodes = [
            {"component_type": "reservoir", "technical_key": key, "display_name": key, "x": x, "y": 0,
             "reservoir": {"storage_min_hm3": 1, "storage_max_hm3": 4, "initial_storage_hm3": 3,
                           "terminal_condition": "none"},
             "storage_elevation_curve": {"version_label": "v1", "points": [
                 {"x_value": 1, "y_value": level}, {"x_value": 4, "y_value": level + 1}]}}
            for x, (key, level) in enumerate([("reservoir_1", 100), ("reservoir_2", 200)])]
        diagram = self.store.save_hydraulic_diagram(scenario_id=sid, revision=empty["revision"], nodes=nodes)
        generated = f"/api/scenarios/{sid}/draft/generated-system-case"
        for response in (self.client.get(generated), post_json_with_csrf(self.client, generated + "/validate", {}),
                         post_json_with_csrf(self.client, generated + "/promote", {})):
            self.assertEqual(response.status_code, 409, response.text)
            self.assertIn("diagrama hidráulico", response.json()["detail"])
        old["Cota de embalse"]["B2"] = 100.684
        rejected = self.upload(f, old)
        self.assertEqual(rejected.status_code, 400)
        self.assertIn("modelo hidro simple anterior", rejected.json()["detail"])
        preparation = self.store.read_input_variant_preparation(scenario_id=sid, variant_id=f["variant"]["id"])
        self.assertEqual({r["entity_id"] for r in preparation["required_signals"]}, {"reservoir_1", "reservoir_2"})
        book = self.open_download(self.download(f))
        new_id = book["Referencia"]["B5"].value
        self.assertNotEqual(old_id, new_id)
        self.assertEqual(self.client.get(self.template_path(f)).json()["revision_id"], new_id)
        rows = [r for r in book["Referencia"].values if r[0] == "Cota de embalse"]
        self.assertEqual([(r[2], r[3]) for r in rows],
                         [("hydraulic_node", "reservoir_1"), ("hydraulic_node", "reservoir_2")])
        self.assertNotIn("Aporte hidro", book.sheetnames)
        levels = book["Cota de embalse"]
        levels["B2"], levels["C2"] = 100.684, 100.684
        misplaced = self.upload(f, book)
        self.assertEqual(misplaced.status_code, 400)
        self.assertIn("Cota de embalse!C2 (reservoir_2)", misplaced.json()["detail"])
        levels["C2"] = 200.5
        # An unpromoted default uses the latest saved curve on the next download.
        # Workbooks already issued for this network retain their own dated revision.
        for point in nodes[0]["storage_elevation_curve"]["points"]:
            point["y_value"] += 10
        self.store.save_hydraulic_diagram(scenario_id=sid, revision=diagram["revision"], nodes=nodes)
        fresh = self.open_download(self.download(f))
        self.assertNotEqual(fresh["Referencia"]["B5"].value, new_id)
        fresh["Cota de embalse"]["B2"] = 100.684
        self.assertIn("110 a 111", self.upload(f, fresh).json()["detail"])
        uploaded = self.upload(f, book)
        self.assertEqual(uploaded.status_code, 201, uploaded.text)
        copy = self.open_download(self.download({**f, "variant": {"id": uploaded.json()["variant_id"]}}, prefill=True))
        self.assertEqual(list(copy["Cota de embalse"].values)[1][1:], (100.684, 200.5))

    def test_simple_hydro_uses_its_own_curve_without_a_catalog_object(self):
        project = self.store.create_project(name="Hidro")
        scenario = self.store.create_scenario(project_id=project["id"], name="Solo cota")
        case = self.store.get_or_create_case_for_scenario(scenario["id"])
        f = {"scenario": scenario, "variant": self.store.get_or_create_default_input_variant(case["id"])}
        draft = add_unbound_electrical_draft(self.store, f)
        # A second hydro uses different slopes and has a plateau at the upper end.
        second = {**draft["assets"][0], "id": "hydro_2", "reservoir_curve": [
            {"storage_hm3": v, "elevation_masl": h} for v, h in [(1, 690), (2, 700), (4, 705), (5, 705)]]}
        draft["assets"].append(second)
        self.store.create_or_replace_scenario_draft(scenario_id=scenario["id"], document=draft)
        book = self.open_download(self.download(f))
        book["Precio"]["B2"] = 1
        book["Aporte hidro"]["B2"], book["Aporte hidro"]["C2"] = 0, 0
        levels = book["Cota de embalse"]
        levels["B2"], levels["C2"] = 705, 705
        for invalid, diagnostic in [(705, "varios volúmenes"), (706, "fuera de la curva")]:
            levels["C2"] = invalid
            response = self.upload(f, book)
            self.assertEqual(response.status_code, 400, response.text)
            self.assertIn("Cota de embalse!C2 (hydro_2)", response.json()["detail"])
            self.assertIn(diagnostic, response.json()["detail"])
        levels["C2"] = 703
        uploaded = self.upload(f, book)
        self.assertEqual(uploaded.status_code, 201, uploaded.text)
        params = {"case_id": case["id"], "variant_id": uploaded.json()["variant_id"], "timezone": "UTC",
                  "range_start": "2026-10-20T00:00", "range_end": "2026-10-20T01:00", "resolution_hours": 1}
        preview = post_json_with_csrf(self.client, f"/api/scenarios/{scenario['id']}/mesa/execution/preview", params)
        self.assertEqual(preview.status_code, 200, preview.text)
        self.assertEqual([(s["entity_id"], s["effective"]) for s in preview.json()["initial_states"]],
                         [("hydro_1", 2), ("hydro_2", 3.2)])
        # Both observation tabs may be omitted. Only the starting state matters at execution.
        del book["Cota de embalse"]
        del book["Generación real"]
        sparse = self.upload(f, book, name="Sin mediciones", key="sparse")
        self.assertEqual(sparse.status_code, 201, sparse.text)
        missing = post_json_with_csrf(self.client, f"/api/scenarios/{scenario['id']}/mesa/execution/preview",
                                      {**params, "variant_id": sparse.json()["variant_id"]})
        self.assertEqual(missing.status_code, 400, missing.text)
        self.assertIn("Falta Cota de embalse", missing.text)
        self.assertNotIn("Generación real", missing.text)

    def test_legacy_workbook_converts_a_volume_only_reading_and_rejects_conflicts(self):
        f = seed_hydraulic_mesa(self.store)
        book = self.open_download(self.download(f))
        levels = book["Cota de embalse"]
        volumes = book.copy_worksheet(levels)
        volumes.title = "Volumen de embalse"
        volumes["B1"] = "Embalse Alto [reservoir] (hm³)"
        volumes["B2"] = 8
        manifest = book["Referencia"]
        del book["Generación real"]
        row = next(c.row for c in manifest["A"] if c.value == "Cota de embalse")
        manifest.delete_rows(row + 1, manifest.max_row - row)
        object_id = manifest.cell(row, 7).value
        manifest.insert_rows(row)
        for j, field in enumerate([volumes.title, "B", "hydraulic_node", "reservoir", "reservoir_volume_hm3", "hm³", object_id], 1):
            manifest.cell(row, j, field)
        levels["B2"] = 710
        bad = self.upload(f, book)
        self.assertEqual(bad.status_code, 400, bad.text)
        self.assertIn("difiere del calculado", bad.json()["detail"])
        levels["B2"].value = None
        created = self.upload(f, book)
        self.assertEqual(created.status_code, 201, created.text)
        copy = self.open_download(self.download({**f, "variant": {"id": created.json()["variant_id"]}}, prefill=True))
        self.assertEqual(copy["Cota de embalse"]["B2"].value, 708)

    def test_blank_workbook_creates_an_analysis_variant_from_the_downloaded_revision(self):
        f = seed_mesa_case(self.store)
        mesa = f"/api/scenarios/{f['scenario']['id']}/mesa"
        params = {"case_id": f["case"]["id"]}
        base = mesa + f"/variants/{f['variant']['id']}"
        base_state = self.client.get(base, params=params).json()
        activated = post_json_with_csrf(self.client, mesa + "/production", {
            **params, "source_variant_id": f["variant"]["id"], "expected_revision_id": base_state["revision"]["id"],
            "resolution_hours": 1, "timezone": "America/Santiago", "grid_anchor": "2026-10-20T00:00:00-03:00"})
        self.assertEqual(activated.status_code, 201, activated.text)
        production_id = activated.json()["production"]["variant_id"]
        book = self.open_download(self.download({**f, "variant": {"id": production_id}}))
        source = mesa + f"/variants/{production_id}"
        original = self.client.get(source, params=params).json()["revision"]
        csrf = self.client.get("/api/auth/csrf").json()["csrf_token"]
        changed = self.client.put(source, headers={"X-CSRF-Token": csrf}, json={
            **params, "expected_revision_id": original["id"], "parameters": {"mip_rel_gap": 0.03}})
        self.assertEqual(changed.status_code, 200, changed.text)
        before = self.client.get(source, params=params).json()
        response = self.upload(f, book)
        self.assertEqual(response.status_code, 201, response.text)
        imported_id = response.json()["variant_id"]
        saved = self.client.get(mesa + f"/variants/{imported_id}", params=params).json()
        self.assertEqual(saved["variant"]["display_name"], "Análisis Excel")
        revision = saved["revision"]
        self.assertEqual(revision["revision_number"], 1)
        self.assertEqual(revision["configuration"]["copy_origin"],
                         {"variant_id": production_id, "revision_id": original["id"]})
        for field in ("base_model", "base_scenario_version_id", "parameters"):
            self.assertEqual(revision["configuration"][field], original["configuration"][field])
        analyses = self.client.get(mesa + "/variants", params={**params, "operating_mode": "analysis"}).json()
        self.assertIn(imported_id, [v["id"] for v in analyses["variants"]])
        self.assertEqual(self.client.get(source, params=params).json(), before)
        self.assertEqual(self.client.get(base, params=params).json(), base_state)
        self.assertEqual(self.client.get(mesa + "/production", params=params).json(), activated.json())

    def test_preparation_locates_a_missing_excel_price_even_when_the_source_has_it(self):
        f = seed_executable_mesa(self.store)
        book = self.open_download(self.download(f))
        for sheet, value in [("Demanda", 12), ("Potencia disponible", 0), ("Precio de venta", 8)]:
            book[sheet]["B3"] = value
        book["Energía almacenada"]["B3"] = 3
        imported = self.upload(f, book).json()
        path = f"/api/scenarios/{f['scenario']['id']}/mesa/execution"
        payload = {"case_id": f["case"]["id"], "variant_id": imported["variant_id"],
                   "variant_revision_id": imported["revision_id"], "range_start": "2026-10-20T01:00",
                   "range_end": "2026-10-20T02:00", "timezone": "America/Santiago", "resolution_hours": 1}
        response = post_json_with_csrf(self.client, path + "/preview", payload)
        self.assertEqual(response.status_code, 400, response.text)
        for location in ("grid_1", "Precio de compra", "2026-10-20T01:00:00-03:00",
                         "2026-10-20T02:00:00-03:00", "America/Santiago"):
            self.assertIn(location, response.json()["detail"])
        for start, end in [("2026-10-19T23:00", "2026-10-20T00:00"), ("2026-10-21T00:00", "2026-10-21T01:00")]:
            with self.subTest(start=start):
                invalid = {**payload, "range_start": start, "range_end": end}
                preview = post_json_with_csrf(self.client, path + "/preview", invalid)
                self.assertEqual(preview.status_code, 400, preview.text)
                for location in (start, end, "America/Santiago"):
                    self.assertIn(location, preview.json()["detail"])
                launch = post_json_with_csrf(self.client, path + "/runs", {
                    **invalid, "expected_preparation_hash": "0" * 64, "idempotency_key": "outside"})
                self.assertEqual(launch.status_code, 400, launch.text)
                self.assertEqual(launch.json()["detail"], preview.json()["detail"])
        self.assertEqual(self.client.get(f"/api/scenarios/{f['scenario']['id']}/runs").json()["runs"], [])

    def test_mesa_reads_only_the_uploaded_intervals_and_values_for_each_input(self):
        f = seed_mesa_case(self.store, electrical=True)
        book = self.open_download(self.download(f, day="2026-10-21"))
        book["Demanda"]["B2"] = 0
        book["Precio de compra"]["B4"] = -12.5
        response = self.upload(f, book)
        self.assertEqual(response.status_code, 201, response.text)
        mesa = f"/api/scenarios/{f['scenario']['id']}/mesa"
        params = {"case_id": f["case"]["id"], "variant_id": response.json()["variant_id"]}

        def inputs(**query):
            desk = self.client.get(mesa, params={**params, **query})
            self.assertEqual(desk.status_code, 200, desk.text)
            return {(c["entity_id"], s["signal_key"]): s for c in desk.json()["components"]
                    for s in [c["series"], *c["additional_series"]] if s["role"] == "input"}

        saved = inputs()
        self.assertEqual(saved["load_north", "load_demand_mw"]["points"], [
            {"start": "2026-10-21T00:00:00-03:00", "end": "2026-10-21T01:00:00-03:00", "value": 0}])
        price = saved["grid_1", "import_price_usd_per_mwh"]
        self.assertEqual(price["unit"], "USD/MWh")
        self.assertEqual(price["points"], [
            {"start": "2026-10-21T02:00:00-03:00", "end": "2026-10-21T03:00:00-03:00", "value": -12.5}])
        self.assertEqual(saved["solar_north", "renewable_available_power_mw"]["points"], [])
        outside = inputs(range_start="2026-10-20T00:00:00-03:00", range_end="2026-10-21T00:00:00-03:00")
        self.assertTrue(all(not series["points"] for series in outside.values()))
        original = inputs(variant_id=f["variant"]["id"])
        self.assertEqual([p["value"] for p in original["load_north", "load_demand_mw"]["points"]], [10, 12])

    def test_selected_run_keeps_the_current_variants_imported_reservoir_inflow(self):
        f = seed_hydraulic_mesa(self.store)
        scenario = f["scenario"]["id"]
        key = '["hydraulic_node","reservoir","natural_inflow_m3s"]'
        book = self.open_download(self.download(f, column=key))
        book["Aporte natural"]["B2"], book["Aporte natural"]["B4"] = 0, 7.25
        imported = self.upload(f, book)
        self.assertEqual(imported.status_code, 201, imported.text)
        with TemporaryDirectory() as root:
            run = seed_hydraulic_mesa_run(self.store, f, root, variant_id=f["variant"]["id"])
        path = f"/api/scenarios/{scenario}/mesa"
        params = {"case_id": f["case"]["id"], "variant_id": imported.json()["variant_id"]}
        for query in (params, {**params, "run_id": run["id"]}):
            with self.subTest(query=query):
                desk = self.client.get(path, params=query)
                self.assertEqual(desk.status_code, 200, desk.text)
                reservoir = next(c for c in desk.json()["components"] if c["entity_id"] == "reservoir")
                signals = [reservoir["series"], *reservoir["additional_series"]]
                inflow, = [s for s in signals if s["signal_key"] == "natural_inflow_m3s"]
                self.assertEqual((inflow["source"], inflow["status"]), ("excel", "available"))
                self.assertEqual([p["value"] for p in inflow["points"]], [0, 7.25])
                self.assertEqual([r["effective"] for r in inflow["real_layer_rows"][:3]], [0, None, 7.25])
                if "run_id" in query:
                    total = next(s for s in signals if s["signal_key"] == "total_inflow_m3s")
                    self.assertEqual(total["run_id"], run["id"])
                    self.assertEqual([p["value"] for p in total["points"]], [2, 4])

    def test_table_edits_are_sparse_and_survive_reimport_into_the_same_variant(self):
        f = seed_executable_hydraulic_mesa(self.store)
        book = self.open_download(self.download(f))
        book["Aporte natural"]["B2"], book["Aporte natural"]["B3"] = 3, 5
        book["Cota de embalse"]["B2"] = 706
        response = self.upload(f, book)
        self.assertEqual(response.status_code, 201, response.text)
        imported = response.json()
        path = f"/api/scenarios/{f['scenario']['id']}/mesa"
        params = {"case_id": f["case"]["id"], "variant_id": imported["variant_id"]}

        def series(signal):
            data = self.client.get(path, params=params).json()
            return next(s for c in data["components"] for s in [c["series"], *c["additional_series"]]
                        if s["signal_key"] == signal and s["role"] == "input")

        def edit(column, values):
            return post_json_with_csrf(self.client, path + "/table-adjustments", {**params,
                "input_key": column["adjustment_key"], "expected": column["adjustment_version"],
                "changes": [{"start": row["start"], "end": row["end"], "value": value}
                            for row, value in zip(column["real_layer_rows"], values)]})

        inflow = series("natural_inflow_m3s")
        self.assertEqual(edit(inflow, [0]).status_code, 200)
        self.assertEqual(edit(inflow, [17]).status_code, 409)
        level = edit(series("hydro_reservoir_elevation_masl"), [708])
        self.assertEqual(level.status_code, 200, level.text)
        preview = post_json_with_csrf(self.client, path + "/hydraulic-execution/preview", {**params,
            "range_start": "2026-10-20T00:00:00Z", "range_end": "2026-10-20T02:00:00Z", "resolution_hours": 1})
        self.assertEqual(preview.status_code, 200, preview.text)
        self.assertEqual([p["natural_inflow_m3s"]["reservoir"] for p in preview.json()["preview_periods"]], [0, 5])
        self.assertEqual(preview.json()["generation_metadata"]["initial_states"][0]["effective"], 8)
        book["Aporte natural"]["B2"] = 9
        book["Cota de embalse"]["B2"].value = None
        replaced = self.upload(f, book, key="replace", target_variant_id=params["variant_id"], expected_revision_id=level.json())
        self.assertEqual(replaced.status_code, 201, replaced.text)
        self.assertEqual(replaced.json()["variant_id"], imported["variant_id"])
        column = series("natural_inflow_m3s")
        self.assertEqual([(r["original"], r["manual"], r["effective"]) for r in column["real_layer_rows"][:2]],
                         [(9, 0, 0), (5, None, 5)])
        self.assertEqual(edit(column, [None]).status_code, 200)
        self.assertEqual(series("natural_inflow_m3s")["points"][0]["value"], 9)
        next_day = self.open_download(self.download(f, day="2026-10-21"))
        next_day["Cota de embalse"]["B2"] = 704
        revision = ensure_revision(self.store, f["scenario"]["id"], params["variant_id"])
        result = self.upload(f, next_day, key="next-day", target_variant_id=params["variant_id"],
                             expected_revision_id=revision["id"])
        self.assertEqual(result.status_code, 201, result.text)
        levels = series("hydro_reservoir_elevation_masl")["real_layer_rows"]
        self.assertEqual((levels[0]["original"], levels[0]["manual"], levels[0]["effective"]), (None, 708, 708))
        self.assertEqual((levels[24]["original"], levels[24]["manual"]), (704, None))
        from app.mesa_excel_inputs import ExcelInputs
        historic = ExcelInputs(self.store, revision["configuration"]["excel_inputs"], revision["configuration"]["table_adjustments"])
        self.assertEqual(historic.columns["hydraulic_node", "reservoir", "hydro_reservoir_elevation_masl"][1][0], 708)

    def test_partial_price_import_on_energy_variant_supplies_market_run_and_preserves_other_days(self):
        fixture = seed_executable_hydraulic_mesa(self.store)
        scenario = fixture["scenario"]["id"]
        book = self.open_download(self.download(fixture, end_date="2026-10-21"))
        self.assertNotIn("Precio", book.sheetnames)
        book["Aporte natural"]["B2"], book["Aporte natural"]["B26"] = 6, 8
        book["Cota de embalse"]["B2"] = 708
        created = self.upload(fixture, book).json()
        variant = created["variant_id"]
        f = {**fixture, "variant": {"id": variant}}
        options = self.client.get(self.template_path(f)).json()
        price = next(s for s in options["series"] if s["label"] == "CMg" and s["entity_id"] == "plant_1")
        self.assertFalse(price["selected"])
        revision = created["revision_id"]

        def update(book, key):
            nonlocal revision
            result = self.upload(f, book, key=key, target_variant_id=variant, expected_revision_id=revision)
            self.assertEqual(result.status_code, 201, result.text)
            revision = result.json()["revision_id"]

        # Patch the last day, then extend before and after the original grid.
        later = self.open_download(self.download(f, day="2026-10-21", end_date="2026-10-22", column=price["key"]))
        self.assertEqual(later.sheetnames, ["Referencia", "Precio"])
        later["Precio"]["B2"], later["Precio"]["B26"] = 41, 56
        update(later, "later")
        earlier = self.open_download(self.download(f, day="2026-10-19", end_date="2026-10-20", column=price["key"]))
        earlier["Precio"]["B2"], earlier["Precio"]["B26"] = -8, 25
        update(earlier, "earlier")
        wrong_grid = self.open_download(self.download(f, column=price["key"], minutes=15))
        rejected = self.upload(f, wrong_grid, key="wrong-grid", target_variant_id=variant, expected_revision_id=revision)
        self.assertEqual(rejected.status_code, 400)
        self.assertIn("60 minutos", rejected.text)
        selected = self.open_download(self.download(f, column=price["key"], prefill=True))
        self.assertEqual(selected["Precio"]["B2"].value, 25)
        selected["Precio"]["B2"] = 0
        update(selected, "zero")
        next_day = self.open_download(self.download(f, day="2026-10-21", column=price["key"]))
        update(next_day, "clear")
        merged = self.open_download(self.download(f, day="2026-10-19", end_date="2026-10-22", prefill=True))
        self.assertEqual([merged["Precio"][f"B{n}"].value for n in (2, 26, 50, 74)], [-8, 0, None, 56])
        self.assertEqual([merged["Aporte natural"][f"B{n}"].value for n in (2, 26, 50, 74)], [None, 6, 8, None])
        self.assertEqual(merged["Cota de embalse"]["B26"].value, 708)
        save_variant(self.store, scenario, variant, VariantSaveRequest(case_id=f["case"]["id"],
            expected_revision_id=revision, parameters={"objective": "market_value"}), "analyst")
        preview = post_json_with_csrf(self.client, f"/api/scenarios/{scenario}/mesa/hydraulic-execution/preview", {
            "case_id": f["case"]["id"], "variant_id": variant, "resolution_hours": 1,
            "range_start": "2026-10-20T00:00:00Z", "range_end": "2026-10-20T01:00:00Z"})
        self.assertEqual(preview.status_code, 200, preview.text)
        self.assertEqual(preview.json()["preview_periods"][0]["plant_price_usd_per_mwh"], {"plant_1": 0})

    def test_partial_column_on_shared_price_sheet_preserves_the_other_plant(self):
        f = seed_hydraulic_mesa(self.store)
        options = self.client.get(self.template_path(f)).json()["series"]
        prices = {s["entity_id"]: s["key"] for s in options if s["label"] == "CMg"}
        both = self.open_download(self.download(f, column=list(prices.values())))
        both["Precio"]["B2"], both["Precio"]["C2"] = 5, 35
        created = self.upload(f, both).json()
        target = {**f, "variant": {"id": created["variant_id"]}}
        second = self.open_download(self.download(target, column=prices["plant_2"], prefill=True))
        self.assertEqual(second["Precio"].max_column, 2)
        self.assertIn("[plant_2]", second["Precio"]["B1"].value)
        self.assertEqual(second["Precio"]["B2"].value, 35)
        second["Precio"]["B2"].value = None
        result = self.upload(target, second, key="update-plant-2", target_variant_id=created["variant_id"],
                             expected_revision_id=created["revision_id"])
        self.assertEqual(result.status_code, 201, result.text)
        saved = self.open_download(self.download(target, column=list(prices.values()), prefill=True))
        self.assertEqual((saved["Precio"]["B2"].value, saved["Precio"]["C2"].value), (5, None))

    def test_shared_electrical_price_cannot_silently_replace_another_grids_excel_value(self):
        f = seed_executable_mesa(self.store)
        scenario, variant = f["scenario"]["id"], f["variant"]["id"]
        state = self.client.get(f"/api/scenarios/{scenario}/mesa/variants/{variant}",
                                params={"case_id": f["case"]["id"]}).json()["revision"]
        document = state["configuration"]["base_model"]
        grid = next(node for node in document["nodes"] if node["type"] == "grid")
        document["nodes"].append({**grid, "id": "grid_2"})
        document["edges"].append({"from": "grid_2", "to": "bus_1"})
        base = self.store.create_scenario_version(scenario_id=scenario, system_case_json=document,
                                                   validation_payload={"status": "ok"})
        save_variant(self.store, scenario, variant, VariantSaveRequest(case_id=f["case"]["id"],
            expected_revision_id=state["id"], base_scenario_version_id=base["id"]), "analyst")
        book = self.open_download(self.download(f))
        for sheet, value in [("Demanda", 5), ("Energía almacenada", 3), ("Potencia disponible", 0)]:
            book[sheet]["B2"] = value
        book["Precio de compra"]["B2"], book["Precio de compra"]["C2"] = 10, 15
        book["Precio de venta"]["B2"], book["Precio de venta"]["C2"] = 4, 4
        imported = self.upload(f, book).json()
        preview = post_json_with_csrf(self.client, f"/api/scenarios/{scenario}/mesa/execution/preview", {
            "case_id": f["case"]["id"], "variant_id": imported["variant_id"], "timezone": "America/Santiago",
            "range_start": "2026-10-20T00:00", "range_end": "2026-10-20T01:00", "resolution_hours": 1})
        self.assertEqual(preview.status_code, 400, preview.text)
        for location in ("Precio de compra", "grid_1", "grid_2", "2026-10-20T00:00:00-03:00"):
            self.assertIn(location, preview.json()["detail"])

    def test_hydraulic_preview_uses_each_plants_excel_price_and_only_the_initial_volume(self):
        f = seed_hydraulic_mesa(self.store)
        scenario, variant = f["scenario"]["id"], f["variant"]["id"]
        base = self.store.create_scenario_version(scenario_id=scenario,
            system_case_json=self.store.generate_hydraulic_v3_preview(scenario),
            validation_payload={"status": "ok"}, generation_metadata={"kind": "hydraulic_diagram_v3"})
        save_variant(self.store, scenario, variant, VariantSaveRequest(case_id=f["case"]["id"],
            expected_revision_id=ensure_revision(self.store, scenario, variant)["id"],
            base_scenario_version_id=base["id"], parameters={"objective": "market_value"}), "analyst")
        book = self.open_download(self.download(f))
        book["Precio"]["B2"], book["Precio"]["B3"] = -6, 0
        book["Precio"]["C2"], book["Precio"]["C3"] = 2, 6
        book["Aporte natural"]["B2"], book["Aporte natural"]["B3"] = 0, 18
        book["Cota de embalse"]["B2"] = 708
        imported = self.upload(f, book).json()
        preview = post_json_with_csrf(self.client, f"/api/scenarios/{scenario}/mesa/hydraulic-execution/preview", {
            "case_id": f["case"]["id"], "variant_id": imported["variant_id"], "variant_revision_id": imported["revision_id"],
            "range_start": "2026-10-20T00:00:00Z", "range_end": "2026-10-20T02:00:00Z", "resolution_hours": 2})
        self.assertEqual(preview.status_code, 200, preview.text)
        self.assertEqual(preview.json()["preview_periods"], [{"timestamp": "2026-10-20T00:00:00+00:00",
            "duration_hours": 2, "plant_price_usd_per_mwh": {"plant_1": -3, "plant_2": 4},
            "natural_inflow_m3s": {"reservoir": 9}}])
        self.assertEqual(preview.json()["generation_metadata"]["initial_states"][0]["effective"], 8)

    def test_energy_run_uses_the_configured_minimum_flow_and_can_leave_the_market_price_empty(self):
        f = seed_executable_hydraulic_mesa(self.store)
        scenario, variant = f["scenario"]["id"], f["variant"]["id"]
        bind_hydraulic_mesa_inflow(self.store, f, f["variant"], reach=True)
        save_variant(self.store, scenario, variant, VariantSaveRequest(case_id=f["case"]["id"],
            expected_revision_id=ensure_revision(self.store, scenario, variant)["id"],
            base_scenario_version_id=f["version"]["id"], parameters={"objective": "market_value"}), "analyst")
        book = self.open_download(self.download(f))
        book["Aporte natural"]["B2"], book["Aporte natural"]["B3"] = 6, 10
        book["Caudal mínimo"]["B2"], book["Caudal mínimo"]["B3"] = 0, 8
        book["Cota de embalse"]["B2"] = 709
        imported = self.upload(f, book).json()
        mesa = f"/api/scenarios/{scenario}/mesa"
        payload = {"case_id": f["case"]["id"], "variant_id": imported["variant_id"],
                   "range_start": "2026-10-20T00:00:00Z", "range_end": "2026-10-20T02:00:00Z", "resolution_hours": 2}
        path = mesa + "/hydraulic-execution/preview"
        market = post_json_with_csrf(self.client, path, payload)
        self.assertEqual(market.status_code, 400, market.text)
        self.assertIn("plant_1", market.json()["detail"])
        csrf = self.client.get("/api/auth/csrf").json()["csrf_token"]
        changed = self.client.put(mesa + f"/variants/{imported['variant_id']}", headers={"X-CSRF-Token": csrf},
            json={"case_id": f["case"]["id"], "expected_revision_id": imported["revision_id"], "parameters": {"objective": "energy"}})
        self.assertEqual(changed.status_code, 200, changed.text)
        energy = post_json_with_csrf(self.client, path, payload)
        self.assertEqual(energy.status_code, 200, energy.text)
        self.assertEqual(energy.json()["preview_periods"], [{"timestamp": "2026-10-20T00:00:00+00:00",
            "duration_hours": 2, "natural_inflow_m3s": {"reservoir": 8}, "minimum_flow_m3s": {"reach": 8}}])
        stale = post_json_with_csrf(self.client, mesa + "/hydraulic-execution/runs", {**payload,
            "variant_revision_id": imported["revision_id"], "expected_preparation_hash": energy.json()["preparation_hash"],
            "idempotency_key": "stale-import"})
        self.assertEqual(stale.status_code, 409, stale.text)
        self.assertEqual(self.client.get(f"/api/scenarios/{scenario}/runs").json()["runs"], [])

    def test_invalid_workbook_reports_the_location_and_leaves_the_variant_list_intact(self):
        f = seed_mesa_case(self.store, electrical=True)
        content = self.download(f).content
        listing = f"/api/scenarios/{f['scenario']['id']}/mesa/variants"
        params = {"case_id": f["case"]["id"]}
        before = self.client.get(listing, params=params).json()
        bad_cells = [
            ("Energía almacenada", "B25", "error"),
            ("Potencia disponible", "B4", "=1+1"),
            ("Demanda", "A3", "2026-10-20T00:00:00-03:00"),
            ("Demanda", "A2", "2026-10-20T00:01:00-03:00"),
            ("Demanda", "B1", None),
            ("Referencia", "B1", f["scenario"]["id"] + 1),
        ]
        for sheet, cell, value in bad_cells:
            with self.subTest(sheet=sheet, cell=cell):
                book = load_workbook(BytesIO(content))
                book[sheet][cell] = value
                response = self.upload(f, book)
                book.close()
                self.assertEqual(response.status_code, 400, response.text)
                self.assertIn(sheet, response.json()["detail"])
                self.assertIn(cell, response.json()["detail"])
                self.assertEqual(self.client.get(listing, params=params).json(), before)
        corrected = self.upload(f, self.open_download(self.download(f)))
        self.assertEqual(corrected.status_code, 201, corrected.text)
        self.assertEqual(len(self.client.get(listing, params=params).json()["variants"]), len(before["variants"]) + 1)

    def test_replaying_an_upload_returns_its_first_revision_once(self):
        f = seed_mesa_case(self.store)
        content = self.download(f).content
        first = self.upload(f, content)
        self.assertEqual(first.status_code, 201, first.text)
        again = self.upload(f, content)
        self.assertEqual(again.json(), first.json())
        self.assertEqual(self.upload(f, content, name="Otra solicitud").status_code, 409)
        listing = self.client.get(f"/api/scenarios/{f['scenario']['id']}/mesa/variants",
                                  params={"case_id": f["case"]["id"]}).json()["variants"]
        self.assertEqual([v["id"] for v in listing if not v["is_default"]], [first.json()["variant_id"]])

    def test_imported_variant_keeps_its_timezone_and_input_columns_when_reopened_in_datos(self):
        f = seed_mesa_case(self.store, electrical=True)
        book = self.open_download(self.download(f, day="2026-04-04"))
        book["Demanda"]["B25"] = 7
        response = self.upload(f, book)
        self.assertEqual(response.status_code, 201, response.text)
        imported = {**f, "variant": {"id": response.json()["variant_id"]}}
        new_book = self.open_download(self.download(imported, day="2026-04-04"))
        self.assertEqual(new_book.sheetnames, book.sheetnames)
        self.assertEqual(new_book["Demanda"]["A25"].value, "2026-04-04T23:00:00-03:00")
        self.assertEqual(new_book["Demanda"]["A26"].value, "2026-04-04T23:00:00-04:00")
        self.assertIsNone(new_book["Demanda"]["B25"].value)

    def test_imported_desk_shows_the_battery_of_the_saved_model_after_a_draft_change(self):
        f = seed_mesa_case(self.store)
        book = self.open_download(self.download(f))
        scenario_id = f["scenario"]["id"]
        draft = self.store.get_scenario_draft(scenario_id)["document"]
        battery = next(n for n in draft["assets"] if n["type"] == "battery")
        battery["id"] = "battery_replacement"
        self.store.create_or_replace_scenario_draft(scenario_id=scenario_id, document=draft)
        uploaded = self.upload(f, book)
        self.assertEqual(uploaded.status_code, 201, uploaded.text)
        desk = self.client.get(f"/api/scenarios/{scenario_id}/mesa", params={
            "case_id": f["case"]["id"], "variant_id": uploaded.json()["variant_id"]})
        self.assertEqual(desk.status_code, 200, desk.text)
        batteries = [c for c in desk.json()["components"] if c["entity_type"] == "component:battery"]
        self.assertEqual([c["entity_id"] for c in batteries], ["battery_1"])
        parameters = {p["key"]: p["value"] for p in batteries[0]["parameters"]}
        self.assertEqual(parameters["initial_energy_mwh"], 4)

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
        self.assertEqual(set(book.sheetnames), {"Referencia", "Precio", "Aporte natural", "Cota de embalse", "Generación real"})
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
        self.assertNotIn("reservoir_volume_hm3", [r[4] for r in destinations])
        self.assertIn(("Cota de embalse", "B", "hydraulic_node", "reservoir", "hydro_reservoir_elevation_masl", "m"), destinations)
        book["Precio"]["B2"], book["Precio"]["C2"] = -4, 0
        book["Cota de embalse"]["B2"] = 708.5
        actuals = book["Generación real"]
        self.assertIn("opcional", actuals["B1"].value)
        actuals["B2"], actuals["C2"] = 0, -1
        bad = self.upload(f, book)
        self.assertEqual(bad.status_code, 400, bad.text)
        self.assertIn("Generación real!C2", bad.json()["detail"])
        actuals["C2"] = 4.5
        uploaded = self.upload(f, book)
        self.assertEqual(uploaded.status_code, 201, uploaded.text)
        desk = self.client.get(f"/api/scenarios/{scenario}/mesa", params={
            "case_id": f["case"]["id"], "variant_id": uploaded.json()["variant_id"]})
        self.assertEqual(desk.status_code, 200, desk.text)
        inputs = {(c["entity_id"], s["signal_key"]): s for c in desk.json()["components"]
                  for s in [c["series"], *c["additional_series"]] if s["role"] == "input"}
        reservoir = next(c for c in desk.json()["components"] if c["entity_id"] == "reservoir")
        volume = next(s for s in reservoir["additional_series"] if s["signal_key"] == "reservoir_volume_hm3")
        self.assertEqual((volume["role"], volume["points"][0]["value"]), ("support", 8.5))
        for target, expected in [(("plant_1", "price_usd_per_mwh"), -4), (("plant_2", "price_usd_per_mwh"), 0),
                                 (("reservoir", "hydro_reservoir_elevation_masl"), 708.5)]:
            self.assertEqual([p["value"] for p in inputs[target]["points"]], [expected])
        variant_id = uploaded.json()["variant_id"]
        copy = self.open_download(self.download({**f, "variant": {"id": variant_id}}, prefill=True))
        self.assertEqual(list(copy["Generación real"].values)[1][1:], (0, 4.5))
        with TemporaryDirectory() as root:
            run = seed_hydraulic_mesa_run(self.store, f, root, variant_id=variant_id)
            compared = self.client.get(f"/api/scenarios/{scenario}/mesa", params={
                "case_id": f["case"]["id"], "variant_id": variant_id, "run_id": run["id"]})
            self.assertEqual(compared.status_code, 200, compared.text)
            plant = next(c for c in compared.json()["components"] if c["entity_id"] == "plant_1")
            series = {s["signal_key"]: s for s in [plant["series"], *plant["additional_series"]]}
            self.assertEqual(series["hydro_generation_power_mw"]["points"][0]["value"], 3)
            self.assertEqual(series["hydro_actual_generation_mw"]["points"][0]["value"], 0)
            self.assertEqual(series["hydro_actual_generation_mw"]["role"], "observation")

    def test_plant_revenue_uses_frozen_prices_and_integrates_measured_and_dispatched_mw(self):
        f = seed_hydraulic_mesa(self.store)
        scenario = f["scenario"]["id"]
        book = self.open_download(self.download(f, minutes=15))
        for row, (first, second) in enumerate([(0, 0), (4, 0), (6, None), (2, 5)], 2):
            book["Generación real"][f"B{row}"] = first
            book["Generación real"][f"C{row}"] = second
        imported = self.upload(f, book)
        self.assertEqual(imported.status_code, 201, imported.text)
        variant = imported.json()["variant_id"]
        document = self.store.generate_hydraulic_v3_preview(scenario)
        for period, minute, price1, price2 in zip(document["time_series"], ("00", "30"), (12, -4), (10, 20), strict=True):
            period.update(timestamp=f"2026-10-20T00:{minute}:00+00:00", duration_hours=0.5,
                          plant_price_usd_per_mwh={"plant_1": price1, "plant_2": price2})
        with TemporaryDirectory() as root:
            run = seed_hydraulic_mesa_run(self.store, f, root, variant_id=variant, document=document)

        def revenues(**params):
            desk = self.client.get(f"/api/scenarios/{scenario}/mesa", params={
                "case_id": f["case"]["id"], "variant_id": variant, **params})
            self.assertEqual(desk.status_code, 200, desk.text)
            return {(c["entity_id"], s["signal_key"]): s for c in desk.json()["components"]
                    for s in c["additional_series"] if "cumulative_revenue" in s["signal_key"]}

        actual, simulated = "hydro_actual_cumulative_revenue_usd", "hydro_simulated_cumulative_revenue_usd"
        self.assertTrue(all(s["status"] == "unavailable" for s in revenues().values()))
        curves = revenues(run_id=run["id"])
        for target, values in [(("plant_1", actual), [12, 4]), (("plant_1", simulated), [18, 6]),
                               (("plant_2", actual), [0]), (("plant_2", simulated), [45, 165])]:
            series = curves[target]
            self.assertEqual([p["value"] for p in series["points"]], values)
            self.assertEqual((series["unit"], series["run_id"], series["editable"]), ("USD", run["id"], False))
        self.assertIn("Falta generación real", curves["plant_2", actual]["message"])
        clipped = revenues(run_id=run["id"], range_start="2026-10-20T00:30:00Z", range_end="2026-10-20T01:00:00Z")
        self.assertEqual([p["value"] for p in clipped["plant_1", actual]["points"]], [4])
        self.assertEqual([p["value"] for p in clipped["plant_1", simulated]["points"]], [6])
        self.assertEqual(clipped["plant_2", actual]["status"], "no_coverage")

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
        filled = self.open_download(self.download(f, prefill=True))
        self.assertEqual([r[1] for r in list(filled["Aporte natural"].values)[1:4]], [2, 4, None])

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
        del book["Caudal mínimo"]
        imported = self.upload(f, book)
        self.assertEqual(imported.status_code, 201, imported.text)
        options = self.client.get(self.template_path({**f, "variant": {"id": imported.json()["variant_id"]}})).json()
        self.assertIn(("reach", "Caudal mínimo"), [(s["entity_id"], s["label"]) for s in options["series"]])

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
        content = self.download(f).content
        foreign_upload = self.upload(other, content)
        self.assertEqual(foreign_upload.status_code, 400)
        self.assertIn("otro escenario", foreign_upload.json()["detail"])
        upload = f"/api/scenarios/{f['scenario']['id']}/case/variants/import-excel"
        form = {"data": {"display_name": "Sin permiso"}, "files": {"file": ("libro.xlsx", content)}}
        self.assertEqual(self.client.post(upload, **form, headers={"Idempotency-Key": "denied"}).status_code, 403)
        self.store.create_user(email="external@test.local", display_name="Externo", role="external",
                               password_hash=hash_password("external test pass"))
        with TestClient(self.client.app) as client:
            self.assertEqual(client.get(path + "/download", params=params).status_code, 401)
            def post():
                csrf = client.get("/api/auth/csrf").json()["csrf_token"]
                return client.post(upload, **form, headers={"X-CSRF-Token": csrf, "Idempotency-Key": "denied"})
            self.assertEqual(post().status_code, 401)
            login_json_with_csrf(client, "external@test.local", "external test pass")
            self.assertEqual(client.get(path + "/download", params=params).status_code, 404)
            self.assertEqual(post().status_code, 404)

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

    def test_an_incomplete_legacy_price_pair_identifies_the_missing_direction_before_running(self):
        f = seed_mesa_case(self.store, variant_name="Otra variante")
        f["variant"] = f["default_variant"]
        buy = "import_price_usd_per_mwh"
        source = self.store.import_time_series_catalog_set(scenario_id=f["scenario"]["id"],
            source={"id": "buy", "original_filename": "buy.csv", "media_type": "text/csv", "checksum": "buy"},
            prepared_import=prepare_time_series_catalog_import(
                rows=[{"start": "2026-10-20T00:00:00", "hours": "1", "buy": "10"}],
                request=CatalogImportRequest(set_name="Compra", version_label="v1", data_kind="real", timezone="UTC",
                    timestamp_column="start", duration_hours_column="hours",
                    signal_mappings=[CatalogSignalMappingRequest(source_column="buy", signal_key=buy)])))
        self.store.upsert_case_time_series_binding(case_input_variant_id=f["variant"]["id"],
                                                   signal_key=buy, time_series_set_id=source["id"])
        book = self.open_download(self.download(f))
        for sheet, value in [("Demanda", 5), ("Energía almacenada", 3), ("Precio de compra", 10)]:
            book[sheet]["B2"] = value
        imported = self.upload(f, book).json()
        preview = post_json_with_csrf(self.client, f"/api/scenarios/{f['scenario']['id']}/mesa/execution/preview", {
            "case_id": f["case"]["id"], "variant_id": imported["variant_id"], "timezone": "UTC",
            "range_start": "2026-10-20T00:00", "range_end": "2026-10-20T01:00", "resolution_hours": 1})
        self.assertEqual(preview.status_code, 400, preview.text)
        for location in ("Precio de venta", "grid_1", "2026-10-20T00:00:00+00:00"):
            self.assertIn(location, preview.json()["detail"])
