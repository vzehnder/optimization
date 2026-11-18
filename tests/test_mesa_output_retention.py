"""MESA-MOD-009. Observable historical downloads and durable operational values."""
import os
import threading
import unittest
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path

from tests import test_mesa_production_outputs as production
from tests.mesa_production_fixture import request_output, finish_output
from tests.auth_test_helpers import post_json_with_csrf, login_json_with_csrf
from app.auth import hash_password
from app.persistence import AnalystStore


class ProductionRetentionTests(unittest.TestCase):
    setUp = production.ProductionOutputTests.setUp
    connect = production.ProductionOutputTests.connect
    mesa = production.ProductionOutputTests.mesa
    state = production.ProductionOutputTests.state
    activation = production.ProductionOutputTests.activation
    activate = production.ProductionOutputTests.activate
    consolidate = production.ProductionOutputTests.consolidate
    output = production.ProductionOutputTests.output

    def finish(self, variant, day, values):
        request = request_output(self.store, self.fixture, variant, f"2026-11-{day:02d}T00:00:00-03:00", values)
        path = finish_output(self.store, request, self.temp.name)
        return request[0], path

    def test_partial_overlap_retires_historical_download_and_keeps_current_days(self):
        variant = self.activate(resolution_hours=24)["production"]["variant_id"]
        first, path = self.finish(variant, 1, [11, 12, 13, 14, 15, 16, 17])
        self.consolidate(first)
        artifact = self.client.get(f"/api/runs/{first['id']}/artifacts").json()["artifacts"][0]
        self.assertEqual(self.client.get(artifact["download_url"]).status_code, 200)
        second, _ = self.finish(variant, 5, [25, 26, 27, 28, 29, 30])
        forgotten = path.parent / "previous-attempt" / "asset_dispatch.csv"
        forgotten.parent.mkdir()
        forgotten.write_bytes(path.read_bytes())
        report = path.parent / "plots" / "dispatch_report.html"
        report.parent.mkdir()
        report.write_text("<html>Despacho histórico 15, 16, 17</html>", encoding="utf8")
        self.consolidate(second)
        historical = self.client.get(artifact["download_url"])
        self.assertEqual(historical.status_code, 410)
        self.assertIn("reproduc", historical.text)
        self.assertFalse(path.exists())
        self.assertFalse(forgotten.exists())
        self.assertFalse(report.exists())
        self.assertEqual(self.client.get(f"/api/runs/{first['id']}/results").status_code, 410)
        result = self.output(range_start="2026-11-01T00:00:00-03:00", range_end="2026-11-11T00:00:00-03:00")
        discharge = next(s for s in result["series"] if s["signal_key"] == "bess_discharge_power_mw")
        self.assertEqual([p["value"] for p in discharge["points"]], [11, 12, 13, 14, 25, 26, 27, 28, 29, 30])
        self.assertEqual([p["run_id"] for p in discharge["points"]], [first["id"]] * 4 + [second["id"]] * 6)

    def test_forced_rebuild_skips_retired_run_even_if_an_old_file_returns(self):
        variant = self.activate(resolution_hours=24)["production"]["variant_id"]
        first, path = self.finish(variant, 1, [11])
        contents = path.read_bytes()
        dispatch = path.with_name("dispatch.csv")
        dispatch.write_text("timestamp,grid_import_mw,grid_export_mw,market_value_usd,battery_charge_mw,"
                            "battery_discharge_mw,battery_energy_mwh,price_usd_per_mwh\n"
                            "2026-11-01T03:00:00,0,11,110,0,11,2,10\n", encoding="utf8")
        summary = path.with_name("summary.json")
        summary.write_text('{"termination_status":"OPTIMAL"}', encoding="utf8")
        for kind, file, mime in (("dispatch_csv", dispatch, "text/csv"), ("summary_json", summary, "application/json")):
            self.store.register_run_artifact(run_id=first["id"], artifact_type=kind, path=str(file), display_name=file.name, media_type=mime)
        self.store.create_user(email="retention@example.local", display_name="Admin", role="admin",
                               password_hash=hash_password("retention test pass"))
        login_json_with_csrf(self.client, "retention@example.local", "retention test pass")
        admin = f"/api/admin/runs/{first['id']}"
        surfaces = ["dispatch_table", "asset_dispatch_table", "summary"]
        indexed = post_json_with_csrf(self.client, admin + "/rebuild-results?force=true")
        self.assertEqual(indexed.json()["rebuild"]["indexed"], surfaces, indexed.text)
        self.consolidate(first)
        second, _ = self.finish(variant, 1, [22])
        self.consolidate(second)
        cleanup = post_json_with_csrf(self.client, admin + "/cleanup-results")
        self.assertEqual(cleanup.json()["cleanup"]["kept"], dict.fromkeys(surfaces, "already absent"))
        self.assertFalse(any(p.exists() for p in (path, dispatch, summary)))
        path.write_bytes(contents)  # Simulate a storage restore from before retirement.
        rebuild = post_json_with_csrf(self.client, admin + "/rebuild-results?force=true")
        self.assertEqual(rebuild.status_code, 200, rebuild.text)
        self.assertEqual(rebuild.json()["rebuild"]["status"], "skipped")
        self.assertIn("retirados", rebuild.json()["rebuild"]["reason"])
        self.assertEqual(rebuild.json()["rebuild"]["indexed"], [])
        self.assertEqual(self.client.get(f"/api/runs/{first['id']}/artifacts").json()["artifacts"], [])
        series = f"/api/time-series/catalog/results/run:{first['id']}:dispatch:battery_discharge_mw"
        for endpoint in (series, series + "/preview"):
            response = self.client.get(endpoint, params={"from": "2026-11-01T03:00:00Z", "to": "2026-11-02T03:00:00Z"})
            self.assertEqual(response.status_code, 410, response.text)

    def test_retired_dispatch_is_excluded_from_comparisons_and_identified_on_direct_access(self):
        variant = self.activate(resolution_hours=24)["production"]["variant_id"]
        first, _ = self.finish(variant, 1, [11, 12])
        self.consolidate(first)
        second, _ = self.finish(variant, 2, [22])
        self.consolidate(second)
        params = {**self.params, "variant_id": variant}
        current = self.client.get(self.mesa + "/comparison", params={**params, "run_id": second["id"]})
        self.assertEqual(current.status_code, 200, current.text)
        self.assertEqual(current.json()["references"], [])
        for path, selection in (
            (self.mesa, {**params, "run_id": first["id"]}),
            (self.mesa + "/comparison", {**params, "run_id": second["id"], "reference_run_id": first["id"]}),
            ("/api/run-comparisons", {"baseline_run_id": first["id"], "candidate_run_id": second["id"]}),
            (f"/api/runs/{first['id']}/rule-compliance", {}),
        ):
            response = self.client.get(path, params=selection)
            self.assertEqual(response.status_code, 410, response.text)
            self.assertIn("reproduc", response.text)

    def test_existing_publication_keeps_its_download_and_retired_run_cannot_acquire_a_broken_one(self):
        variant = self.activate(resolution_hours=24)["production"]["variant_id"]
        protected, path = self.finish(variant, 1, [11])
        self.consolidate(protected)
        template = self.store.create_dashboard_template(project_id=self.fixture["project"]["id"], name="Entrega")
        payload = {"dashboard_template_id": template["id"], "public_title": "Entrega operativa",
                   "allowed_artifact_types": ["asset_dispatch_csv"]}
        def publish(run):
            return post_json_with_csrf(self.client, f"/api/runs/{run['id']}/publications", payload)
        created = publish(protected)
        self.assertEqual(created.status_code, 201, created.text)
        publication_id = created.json()["publication"]["id"]
        download = self.client.get(f"/api/runs/{protected['id']}/artifacts").json()["artifacts"][0]["download_url"]
        original = self.client.get(download).content
        for value in [22, 33]:
            run, _ = self.finish(variant, 1, [value])
            self.consolidate(run)
            if value == 22:
                unprotected = run
        state = self.consolidate(protected)
        self.assertEqual(state["retention_status"], "protected")
        self.assertIn(f"#{publication_id}", state["retention_detail"])
        self.assertEqual(self.client.get(download).content, original)
        self.assertTrue(path.is_file())
        rejected = publish(unprotected)
        self.assertGreaterEqual(rejected.status_code, 400, rejected.text)
        self.assertIn("retirados", rejected.text)
        from tests.test_iter6_client_publications import Iteration6ClientPublicationTests
        project_id = self.fixture["project"]["id"]
        viewer = self.store.create_user(email="viewer@example.local", display_name="Lector", role="external",
                                        password_hash=hash_password("portal test pass"))
        self.store.set_external_project_access(project_id=project_id, user_id=viewer["id"], portal_view=True,
                                               operate=False, updated_by="mesa@example.local")
        self.assertEqual(post_json_with_csrf(self.client, f"/api/publications/{publication_id}/publish").status_code, 200)
        Iteration6ClientPublicationTests.activate_portal(self, self.client, project_id)
        portal = self.connect(self.store)
        login_json_with_csrf(portal, viewer["email"], "portal test pass")
        detail = portal.get(f"/api/client/projects/{project_id}/publications/{publication_id}")
        self.assertEqual(detail.status_code, 200, detail.text)
        external = portal.get(detail.json()["downloads"][0]["download_url"])
        self.assertEqual(external.status_code, 200)
        self.assertEqual(external.content, original)

    def test_history_distinguishes_missing_output_interrupted_retirement_and_completed_retry(self):
        variant = self.activate(resolution_hours=24)["production"]["variant_id"]
        first, path = self.finish(variant, 1, [11, 12])
        self.consolidate(first)
        def history():
            response = self.client.get(self.mesa + "/history", params={**self.params, "variant_id": variant})
            self.assertEqual(response.status_code, 200, response.text)
            return next(r["production_history"] for r in response.json()["runs"] if r["id"] == first["id"])
        contents = path.read_bytes()
        path.unlink()
        self.assertEqual(history()["dispatch_status"], "unavailable")
        path.write_bytes(contents)
        obstruction = path.parent / "summary.json"
        obstruction.mkdir()  # A real failure of unlink after the dispatch has been removed.
        second, _ = self.finish(variant, 2, [22])
        self.consolidate(second)
        failed = history()
        self.assertEqual(failed["dispatch_status"], "removing")
        self.assertTrue(failed["retention_detail"])
        self.assertEqual(failed["current_intervals"], 1)
        self.assertEqual(self.client.get(f"/api/runs/{first['id']}/results").status_code, 409)
        obstruction.rmdir()
        self.consolidate(first)
        self.consolidate(first)
        recovered = history()
        self.assertEqual(recovered["dispatch_status"], "retired")
        self.assertEqual(recovered["retention_detail"], "")
        self.assertEqual(recovered["reproduction_status"], "ready")

    def test_shared_artifact_reference_keeps_the_file_downloadable_from_analysis(self):
        variant = self.activate(resolution_hours=24)["production"]["variant_id"]
        first, path = self.finish(variant, 1, [11, 12])
        self.consolidate(first)
        analysis, _ = self.finish(self.params["variant_id"], 1, [77])
        self.store.register_run_artifact(run_id=analysis["id"], artifact_type="asset_dispatch_csv",
            path=str(path), display_name="asset_dispatch.csv", media_type="text/csv")
        artifact = self.client.get(f"/api/runs/{analysis['id']}/artifacts").json()["artifacts"][0]
        original = self.client.get(artifact["download_url"])
        summary = path.with_name("summary.json")
        summary.write_text('{"termination_status":"OPTIMAL"}', encoding="utf8")
        second, _ = self.finish(variant, 2, [22])
        self.consolidate(second)
        response = self.client.get(artifact["download_url"])
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.content, original.content)
        state = self.consolidate(first)
        self.assertFalse(summary.exists(), "Solo el CSV compartido tiene una segunda referencia")
        self.assertEqual(state["retention_status"], "retired")
        self.assertIn(f"#{analysis['id']}", state["retention_detail"])

    def test_registered_custom_filename_and_worker_copy_are_both_retired(self):
        variant = self.activate(resolution_hours=24)["production"]["variant_id"]
        first, worker_copy = self.finish(variant, 1, [11])
        registered = Path(self.temp.name) / "despacho-produccion-1.csv"
        registered.write_bytes(worker_copy.read_bytes())
        self.store.register_run_artifact(run_id=first["id"], artifact_type="asset_dispatch_csv", path=str(registered),
                                         display_name="asset_dispatch.csv", media_type="text/csv")
        self.consolidate(first)
        second, _ = self.finish(variant, 1, [22])
        self.consolidate(second)
        self.assertEqual(self.consolidate(first)["retention_status"], "retired")
        self.assertFalse(registered.exists())
        self.assertFalse(worker_copy.exists())

    def test_concurrent_publication_and_retirement_never_create_a_broken_download(self):
        variant = self.activate(resolution_hours=24)["production"]["variant_id"]
        first, _ = self.finish(variant, 1, [11, 12])
        self.consolidate(first)
        second, _ = self.finish(variant, 2, [22])
        download = self.client.get(f"/api/runs/{first['id']}/artifacts").json()["artifacts"][0]["download_url"]
        template = self.store.create_dashboard_template(project_id=self.fixture["project"]["id"], name="Entrega concurrente")
        other = AnalystStore(self.database_url)
        self.addCleanup(other.close)
        client = self.connect(other)
        start = threading.Barrier(2)
        def publish():
            start.wait()
            return post_json_with_csrf(client, f"/api/runs/{first['id']}/publications", {
                "dashboard_template_id": template["id"], "public_title": "Entrega", "allowed_artifact_types": ["asset_dispatch_csv"]})
        with ThreadPoolExecutor(max_workers=1) as pool:
            publication = pool.submit(publish)
            start.wait()
            self.consolidate(second)
            response = publication.result()
        state = self.consolidate(first)
        if response.status_code == 201:
            self.assertEqual(state["retention_status"], "protected")
            self.assertEqual(client.get(download).status_code, 200)
        else:
            self.assertIn("retirad", response.text.lower())
            self.assertEqual(state["retention_status"], "retired")
            self.assertEqual(client.get(download).status_code, 410)

    def test_installing_policy_on_existing_production_keeps_old_run_and_analysis(self):
        variant = self.activate(resolution_hours=24)["production"]["variant_id"]
        older, old_path = self.finish(variant, 1, [11, 12])
        self.consolidate(older)
        analysis, analysis_path = self.finish(self.params["variant_id"], 1, [79])
        # Reopen the pre-policy schema with populated requests and intervals.
        with self.store._database_transaction():
            for column in ("retention_status", "retention_detail", "provenance_hash"):
                self.store.connection.execute(f"ALTER TABLE mesa_production_requests DROP COLUMN {column}")
            self.store.connection.execute("ALTER TABLE mesa_production_intervals DROP COLUMN values_hash")
            self.store.connection.execute("DELETE FROM schema_migrations WHERE name = 'mesa_production_retention_v1'")
        self.store = AnalystStore(self.database_url)
        self.addCleanup(self.store.close)
        self.client = self.connect(self.store)
        current, _ = self.finish(variant, 1, [21, 22])
        self.consolidate(current)
        self.assertEqual(self.consolidate(older)["retention_status"], "legacy")
        for run, expected in ((older, old_path), (analysis, analysis_path)):
            artifacts = self.client.get(f"/api/runs/{run['id']}/artifacts").json()["artifacts"]
            download = self.client.get(artifacts[0]["download_url"])
            self.assertEqual(download.status_code, 200)
            self.assertEqual(download.content, expected.read_bytes())

    def test_damaged_current_interval_or_snapshot_prevents_removal_until_repaired(self):
        variant = self.activate(resolution_hours=24)["production"]["variant_id"]
        first, path = self.finish(variant, 1, [11, 12])
        receipt = self.consolidate(first)
        with self.store._database_transaction():
            self.store.connection.execute("UPDATE mesa_production_requests SET snapshot_hash = 'broken' WHERE run_id = ?", (first["id"],))
        second, _ = self.finish(variant, 2, [22])
        self.consolidate(second)
        pending = self.consolidate(first)
        self.assertEqual(pending["retention_status"], "pending")
        self.assertIn("snapshot", pending["retention_detail"])
        self.assertTrue(path.is_file())
        with self.store._database_transaction():
            self.store.connection.execute("UPDATE mesa_production_requests SET snapshot_hash = ? WHERE run_id = ?",
                                          (receipt["snapshot_hash"], first["id"]))
            self.store.connection.execute("UPDATE mesa_production_intervals SET values_json = '[]' WHERE run_id = ?", (first["id"],))
        blocked = self.consolidate(first)
        self.assertEqual(blocked["retention_status"], "pending")
        self.assertIn("valores vigentes", blocked["retention_detail"])
        self.assertTrue(path.is_file())


@unittest.skipUnless(os.environ.get("MESA_POSTGRES_TEST_URL"), "MESA_POSTGRES_TEST_URL is not configured")
class ProductionRetentionPostgresTests(ProductionRetentionTests):
    setUp = production.ProductionOutputPostgresTests.setUp


class HydraulicOutputRetentionTests(unittest.TestCase):
    setUp = production.HydraulicProductionOutputTests.setUp
    connect = production.HydraulicProductionOutputTests.connect
    mesa = production.HydraulicProductionOutputTests.mesa
    state = production.HydraulicProductionOutputTests.state
    activation = production.HydraulicProductionOutputTests.activation
    activate = production.HydraulicProductionOutputTests.activate
    output = production.ProductionOutputTests.output
    consolidate = production.ProductionOutputTests.consolidate

    def test_native_hydraulic_summary_and_unregistered_dispatch_are_retired_with_the_original(self):
        from tests.mesa_hydraulic_fixture import seed_hydraulic_mesa_run
        variant = self.activate(timezone="UTC", grid_anchor="2026-10-20T00:00:00Z")["production"]["variant_id"]
        first = seed_hydraulic_mesa_run(self.store, self.fixture, self.temp.name, variant_id=variant)
        directory = Path(first["output_dir"])
        (directory / "dispatch.csv").write_text("timestamp,total_hydro_power_mw\n2026-10-20T00:00:00,3\n")
        self.consolidate(first)
        document = self.store.get_scenario_version(first["scenario_version_id"])["system_case_json"]
        document["time_series"] = document["time_series"][1:]
        second = seed_hydraulic_mesa_run(self.store, self.fixture, self.temp.name, document=document, volume=(7,),
                                         variant_id=variant)
        self.consolidate(second)
        self.assertEqual(self.consolidate(first)["retention_status"], "retired")
        for name in ("summary.json", "dispatch.csv", "asset_dispatch.csv"):
            self.assertFalse((directory / name).exists(), name)
        result = self.output(range_start="2026-10-20T00:00:00Z", range_end="2026-10-20T02:00:00Z")
        storage = next(s for s in result["series"] if s["signal_key"] == "hydro_storage_volume_hm3")
        self.assertEqual([(p["value"], p["run_id"]) for p in storage["points"]], [(9.8, first["id"]), (7, second["id"])])
