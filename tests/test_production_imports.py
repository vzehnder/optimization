import os
import unittest
from datetime import datetime, timedelta, timezone
from unittest.mock import patch

from cryptography.fernet import Fernet

from app import production_imports as imports, production_postgres as pg
from app.auth import hash_password
from app.mesa_excel_inputs import ExcelInputs
from app.variant_revisions import current
from tests import test_mesa_execution as execution
from tests.auth_test_helpers import login_json_with_csrf, post_json_with_csrf, put_json_with_csrf


START = datetime(2026, 10, 20, 3, tzinfo=timezone.utc)
HOUR = timedelta(hours=1)
PERIOD = "SELECT CURRENT_DATE::timestamptz AS desde, (CURRENT_DATE + 1)::timestamptz AS hasta"
DATA = "SELECT CURRENT_TIMESTAMP AS fecha_hora, 1 AS valor"


class QueryContractTests(unittest.TestCase):
    def test_missing_null_duplicates_alignment_and_exclusive_end(self):
        grid = {"resolution_hours": 1, "grid_anchor": START.isoformat()}
        def read(points):
            return pg.read_rows(iter([(START, START + 4 * HOUR, *p) for p in points]), grid)[1]
        self.assertEqual(read([(None, None, None)]), [None] * 4)
        self.assertEqual(read([(START + HOUR, 3, True), (START + 2 * HOUR, None, True)]), [None, 3, None, None])
        for rows in [[(START, 1, True)] * 2, [(START + HOUR / 2, 1, True)], [(START + 4 * HOUR, 1, True)]]:
            with self.assertRaises(ValueError):
                read(rows)
        for sql in ["DELETE FROM mediciones", "SELECT 1; SELECT 2", "WITH d AS (DELETE FROM m RETURNING *) SELECT * FROM d"]:
            with self.assertRaises(ValueError):
                pg.import_query(PERIOD, sql)


class ProductionImportsTests(unittest.TestCase):
    connect = execution.MesaExecutionApiTests.connect

    def setUp(self):
        execution.MesaExecutionApiTests.setUp(self)
        self.enterContext(patch.dict(os.environ, PRODUCTION_IMPORT_KEY=Fernet.generate_key().decode()))
        self.sid = self.fixture["scenario"]["id"]
        self.base = self.path.removesuffix("/execution") + "/production/imports"

    def status(self):
        response = self.client.get(self.base)
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def test_admin_replacement_is_write_only_and_tested_before_commit(self):
        form = dict(host="db.internal", port=5432, user="import_user", dbname="energy", password="secret-fixture")
        url = self.base + "/connection"
        with patch.object(pg, "test_connection") as verify:
            self.assertEqual(put_json_with_csrf(self.client, url, form).status_code, 403)
            verify.assert_not_called()
            self.store.create_user(email="admin@local.test", display_name="Admin", role="admin", password_hash=hash_password("pass-test"))
            login_json_with_csrf(self.client, "admin@local.test", "pass-test")
            response = put_json_with_csrf(self.client, url, form)
            self.assertEqual(response.status_code, 204, response.text)
            token = imports.settings(self.store, self.sid)["credentials"]
            self.assertEqual(pg.decrypt_credentials(token), form)
            verify.side_effect = ValueError("No se pudo verificar la conexión.")
            self.assertEqual(put_json_with_csrf(self.client, url, {**form, "password": "new"}).status_code, 400)
            self.assertEqual(imports.settings(self.store, self.sid)["credentials"], token)
            for response in [self.client.get(self.base), put_json_with_csrf(self.client, url, {**form, "port": form["password"]})]:
                for secret in ("secret-fixture", "import_user", "db.internal", token):
                    self.assertNotIn(secret, response.text)

    def test_existing_operational_variant_preserves_inputs_outside_first_query(self):
        from app.mesa_modes import activate, ProductionActivation
        from app.variant_revisions import ensure_revision
        base = ensure_revision(self.store, self.sid, self.params["variant_id"])
        prod = activate(self.store, self.sid, ProductionActivation(case_id=self.params["case_id"],
            source_variant_id=self.params["variant_id"], expected_revision_id=base["id"], resolution_hours=1,
            timezone="America/Santiago", grid_anchor=START.isoformat()), "analyst")["production"]
        state = self.status()
        self.assertEqual(prod["variant_id"], state["variant_id"])
        target = next(s for s in state["series"] if s["label"] == "Demanda")
        with imports.writing(self.store, self.sid):
            imports.publish(self.store, self.sid, prod, target["key"], START, [25], "fixture")
        revision = current(self.store, prod["variant_id"])
        excel = ExcelInputs(self.store, revision["configuration"]["excel_inputs"])
        self.assertEqual(excel.sample_at("component:load", "load_north", "load_demand_mw", START + HOUR), 12)
        self.assertEqual(excel.sample_at("component:load", "load_north", "load_demand_mw", START), 25)

    def test_scenario_without_model_can_set_up_connection_and_then_acquire_its_series(self):
        from tests.test_ts3_case_variant_api import grid_battery_draft_document
        empty = self.store.create_scenario(project_id=self.fixture["project"]["id"], name="Nuevo")
        path = f"/api/scenarios/{empty['id']}/mesa/production/imports"
        state = self.client.get(path).json()
        self.assertFalse(state["series"])
        self.store.create_or_replace_scenario_draft(scenario_id=empty["id"], document=grid_battery_draft_document())
        later = self.client.get(path).json()
        self.assertEqual(state["variant_id"], later["variant_id"])
        self.assertTrue(later["series"])
        before = put_json_with_csrf(self.client, path + "/settings", {
            "frequency_minutes": None, "timezone": "UTC", "resolution_minutes": 15})
        self.assertEqual(before.status_code, 204, before.text)
        self.assertEqual(self.client.get(path).json()["resolution_minutes"], 15)

    def test_default_range_replacement_override_independent_error_and_schedule(self):
        state = self.status()
        variant = state["variant_id"]
        details = self.client.get(f"/api/scenarios/{self.sid}/case/variants?production=true").json()
        self.assertEqual(details["default_variant_id"], variant)
        self.assertEqual(self.status()["variant_id"], variant)
        series = next(s for s in state["series"] if s["label"] == "Demanda")
        other = next(s for s in state["series"] if "Precio" in s["label"])
        for s in [series, other]:
            response = put_json_with_csrf(self.client, self.base + "/query", {
                "key": s["key"], "period_sql": PERIOD, "data_sql": DATA if s == series else DATA.replace("1 AS", "2 AS")})
            self.assertEqual(response.status_code, 204, response.text)
        with patch.object(pg, "test_connection"):
            imports.set_connection(self.store, self.sid, {"user": "fixture"})
        def loader(creds, sql, prod):
            if "2 AS valor" in sql:
                raise ValueError("Error de prueba")
            return START, [10, 20, 30]
        def inputs():
            c = current(self.store, variant)["configuration"]
            return ExcelInputs(self.store, c["excel_inputs"], c.get("table_adjustments"))
        with patch.object(pg, "read_series", side_effect=loader):
            self.assertEqual(post_json_with_csrf(self.client, self.base + "/refresh").status_code, 204)
        states = {s["key"]: s for s in self.status()["series"]}
        self.assertTrue(states[series["key"]]["last_success"], states)
        self.assertEqual(states[other["key"]]["last_error"], "Error de prueba")
        from json import loads
        target = loads(series["key"])
        self.assertEqual(inputs().sample_at(*target, START), 10)
        mesa_url = self.path.removesuffix("/execution")
        desk = self.client.get(mesa_url, params={**self.params, "variant_id": variant}).json()
        column = next(s for c in desk["components"] for s in [c["series"], *c["additional_series"]]
                      if s["adjustment_key"] == series["key"])
        response = post_json_with_csrf(self.client, mesa_url + "/table-adjustments", {
            **self.params, "variant_id": variant, "input_key": series["key"], "expected": column["adjustment_version"],
            "changes": [{"start": (START + HOUR).isoformat(), "end": (START + 2 * HOUR).isoformat(), "value": 85}]})
        self.assertEqual(response.status_code, 200, response.text)
        response = put_json_with_csrf(self.client, self.base + "/settings",
            {"timezone": state["timezone"], "resolution_minutes": 60, "frequency_minutes": 15})
        self.assertEqual(response.status_code, 204, response.text)
        self.store.connection.execute("UPDATE production_import_settings SET next_due=? WHERE scenario_id=?", (START.isoformat(), self.sid))
        self.store.connection.commit()
        with patch.object(pg, "read_series", return_value=(START + HOUR, [None])) as remote:
            imports.refresh_due(self.store)
            imports.refresh_due(self.store)
            self.assertEqual(remote.call_count, 2)
        data = inputs()
        self.assertEqual([data.sample_at(*target, START + i * HOUR) for i in range(3)], [10, 85, 30])
        self.assertIsNone(data.sample_at(*target, START + HOUR, original=True))
        self.assertEqual(put_json_with_csrf(self.client, self.base + "/settings", {
            "timezone": "UTC", "resolution_minutes": 30, "frequency_minutes": None}).status_code, 400)

    def test_slow_refresh_cannot_overwrite_a_newer_refresh(self):
        state = self.status()
        series = next(s for s in state["series"] if s["label"] == "Demanda")
        imports.save_query(self.store, self.sid, imports.QueryForm(key=series["key"], period_sql=PERIOD, data_sql=DATA))
        with patch.object(pg, "test_connection"):
            imports.set_connection(self.store, self.sid, {"user": "fixture"})
        def finish_out_of_order(*args):
            with patch.object(pg, "read_series", return_value=(START, [30])):
                imports.refresh(self.store, self.sid, "newer")
            return START, [10]
        with patch.object(pg, "read_series", side_effect=finish_out_of_order):
            imports.refresh(self.store, self.sid, "older")
        latest = current(self.store, state["variant_id"])
        data = ExcelInputs(self.store, latest["configuration"]["excel_inputs"])
        self.assertEqual(data.sample_at("component:load", "load_north", "load_demand_mw", START), 30)
        with patch.object(pg, "read_series", return_value=(START, [30])):
            imports.refresh(self.store, self.sid, "same-values")
        self.assertEqual(current(self.store, state["variant_id"])["id"], latest["id"])
