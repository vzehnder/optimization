"""MESA-MOD-005: independent alternatives through the agreed HTTP seam (S2)."""
import unittest

from fastapi.testclient import TestClient

from tests.auth_test_helpers import post_json_with_csrf, login_json_with_csrf
from tests.mesa_execution_fixture import seed_executable_mesa
from app.auth import hash_password
from app.persistence import AnalystStore
from tests import test_mesa_modes as modes


class MesaAnalysisVariantsTests(unittest.TestCase):
    setUp = modes.MesaModesTests.setUp
    connect = modes.MesaModesTests.connect
    mesa = modes.MesaModesTests.mesa
    state = modes.MesaModesTests.state
    activation = modes.MesaModesTests.activation
    activate = modes.MesaModesTests.activate

    def clone(self, source_id, name="Sensibilidad", **changes):
        return post_json_with_csrf(self.client,
            self.mesa.removesuffix("/mesa") + f"/case/variants/{source_id}/clone",
            {"display_name": name, "expected_revision_id": self.state(source_id)["revision"]["id"], **changes})

    def layers(self, variant_id, kind="real"):
        target = f"{self.mesa}/inputs/{self.fixture['object']['id']}/load_demand_mw/{kind}-layers"
        response = self.client.get(target, params={**self.params, "variant_id": variant_id})
        self.assertEqual(response.status_code, 200, response.text)
        return target, response.json()

    def adjust(self, variant_id, value, kind="real"):
        target, layers = self.layers(variant_id, kind)
        saved = post_json_with_csrf(self.client, target, {**self.params, "variant_id": variant_id,
            "expected": layers["expected"], "unit": "MW", "confirm": True, "reason": "Sensibilidad manual",
            "changes": [{"start": layers["rows"][0]["start"], "end": layers["rows"][0]["end"], "value": value}]})
        self.assertEqual(saved.status_code, 201, saved.text)

    def test_copy_from_production_records_the_exact_origin_and_keeps_its_own_identity(self):
        production = self.activate()["production"]
        source = self.state(production["variant_id"])
        response = self.clone(production["variant_id"])
        self.assertEqual(response.status_code, 201, response.text)
        copied = self.state(response.json()["id"])
        self.assertNotEqual(copied["variant"]["id"], source["variant"]["id"])
        self.assertNotEqual(copied["revision"]["id"], source["revision"]["id"])
        self.assertEqual(copied["revision"]["configuration"].get("copy_origin"), {
            "variant_id": production["variant_id"], "revision_id": source["revision"]["id"]})
        desk = self.client.get(self.mesa, params={**self.params, "variant_id": copied["variant"]["id"]})
        self.assertEqual(desk.status_code, 200, desk.text)
        self.assertEqual(desk.json()["context"]["operating_mode"], "analysis")
        self.assertEqual(self.state(production["variant_id"]), source)

    def test_copy_rejects_a_source_changed_by_another_session_without_creating_an_alternative(self):
        production = self.activate()["production"]
        source_id = production["variant_id"]
        observed = self.state(source_id)["revision"]
        other_store = AnalystStore(self.database_url)
        self.addCleanup(other_store.close)
        other = self.connect(other_store)
        csrf = other.get("/api/auth/csrf").json()["csrf_token"]
        updated = other.put(self.mesa + f"/variants/{source_id}", headers={"X-CSRF-Token": csrf}, json={
            "case_id": self.params["case_id"], "expected_revision_id": observed["id"],
            "parameters": {"mip_rel_gap": 0.03}})
        self.assertEqual(updated.status_code, 200, updated.text)
        before = self.client.get(self.mesa + "/variants", params=self.params).json()
        rejected = self.clone(source_id, expected_revision_id=observed["id"])
        self.assertEqual(rejected.status_code, 409, rejected.text)
        self.assertEqual(self.client.get(self.mesa + "/variants", params=self.params).json(), before)
        accepted = self.clone(source_id)
        self.assertEqual(accepted.status_code, 201, accepted.text)
        copied = self.state(accepted.json()["id"])["revision"]["configuration"]
        self.assertEqual(copied["parameters"], {"mip_rel_gap": 0.03})
        self.assertEqual(copied["copy_origin"]["revision_id"], updated.json()["revision"]["id"])

    def test_alternatives_share_originals_but_keep_policies_adjustments_and_initial_states_independent(self):
        production_id = self.activate()["production"]["variant_id"]
        original = self.store.read_canonical_revision(self.fixture["receipt"]["revision_id"])
        forecast = self.store.publish_canonical_set_revision(
            project_id=self.fixture["project"]["id"], name="Demanda proyectada", data_class_key="forecast",
            timezone="America/Santiago", signals=[{"series_key": "forecast", "display_name": "Demanda proyectada",
                "semantic_type_key": "load_demand", "unit_key": "mw", "signal_role": "input", "aggregation": "mean"}],
            periods=original["periods"], values={"forecast": [7, 9]}, actor="forecast-loader")
        target = f"{self.mesa}/inputs/{self.fixture['object']['id']}/load_demand_mw/sources"
        params = {**self.params, "variant_id": production_id}
        sources = self.client.get(target, params=params).json()
        saved = post_json_with_csrf(self.client, target, {**params, "expected": sources["expected"],
            "policy": "projected_only", "real_signal_id": self.fixture["receipt"]["signal_ids"]["demand"],
            "projected_signal_id": forecast["signal_ids"]["forecast"], "confirm": True})
        self.assertEqual(saved.status_code, 201, saved.text)
        self.adjust(production_id, 8)
        self.adjust(production_id, 6, "projected")
        source = self.state(production_id)
        base_response = self.clone(production_id, "Base")
        self.assertEqual(base_response.status_code, 201, base_response.text)
        base_id = base_response.json()["id"]
        alternative = self.clone(base_id)
        self.assertEqual(alternative.status_code, 201, alternative.text)
        alternative_id = alternative.json()["id"]
        for variant_id in (base_id, alternative_id):
            selection = self.client.get(target, params={**params, "variant_id": variant_id}).json()
            self.assertEqual(selection["policy"], "projected_only")
            self.assertEqual(selection["projected"]["signal_id"], forecast["signal_ids"]["forecast"])
            for kind, expected in (("real", [8, 12]), ("projected", [6, 9])):
                copied = self.layers(variant_id, kind)[1]
                self.assertEqual([r["effective"] for r in copied["rows"]], expected)
                self.assertNotEqual(copied["manual_revision_id"], self.layers(production_id, kind)[1]["manual_revision_id"])
        self.adjust(alternative_id, 0)
        self.adjust(alternative_id, 5, "projected")
        other_store = AnalystStore(self.database_url)
        self.addCleanup(other_store.close)
        self.client = self.connect(other_store)
        self.assertEqual(self.state(production_id), source)
        self.assertEqual([r["effective"] for r in self.layers(base_id, "projected")[1]["rows"]], [6, 9])
        self.assertEqual([r["effective"] for r in self.layers(alternative_id, "projected")[1]["rows"]], [5, 9])
        self.assertEqual([r["original"] for r in self.layers(alternative_id)[1]["rows"]], [10, 12])
        prepared = post_json_with_csrf(self.client, self.path + "/preview", {**self.payload, "variant_id": alternative_id})
        self.assertEqual(prepared.status_code, 200, prepared.text)
        self.assertEqual(prepared.json()["initial_states"][0]["effective"], 4)
        missing = post_json_with_csrf(self.client, self.path + "/preview", {**self.payload, "variant_id": alternative_id,
            "range_start": "2026-10-21T00:00:00", "range_end": "2026-10-21T02:00:00"})
        self.assertEqual(missing.status_code, 400, missing.text)

    def test_copy_uses_the_valid_current_original_without_losing_saved_manual_values(self):
        production_id = self.activate()["production"]["variant_id"]
        self.adjust(production_id, 8)
        original = self.store.read_canonical_revision(self.fixture["receipt"]["revision_id"])
        self.store.publish_canonical_set_revision(project_id=self.fixture["project"]["id"],
            set_id=self.fixture["receipt"]["set_id"], name="Demanda medida", data_class_key="real",
            timezone="America/Santiago", signals=[{"series_key": "demand", "display_name": "Demanda medida",
                "semantic_type_key": "load_demand", "unit_key": "mw", "signal_role": "input", "aggregation": "mean"}],
            periods=original["periods"], values={"demand": [11, 14]}, actor="measurement-loader")
        response = self.clone(production_id)
        self.assertEqual(response.status_code, 201, response.text)
        copied = self.layers(response.json()["id"])[1]
        self.assertEqual([r["original"] for r in copied["rows"]], [11, 14])
        self.assertEqual([r["effective"] for r in copied["rows"]], [8, 14])

    def test_copied_initial_state_binding_resolves_its_own_start_and_manual_revision(self):
        production_id = self.activate()["production"]["variant_id"]
        params = {**self.params, "variant_id": production_id, "at": "2026-10-20T01:00:00-03:00"}
        state_source = self.store.publish_canonical_set_revision(
            project_id=self.fixture["project"]["id"], name="Energía observada", data_class_key="real",
            timezone="America/Santiago", signals=[{"series_key": "state", "display_name": "Energía observada",
                "semantic_type_key": "stored_energy", "unit_key": "mwh", "signal_role": "input", "aggregation": "last"}],
            periods=[{"timestamp_start": "2026-10-20T01:00:00-03:00", "timestamp_end": "2026-10-20T02:00:00-03:00", "duration_hours": 1}],
            values={"state": [6]}, actor="measurement-loader")
        target = self.mesa + "/initial-states"
        states = self.client.get(target, params=params).json()
        item = states["items"][0]
        bound = post_json_with_csrf(self.client, f"{target}/{item['object_id']}/{item['signal_key']}/source", {
            **params, "expected": states["expected"], "confirm": True,
            "signal_id": state_source["signal_ids"]["state"], "timestamp_convention": "period_start"})
        self.assertEqual(bound.status_code, 201, bound.text)
        copied = self.clone(production_id)
        self.assertEqual(copied.status_code, 201, copied.text)
        params["variant_id"] = copied.json()["id"]
        states = self.client.get(target, params=params).json()
        state = states["items"][0]
        self.assertEqual((state["original"], state["manual"], state["effective"]), (6, 4, 4))
        self.assertEqual(state["source"]["signal_id"], state_source["signal_ids"]["state"])
        removed = post_json_with_csrf(self.client, f"{target}/{item['object_id']}/{item['signal_key']}/manual", {
            **params, "expected": states["expected"], "confirm": True, "unit": "MWh", "value": None,
            "reason": "Usar lectura del nuevo inicio"})
        self.assertEqual(removed.status_code, 201, removed.text)
        prepared = post_json_with_csrf(self.client, self.path + "/preview", {
            **self.payload, "variant_id": params["variant_id"], "range_start": params["at"]})
        self.assertEqual(prepared.status_code, 200, prepared.text)
        self.assertEqual(prepared.json()["initial_states"][0]["effective"], 6)
        self.assertEqual(self.client.get(target, params={**params, "variant_id": production_id}).json()["items"][0]["effective"], 4)

    def test_copy_keeps_scenario_session_and_csrf_boundaries_without_creating_variants(self):
        production_id = self.activate()["production"]["variant_id"]
        payload = {"display_name": "No autorizada", "expected_revision_id": self.state(production_id)["revision"]["id"]}
        target = self.mesa.removesuffix("/mesa") + f"/case/variants/{production_id}/clone"
        before = self.client.get(self.mesa + "/variants", params=self.params).json()
        other = seed_executable_mesa(self.store, name="Escenario ajeno")
        foreign = post_json_with_csrf(self.client, f"/api/scenarios/{other['scenario']['id']}/case/variants/{production_id}/clone", payload)
        self.assertEqual(foreign.status_code, 404, foreign.text)
        self.assertEqual(self.client.post(target, json=payload).status_code, 403)
        anonymous = self.enterContext(TestClient(self.client.app))
        self.assertEqual(post_json_with_csrf(anonymous, target, payload).status_code, 401)
        self.store.create_user(email="external@example.local", display_name="Externo", role="external",
                               password_hash=hash_password("external pass"))
        login_json_with_csrf(anonymous, "external@example.local", "external pass")
        self.assertEqual(post_json_with_csrf(anonymous, target, payload).status_code, 404)
        self.assertEqual(self.client.get(self.mesa + "/variants", params=self.params).json(), before)
