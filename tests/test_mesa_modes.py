"""Production activation observed only through the authenticated HTTP API (S2)."""
import unittest
import threading
import os
import tempfile
import uuid
from concurrent.futures import ThreadPoolExecutor
from urllib.parse import urlsplit, urlunsplit
from fastapi.testclient import TestClient

from app.persistence import AnalystStore
from app.auth import hash_password
from tests.auth_test_helpers import post_json_with_csrf, login_json_with_csrf
from tests.mesa_execution_fixture import seed_executable_mesa
from tests import test_mesa_execution as execution_tests
from tests.mesa_fixture import seed_mesa_run
from tests import test_mesa_variant_revisions as revision_tests
from tests.test_ts3_case_variant_api import RecordingRunQueue


class MesaModesTests(unittest.TestCase):
    setUp = execution_tests.MesaExecutionApiTests.setUp
    connect = execution_tests.MesaExecutionApiTests.connect

    @property
    def mesa(self):
        return self.path.removesuffix("/execution")

    def state(self, variant_id=None):
        response = self.client.get(self.mesa + f"/variants/{variant_id or self.params['variant_id']}",
                                   params={"case_id": self.params["case_id"]})
        self.assertEqual(response.status_code, 200, response.text)
        return response.json()

    def activation(self, **changes):
        return {"case_id": self.params["case_id"], "source_variant_id": self.params["variant_id"],
                "expected_revision_id": self.state()["revision"]["id"], "resolution_hours": 1,
                "timezone": "America/Santiago", "grid_anchor": "2026-10-20T00:00:00-03:00", **changes}

    def activate(self, **changes):
        response = post_json_with_csrf(self.client, self.mesa + "/production", self.activation(**changes))
        self.assertEqual(response.status_code, 201, response.text)
        return response.json()

    def test_activation_copies_saved_variant_and_reloads_without_importing_results(self):
        source = self.state()
        before = self.client.get(self.mesa + "/production", params={"case_id": self.params["case_id"]})
        self.assertEqual(before.status_code, 200, before.text)
        self.assertIsNone(before.json()["production"])
        activated = self.activate()["production"]
        self.assertNotEqual(activated["variant_id"], self.params["variant_id"])
        self.assertEqual(activated["source_variant_id"], self.params["variant_id"])
        self.assertEqual(activated["source_revision_id"], source["revision"]["id"])
        self.assertEqual(activated["resolution_hours"], 1)
        self.assertEqual(activated["timezone"], "America/Santiago")
        copied = self.state(activated["variant_id"])
        self.assertEqual(copied["revision"]["configuration"]["parameters"], source["revision"]["configuration"]["parameters"])
        self.assertEqual(copied["revision"]["configuration"]["base_model"], source["revision"]["configuration"]["base_model"])
        self.assertEqual(self.state(), source)
        other = AnalystStore(self.database_url)
        self.addCleanup(other.close)
        self.client = self.connect(other)
        self.assertEqual(self.client.get(self.mesa + "/production", params={"case_id": self.params["case_id"]}).json()["production"], activated)
        desk = self.client.get(self.mesa, params={**self.params, "variant_id": activated["variant_id"]})
        self.assertEqual(desk.status_code, 200, desk.text)
        self.assertEqual(desk.json()["context"]["operating_mode"], "production")
        self.assertEqual(desk.json()["runs"], [])
        self.assertIsNone(desk.json()["selected_run"])
        self.assertEqual(self.client.get(self.mesa, params=self.params).json()["context"]["operating_mode"], "analysis")

    def test_production_preparation_rejects_changes_to_its_fixed_grid(self):
        production = self.activate()["production"]
        for change in ({"resolution_hours": 2}, {"timezone": "UTC"},
                       {"range_start": "2026-10-20T00:30:00"}, {"range_end": "2026-10-20T01:30:00"}):
            with self.subTest(change=change):
                response = post_json_with_csrf(self.client, self.path + "/preview",
                    {**self.payload, "variant_id": production["variant_id"], **change})
                self.assertEqual(response.status_code, 400, response.text)
                self.assertIn("grilla de producción", response.json()["detail"])
        valid = post_json_with_csrf(self.client, self.path + "/preview", {**self.payload, "variant_id": production["variant_id"]})
        self.assertEqual(valid.status_code, 200, valid.text)

    def test_run_purpose_is_saved_from_variant_identity_and_survives_reload(self):
        def launch(variant_id, key):
            payload = {**self.payload, "variant_id": variant_id}
            preview = post_json_with_csrf(self.client, self.path + "/preview", payload)
            self.assertEqual(preview.status_code, 200, preview.text)
            response = post_json_with_csrf(self.client, self.path + "/runs", {**payload,
                "expected_preparation_hash": preview.json()["preparation_hash"], "idempotency_key": key})
            self.assertEqual(response.status_code, 201, response.text)
            return response.json()
        analysis = launch(self.params["variant_id"], "analysis")
        production = self.activate()["production"]
        run = launch(production["variant_id"], "production")
        self.assertEqual(run["purpose"], "production")
        self.assertEqual(analysis["purpose"], "analysis")
        self.assertEqual(run["variant_id"], production["variant_id"])
        other = AnalystStore(self.database_url)
        self.addCleanup(other.close)
        self.client = self.connect(other)
        recovered = self.client.get(self.path, params={**self.params, "variant_id": production["variant_id"]}).json()["run"]
        self.assertEqual(recovered["purpose"], "production")
        original = self.client.get(self.path, params=self.params).json()["run"]
        self.assertEqual(original["id"], analysis["id"])
        self.assertEqual(original["purpose"], "analysis")
        snapshot = self.client.get(f"/api/scenario-versions/{run['scenario_version_id']}").json()["scenario_version"]
        self.assertEqual([p["load_demand_mw"]["load_north"] for p in snapshot["system_case_json"]["time_series"]], [10, 12])

    def test_modes_separate_variants_and_do_not_import_analysis_history(self):
        old = seed_mesa_run(self.store, self.fixture, self.temp.name)
        production = self.activate()["production"]
        for mode, expected in (("analysis", [self.params["variant_id"]]), ("production", [production["variant_id"]])):
            response = self.client.get(self.mesa + "/variants", params={"case_id": self.params["case_id"], "operating_mode": mode})
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual([v["id"] for v in response.json()["variants"]], expected)
        params = {**self.params, "variant_id": production["variant_id"]}
        self.assertEqual(self.client.get(self.mesa, params=params).json()["runs"], [])
        self.assertEqual(self.client.get(self.mesa + "/history", params=params).json()["runs"], [])
        self.assertEqual(self.client.get(self.mesa, params={**params, "run_id": old["id"]}).status_code, 404)
        original = self.client.get(self.mesa, params={**self.params, "run_id": old["id"]})
        self.assertEqual(original.status_code, 200, original.text)
        self.assertEqual(original.json()["selected_run"]["id"], old["id"])

    def test_concurrent_activation_and_public_cloning_cannot_duplicate_production(self):
        payload = self.activation()
        other = AnalystStore(self.database_url)
        self.addCleanup(other.close)
        clients = [self.client, self.connect(other)]
        barrier = threading.Barrier(2)
        def submit(client):
            csrf = client.get("/api/auth/csrf").json()["csrf_token"]
            barrier.wait(timeout=20)
            return client.post(self.mesa + "/production", json=payload, headers={"X-CSRF-Token": csrf})
        with ThreadPoolExecutor(max_workers=2) as executor:
            responses = list(executor.map(submit, clients))
        for response in responses:
            self.assertEqual(response.status_code, 201, response.text)
        self.assertEqual(responses[0].json(), responses[1].json())
        production = responses[0].json()["production"]
        self.assertEqual(post_json_with_csrf(self.client, self.mesa + "/production", payload).json()["production"], production)
        conflict = post_json_with_csrf(self.client, self.mesa + "/production", {**payload, "resolution_hours": 2})
        self.assertEqual(conflict.status_code, 409, conflict.text)
        scenario_path = self.mesa.removesuffix("/mesa")
        copied = post_json_with_csrf(self.client, scenario_path + f"/case/variants/{production['variant_id']}/clone", {"display_name": "Copia operativa"})
        self.assertEqual(copied.status_code, 201, copied.text)
        created = post_json_with_csrf(self.client, scenario_path + "/case/variants", {"display_name": "Producción"})
        self.assertEqual(created.status_code, 201, created.text)
        variants = self.client.get(self.mesa + "/variants", params={"case_id": self.params["case_id"]}).json()["variants"]
        self.assertEqual([v["id"] for v in variants if v["operating_mode"] == "production"], [production["variant_id"]])
        self.assertEqual(len(variants), 4)

    def test_activation_requires_authorized_context_csrf_and_current_source_revision(self):
        payload = self.activation()
        other = seed_executable_mesa(self.store, name="Otro escenario")
        for changed in ({"case_id": other["case"]["id"]}, {"source_variant_id": other["variant"]["id"]}):
            response = post_json_with_csrf(self.client, self.mesa + "/production", {**payload, **changed})
            self.assertEqual(response.status_code, 404, response.text)
        stale = post_json_with_csrf(self.client, self.mesa + "/production", {**payload, "expected_revision_id": payload["expected_revision_id"] + 1000})
        self.assertEqual(stale.status_code, 409, stale.text)
        self.assertEqual(self.client.post(self.mesa + "/production", json=payload).status_code, 403)
        anonymous = TestClient(self.client.app)
        self.addCleanup(anonymous.close)
        self.assertEqual(anonymous.get(self.mesa + "/production", params=self.params).status_code, 401)
        self.store.create_user(email="external@example.local", display_name="Externo", role="external", password_hash=hash_password("external pass"))
        login_json_with_csrf(anonymous, "external@example.local", "external pass")
        self.assertEqual(post_json_with_csrf(anonymous, self.mesa + "/production", payload).status_code, 404)
        self.assertEqual(anonymous.get(self.mesa + "/production", params=self.params).status_code, 404)
        self.assertIsNone(self.client.get(self.mesa + "/production", params=self.params).json()["production"])

    def test_invalid_temporal_configuration_cannot_create_a_production_variant(self):
        payload = self.activation()
        for change in ({"resolution_hours": 1e-12}, {"resolution_hours": 1e30},
                       {"resolution_hours": 0}, {"timezone": "Not/AZone"},
                       {"grid_anchor": "2026-10-20T00:00:00"}):
            with self.subTest(change=change):
                response = post_json_with_csrf(self.client, self.mesa + "/production", {**payload, **change})
                self.assertIn(response.status_code, (400, 422), response.text)
        self.assertIsNone(self.client.get(self.mesa + "/production", params=self.params).json()["production"])
        variants = self.client.get(self.mesa + "/variants", params=self.params).json()["variants"]
        self.assertEqual([v["id"] for v in variants], [self.params["variant_id"]])

    def test_existing_database_migrates_twice_without_changing_historical_links(self):
        historical = seed_mesa_run(self.store, self.fixture, self.temp.name)
        # Fixture representing a database before the additive mode migration.
        self.store.connection.execute("UPDATE runs SET materialized_lineage_json = '{}' WHERE id = ?", (historical["id"],))
        self.store.connection.execute("DROP TABLE mesa_production")
        self.store.connection.execute("DELETE FROM schema_migrations WHERE name = 'mesa_production_v1'")
        self.store.connection.commit()
        for _ in range(2):
            reopened = AnalystStore(self.database_url)
            self.addCleanup(reopened.close)
            self.client = self.connect(reopened)
            desk = self.client.get(self.mesa, params={**self.params, "run_id": historical["id"]})
            self.assertEqual(desk.status_code, 200, desk.text)
            self.assertEqual(desk.json()["context"]["variant_id"], self.params["variant_id"])
            self.assertEqual(desk.json()["context"]["operating_mode"], "analysis")
            self.assertIsNone(desk.json()["context"]["production"])
            self.assertEqual(desk.json()["selected_run"]["scenario_version_id"], historical["scenario_version_id"])
            saved = self.client.get(f"/api/runs/{historical['id']}").json()["run"]
            self.assertEqual(saved["purpose"], "analysis")
            self.assertEqual(saved["materialized_lineage"], {})

    def test_saved_version_run_route_cannot_bypass_the_production_grid(self):
        original = seed_mesa_run(self.store, self.fixture, self.temp.name)
        production = self.activate()["production"]
        document = self.store.get_scenario_version(original["scenario_version_id"])["system_case_json"]
        document["time_series"][0]["duration_hours"] = 2
        incompatible = self.store.create_scenario_version(scenario_id=self.fixture["scenario"]["id"],
            system_case_json=document, validation_payload={"status": "ok"},
            generation_metadata={"input_variant": {"id": production["variant_id"]}})
        response = post_json_with_csrf(self.client, f"/api/scenario-versions/{incompatible['id']}/runs", {"purpose": "analysis"})
        self.assertEqual(response.status_code, 400, response.text)
        self.assertIn("grilla de producción", response.json()["detail"])
        history = self.client.get(self.mesa + "/history", params={**self.params, "variant_id": production["variant_id"]})
        self.assertEqual(history.json()["runs"], [])

    def test_comparison_reference_choices_stay_in_the_selected_mode(self):
        analysis = seed_mesa_run(self.store, self.fixture, self.temp.name)
        production = self.activate()["production"]
        operational = seed_mesa_run(self.store, {**self.fixture, "variant": {"id": production["variant_id"]}}, self.temp.name)
        for variant_id, run in ((self.params["variant_id"], analysis), (production["variant_id"], operational)):
            response = self.client.get(self.mesa + "/comparison", params={**self.params, "variant_id": variant_id, "run_id": run["id"]})
            self.assertEqual(response.status_code, 200, response.text)
            self.assertEqual(response.json()["references"], [])

    def test_refused_source_copy_leaves_no_orphan_variant_or_activation(self):
        payload = self.activation()
        self.store.archive_linkable_object(linkable_object_id=self.fixture["object"]["id"])
        response = post_json_with_csrf(self.client, self.mesa + "/production", payload)
        self.assertEqual(response.status_code, 409, response.text)
        self.assertIsNone(self.client.get(self.mesa + "/production", params=self.params).json()["production"])
        variants = self.client.get(self.mesa + "/variants", params=self.params).json()["variants"]
        self.assertEqual([v["id"] for v in variants], [self.params["variant_id"]])


class MesaHydraulicModesTests(unittest.TestCase):
    state = MesaModesTests.state
    activation = MesaModesTests.activation
    activate = MesaModesTests.activate
    def setUp(self):
        revision_tests.HydraulicVariantRevisionTests.setUp(self)
        self.params["variant_id"] = self.fixture["variant"]["id"]
        saved = revision_tests.HydraulicVariantRevisionTests.save(self)
        self.assertEqual(saved.status_code, 200, saved.text)

    connect = revision_tests.HydraulicVariantRevisionTests.connect

    @property
    def mesa(self):
        return self.path.removesuffix("/hydraulic-execution")

    def test_hydraulic_analysis_can_resample_but_production_keeps_its_grid(self):
        production = self.activate(grid_anchor="2026-10-20T00:00:00Z", timezone="UTC")["production"]
        payload = {**self.params, "range_start": "2026-10-20T00:00:00Z", "range_end": "2026-10-20T02:00:00Z", "resolution_hours": 2}
        analysis = post_json_with_csrf(self.client, self.path + "/preview", payload)
        self.assertEqual(analysis.status_code, 200, analysis.text)
        rejected = post_json_with_csrf(self.client, self.path + "/preview", {**payload, "variant_id": production["variant_id"]})
        self.assertEqual(rejected.status_code, 400, rejected.text)
        self.assertIn("grilla de producción", rejected.json()["detail"])
        payload.update(variant_id=production["variant_id"], resolution_hours=1)
        preview = post_json_with_csrf(self.client, self.path + "/preview", payload)
        self.assertEqual(preview.status_code, 200, preview.text)
        run = post_json_with_csrf(self.client, self.path + "/runs", {**payload,
            "expected_preparation_hash": preview.json()["preparation_hash"], "idempotency_key": "hydraulic-production"})
        self.assertEqual(run.status_code, 201, run.text)
        self.assertEqual(run.json()["purpose"], "production")


@unittest.skipUnless(os.environ.get("MESA_POSTGRES_TEST_URL"), "MESA_POSTGRES_TEST_URL is not configured")
class MesaModesPostgresTests(MesaModesTests):
    """The same HTTP acceptance against an isolated disposable PostgreSQL DB."""
    def setUp(self):
        import psycopg
        from psycopg import sql
        root = os.environ["MESA_POSTGRES_TEST_URL"]
        database = "mesa_modes_" + uuid.uuid4().hex
        with psycopg.connect(root, autocommit=True) as connection:
            connection.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(database)))
        def drop_database():
            with psycopg.connect(root, autocommit=True) as connection:
                # Clients close before this cleanup. Give a transient maintenance
                # connection time to finish without trying to terminate its role.
                for attempt in range(3):
                    try:
                        connection.execute(sql.SQL("DROP DATABASE {}").format(sql.Identifier(database)))
                        return
                    except psycopg.errors.ObjectInUse:
                        if attempt == 2:
                            raise
        self.addCleanup(drop_database)
        self.temp = tempfile.TemporaryDirectory()
        self.addCleanup(self.temp.cleanup)
        self.database_url = urlunsplit(urlsplit(root)._replace(path="/" + database))
        self.store = AnalystStore(self.database_url)
        self.addCleanup(self.store.close)
        self.store.create_user(email="mesa@example.local", display_name="Analista", role="analyst",
                               password_hash=hash_password("mesa test pass"))
        self.fixture = seed_executable_mesa(self.store)
        self.queue = RecordingRunQueue()
        self.client = self.connect(self.store)
        self.path = f"/api/scenarios/{self.fixture['scenario']['id']}/mesa/execution"
        self.params = {"case_id": self.fixture["case"]["id"], "variant_id": self.fixture["variant"]["id"]}
        self.payload = {**self.params, "range_start": "2026-10-20T00:00:00", "range_end": "2026-10-20T02:00:00",
                        "timezone": "America/Santiago", "resolution_hours": 1}
