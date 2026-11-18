"""A published hydraulic rule follows the same production horizon and ledger."""
import unittest

from fastapi.testclient import TestClient
from app.main import create_app
from app.rule_worker import RuleWorker
from tests import test_mesa_schedules as scheduling
from tests.auth_test_helpers import post_json_with_csrf, put_json_with_csrf
from tests.mesa_hydraulic_execution_fixture import seed_executable_hydraulic_mesa
from tests.test_hydraulic_reach_rules import TrustedFixtureExecutor, LOCAL_CODE
from tests.test_reg001_rules import PAYLOAD
from tests import test_reg003_rules as hourly
from tests.test_reg002_rules import EngineBoundary


class ScheduledRuleTests(unittest.TestCase):
    seed_desk = scheduling.ProductionSchedulesTests.seed_desk
    connect = scheduling.ProductionSchedulesTests.connect
    mesa = scheduling.ProductionSchedulesTests.mesa
    state = scheduling.ProductionSchedulesTests.state
    activation = scheduling.ProductionSchedulesTests.activation
    activate = scheduling.ProductionSchedulesTests.activate
    admin = scheduling.ProductionSchedulesTests.admin
    dispatch = scheduling.ProductionSchedulesTests.dispatch
    preview = hourly.HourlyRuleApiTests.preview

    def test_pinned_rule_uses_production_states_and_registers_a_scheduled_request(self):
        scheduling.ProductionSchedulesTests.setUp(self)
        self.fixture = seed_executable_hydraulic_mesa(self.store)
        scenario = self.fixture["scenario"]["id"]
        self.params = {"case_id": self.fixture["case"]["id"], "variant_id": self.fixture["variant"]["id"]}
        self.path = f"/api/scenarios/{scenario}/mesa/execution"
        engine = EngineBoundary()
        engine.capabilities.append("affine_hydraulic.v1")
        self.client = self.enterContext(TestClient(create_app(store=self.store, auth_enabled=True,
            run_queue=self.queue, validation_service=engine, artifact_root=self.temp.name)))
        self.admin()
        base = put_json_with_csrf(self.client, self.mesa + f"/variants/{self.params['variant_id']}", {
            "case_id": self.params["case_id"], "expected_revision_id": self.state()["revision"]["id"],
            "base_scenario_version_id": self.fixture["version"]["id"], "parameters": {"objective": "energy"}})
        self.assertEqual(base.status_code, 200, base.text)
        production = self.activate(timezone="UTC", grid_anchor="2026-10-20T00:00:00Z")["production"]
        scope = {"scenario_id": scenario, "variant_id": production["variant_id"],
                 "range_start": "2026-10-20T00:00:00+00:00", "range_end": "2026-10-20T02:00:00+00:00"}
        context = self.client.get(f"/api/scenarios/{scenario}/hydraulic-reaches/reach/rule-context").json()
        root = f"/api/projects/{self.fixture['project']['id']}/linkable-objects/{context['object_id']}/rules"
        rule = post_json_with_csrf(self.client, root, {**PAYLOAD, "code": LOCAL_CODE, "scenario_id": scenario})
        self.assertEqual(rule.status_code, 201, rule.text)
        path = root + "/" + rule.json()["id"]
        publication = post_json_with_csrf(self.client, path + "/publications", {"expected_revision": 1}).json()
        with RuleWorker(self.store, TrustedFixtureExecutor()):
            job = self.preview(scope, path, publication)
            self.assertEqual(job["status"], "succeeded", job)
            applied = post_json_with_csrf(self.client, path + "/applications", {"job_id": job["id"], "reason": "Caudal máximo"})
            self.assertEqual(applied.status_code, 201, applied.text)
            created = post_json_with_csrf(self.client, self.mesa + "/production/schedules", {
                **self.settings, "next_run_at": scope["range_start"], "rolling_duration_hours": 1})
            self.assertEqual(created.status_code, 201, created.text)
            [tick] = self.dispatch(scope["range_start"])
        self.assertEqual(tick["status"], "queued", tick.get("error_message"))
        version = self.client.get(f"/api/scenario-versions/{tick['scenario_version_id']}").json()["scenario_version"]
        block = version["system_case_json"]["component_rules"]
        self.assertEqual(len(block["rows"]), 1)
        self.assertEqual(block["applications"][0]["publication_id"], publication["id"])
        self.assertEqual(version["generation_metadata"]["initial_states"][0]["effective"], 10)
        output = self.client.get(self.mesa + "/production/outputs", params={"case_id": self.params["case_id"],
            "range_start": scope["range_start"], "range_end": scope["range_end"]}).json()
        self.assertEqual([r["run_id"] for r in output["requests"]], [tick["run_id"]])
