import copy
import json
import subprocess
import tempfile
import unittest
from pathlib import Path

from fastapi.testclient import TestClient

from app.main import create_app
from app.persistence import AnalystStore
from app.runner import JuliaRunExecutor
from app.validation import ValidationResult


class StubValidationService:
    def __init__(self):
        self.validated_texts = []
        self.file_validation_count = 0

    def validate_text(self, candidate_text, *, allow_deferred_inflows=False):
        self.validated_texts.append(candidate_text)
        document = json.loads(candidate_text)
        return ValidationResult(
            ok=True,
            phase="julia",
            message="Validation succeeded",
            payload={
                "status": "ok",
                "schema_version": document["schema_version"],
                "case_name": document["case_name"],
                "hydraulic_network": {"nodes": 3, "reaches": 1, "plants": 1, "units": 1},
            },
            exit_code=0,
            raw_stdout='{"status":"ok"}\n',
            raw_stderr="",
        )

    def validate_file(self, candidate_path):
        self.file_validation_count += 1
        return ValidationResult(
            ok=True,
            phase="julia",
            message="Validation succeeded",
            payload={"status": "ok"},
            exit_code=0,
            raw_stdout='{"status":"ok"}\n',
            raw_stderr="",
        )


class SynchronousRunQueue:
    def __init__(self, executor):
        self.executor = executor

    def enqueue(self, run_id):
        self.executor.execute(run_id)

    def stop(self):
        pass


class HydraulicV3RunProcess:
    def __init__(self):
        self.completed_commands = []

    def __call__(self, command, **kwargs):
        self.completed_commands.append((command, kwargs))
        input_path = next(Path(item) for item in command if str(item).endswith("system_case.json"))
        system_case = json.loads(input_path.read_text(encoding="utf-8"))
        output_root = Path(command[command.index("--output-root") + 1])
        output_dir = output_root / "scenario_1_hydraulic_case" / "hydraulic-v3-run"
        output_dir.mkdir(parents=True)
        summary_path = output_dir / "summary.json"
        summary_path.write_text(
            json.dumps(
                {
                    "case_name": "scenario_1_hydraulic_case",
                    "schema_version": "bess_system_dispatch.v3",
                    "solver_name": "HiGHS",
                    "solver_status": "OPTIMAL",
                    "termination_status": "OPTIMAL",
                    "objective_value_usd": 120.0,
                    "hydraulic_v3_totals": {
                        "total_generation_mwh": 30.0,
                        "final_storage_hm3": 19.856,
                    },
                },
                sort_keys=True,
            )
            + "\n",
            encoding="utf-8",
        )
        (output_dir / "dispatch.csv").write_text(
            "timestamp,duration_hours,total_hydro_power_mw,total_hydro_turbine_flow_m3s,"
            "total_hydro_storage_hm3,total_hydro_reservoir_elevation_masl\n"
            "2026-01-01T00:00:00,1.0,30.0,40.0,19.856,719.808\n",
            encoding="utf-8",
        )
        (output_dir / "asset_dispatch.csv").write_text(
            "timestamp,duration_hours,asset_id,asset_type,hydro_power_mw,"
            "hydro_turbine_flow_m3s,hydro_storage_hm3,hydro_reservoir_elevation_masl\n"
            "2026-01-01T00:00:00,1.0,unit_1,hydraulic_unit,30.0,40.0,19.856,719.808\n",
            encoding="utf-8",
        )
        (output_dir / "system_case_resolved.json").write_text(
            json.dumps(system_case, sort_keys=True) + "\n",
            encoding="utf-8",
        )
        (output_dir / "model_metadata.json").write_text(
            json.dumps(
                {
                    "schema_version": "bess_system_dispatch.v3",
                    "hydraulic_nodes": ["reservoir_alpha", "junction_in", "junction_out"],
                    "hydraulic_units": ["unit_1"],
                },
                sort_keys=True,
            )
            + "\n",
            encoding="utf-8",
        )
        return subprocess.CompletedProcess(
            command,
            0,
            stdout=json.dumps(
                {
                    "case_name": "scenario_1_hydraulic_case",
                    "run_timestamp": "hydraulic-v3-run",
                    "output_dir": str(output_dir),
                    "summary_path": str(summary_path),
                    "termination_status": "OPTIMAL",
                }
            ),
            stderr="",
        )


class HydraulicDiagramApiTests(unittest.TestCase):
    def setUp(self):
        self.validation_service = StubValidationService()
        self.client = TestClient(
            create_app(
                validation_service=self.validation_service,
                database_url="sqlite:///:memory:",
            )
        )
        project = self.client.post("/api/projects", json={"name": "Hydro Project"}).json()
        self.scenario = self.client.post(
            f"/api/projects/{project['id']}/scenarios",
            json={"name": "Hydraulic base case"},
        ).json()

    def test_remove_and_restore_a_scenarios_hydraulic_component(self):
        path = f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram"
        initial = self.client.post(path).json()["diagram"]
        nodes = [{"component_type": "reservoir", "technical_key": "laguna", "display_name": "Laguna", "x": 10, "y": 20}]
        saved = self.client.put(path, json={"revision": initial["revision"], "nodes": nodes}).json()["diagram"]
        project_id = self.scenario["project_id"]
        other = self.client.post(f"/api/projects/{project_id}/scenarios", json={"name": "Otro caso"}).json()
        other_path = f"/api/scenarios/{other['id']}/hydraulic-diagram"
        other_diagram = self.client.post(other_path).json()["diagram"]
        self.assertEqual(self.client.delete(path, params={"revision": initial["revision"]}).status_code, 409)
        for _ in range(2):
            self.assertEqual(self.client.delete(path, params={"revision": saved["revision"]}).status_code, 204)
        self.assertEqual(self.client.get(path).status_code, 404)
        self.assertEqual(self.client.post(path).status_code, 404)
        self.assertEqual(self.client.put(path, json={"revision": saved["revision"], "nodes": []}).status_code, 404)
        self.assertEqual(self.client.get(other_path).json()["diagram"], other_diagram)

        restored = self.client.post(path, params={"reactivate": True}).json()["diagram"]
        self.assertEqual(restored["layout"]["id"], saved["layout"]["id"])
        self.assertEqual(restored["nodes"], saved["nodes"])
        self.assertNotEqual(restored["revision"], saved["revision"])
        self.assertEqual(self.client.put(path, json={"revision": saved["revision"], "nodes": []}).status_code, 409)
        self.assertEqual(self.client.delete(path, params={"revision": saved["revision"]}).status_code, 409)

    def test_minimal_hydraulic_diagram_can_be_saved_reloaded_and_rejects_stale_revision(self):
        create_response = self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram"
        )

        self.assertEqual(create_response.status_code, 201)
        created = create_response.json()["diagram"]
        self.assertEqual(created["scenario_id"], self.scenario["id"])
        self.assertEqual(created["nodes"], [])
        self.assertEqual(created["layout"]["layout_key"], "default")
        first_revision = created["revision"]

        save_response = self.client.put(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram",
            json={
                "revision": first_revision,
                "viewport": {"x": 10.0, "y": 20.0, "zoom": 0.85},
                "nodes": [
                    {
                        "component_type": "reservoir",
                        "technical_key": "reservoir_alpha",
                        "display_name": "Reservoir Alpha",
                        "x": 120.0,
                        "y": 80.0,
                    },
                    {
                        "component_type": "junction",
                        "technical_key": "junction_a",
                        "display_name": "Junction A",
                        "x": 300.0,
                        "y": 110.0,
                    },
                    {
                        "component_type": "plant",
                        "technical_key": "plant_laja",
                        "display_name": "Plant Laja",
                        "x": 480.0,
                        "y": 140.0,
                    },
                ],
            },
        )

        self.assertEqual(save_response.status_code, 200)
        saved = save_response.json()["diagram"]
        self.assertNotEqual(saved["revision"], first_revision)
        self.assertEqual(saved["layout"]["viewport"], {"x": 10.0, "y": 20.0, "zoom": 0.85})
        self.assertEqual(
            [(node["component_type"], node["technical_key"], node["display_name"]) for node in saved["nodes"]],
            [
                ("reservoir", "reservoir_alpha", "Reservoir Alpha"),
                ("junction", "junction_a", "Junction A"),
                ("plant", "plant_laja", "Plant Laja"),
            ],
        )

        reload_response = self.client.get(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram"
        )
        self.assertEqual(reload_response.status_code, 200)
        reloaded = reload_response.json()["diagram"]
        self.assertEqual(reloaded["revision"], saved["revision"])
        self.assertEqual(reloaded["nodes"], saved["nodes"])

        stale_response = self.client.put(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram",
            json={"revision": first_revision, "nodes": saved["nodes"]},
        )
        self.assertEqual(stale_response.status_code, 409)
        self.assertIn("stale hydraulic diagram revision", stale_response.json()["detail"])

    def test_directed_reaches_can_be_saved_reloaded_and_validated(self):
        created = self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram"
        ).json()["diagram"]

        save_response = self.client.put(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram",
            json={
                "revision": created["revision"],
                "nodes": [
                    {
                        "component_type": "junction",
                        "technical_key": "junction_up",
                        "display_name": "Junction Up",
                        "x": 120.0,
                        "y": 80.0,
                    },
                    {
                        "component_type": "junction",
                        "technical_key": "junction_a",
                        "display_name": "Junction A",
                        "x": 300.0,
                        "y": 110.0,
                    },
                ],
                "reaches": [
                    {
                        "technical_key": "reach_alpha_junction",
                        "display_name": "Alpha to Junction",
                        "from_node_key": "junction_up",
                        "to_node_key": "junction_a",
                        "reach_type": "river",
                    }
                ],
            },
        )

        self.assertEqual(save_response.status_code, 200)
        saved = save_response.json()["diagram"]
        self.assertEqual(
            [
                (
                    reach["technical_key"],
                    reach["from_node_key"],
                    reach["to_node_key"],
                    reach["reach_type"],
                    reach["entity_type"],
                )
                for reach in saved["reaches"]
            ],
            [
                (
                    "reach_alpha_junction",
                    "junction_up",
                    "junction_a",
                    "river",
                    "case_hydraulic_reach",
                )
            ],
        )

        reloaded = self.client.get(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram"
        ).json()["diagram"]
        self.assertEqual(reloaded["reaches"], saved["reaches"])

        validation_response = self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram/validate"
        )
        self.assertEqual(validation_response.status_code, 200)
        validation = validation_response.json()["validation"]
        self.assertTrue(validation["ok"])
        self.assertEqual(validation["errors"], [])

    def test_reach_and_plant_link_anchors_round_trip(self):
        created = self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram"
        ).json()["diagram"]

        save_response = self.client.put(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram",
            json={
                "revision": created["revision"],
                "nodes": [
                    {
                        "component_type": "junction",
                        "technical_key": "junction_up",
                        "display_name": "Junction Up",
                        "x": 120.0,
                        "y": 80.0,
                    },
                    {
                        "component_type": "junction",
                        "technical_key": "junction_a",
                        "display_name": "Junction A",
                        "x": 300.0,
                        "y": 110.0,
                    },
                    {
                        "component_type": "plant",
                        "technical_key": "plant_laja",
                        "display_name": "Plant Laja",
                        "x": 480.0,
                        "y": 180.0,
                        "units": [
                            {
                                "technical_key": "unit_1",
                                "display_name": "Unit 1",
                                "intake_node_key": "junction_a",
                            }
                        ],
                        "link_anchors": {
                            "in:junction_a": {"from": 0.25, "to": 0.75}
                        },
                    },
                ],
                "reaches": [
                    {
                        "technical_key": "reach_up_a",
                        "display_name": "Up to A",
                        "from_node_key": "junction_up",
                        "to_node_key": "junction_a",
                        "reach_type": "river",
                        "from_anchor": 0.2,
                        "to_anchor": 0.8,
                    }
                ],
            },
        )

        self.assertEqual(save_response.status_code, 200)
        saved = save_response.json()["diagram"]
        saved_reach = saved["reaches"][0]
        self.assertEqual(saved_reach["from_anchor"], 0.2)
        self.assertEqual(saved_reach["to_anchor"], 0.8)
        saved_plant = next(
            node for node in saved["nodes"] if node["technical_key"] == "plant_laja"
        )
        self.assertEqual(
            saved_plant["link_anchors"],
            {"in:junction_a": {"from": 0.25, "to": 0.75}},
        )

        reloaded = self.client.get(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram"
        ).json()["diagram"]
        self.assertEqual(reloaded["reaches"], saved["reaches"])
        self.assertEqual(reloaded["nodes"], saved["nodes"])

    def test_directed_reach_validation_identifies_missing_inactive_and_bad_type_errors(self):
        created = self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram"
        ).json()["diagram"]

        invalid_type_response = self.client.put(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram",
            json={
                "revision": created["revision"],
                "nodes": [
                    {
                        "component_type": "junction",
                        "technical_key": "junction_up",
                        "display_name": "Junction Up",
                        "x": 120.0,
                        "y": 80.0,
                    },
                    {
                        "component_type": "junction",
                        "technical_key": "junction_a",
                        "display_name": "Junction A",
                        "x": 300.0,
                        "y": 110.0,
                    },
                ],
                "reaches": [
                    {
                        "technical_key": "bad_reach",
                        "display_name": "Bad Reach",
                        "from_node_key": "junction_up",
                        "to_node_key": "junction_a",
                        "reach_type": "siphon",
                    }
                ],
            },
        )
        self.assertEqual(invalid_type_response.status_code, 400)
        self.assertIn("unsupported hydraulic reach type", invalid_type_response.json()["detail"])

        missing_endpoint_response = self.client.put(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram",
            json={
                "revision": created["revision"],
                "nodes": [
                    {
                        "component_type": "junction",
                        "technical_key": "junction_up",
                        "display_name": "Junction Up",
                        "x": 120.0,
                        "y": 80.0,
                    },
                    {
                        "component_type": "junction",
                        "technical_key": "junction_a",
                        "display_name": "Junction A",
                        "x": 300.0,
                        "y": 110.0,
                    },
                ],
                "reaches": [
                    {
                        "technical_key": "reach_missing",
                        "display_name": "Missing endpoint",
                        "from_node_key": "junction_up",
                        "to_node_key": "junction_missing",
                        "reach_type": "canal",
                    }
                ],
            },
        )
        self.assertEqual(missing_endpoint_response.status_code, 400)
        self.assertIn("hydraulic reach endpoint not found", missing_endpoint_response.json()["detail"])

        first_save_response = self.client.put(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram",
            json={
                "revision": created["revision"],
                "nodes": [
                    {
                        "component_type": "junction",
                        "technical_key": "junction_up",
                        "display_name": "Junction Up",
                        "x": 120.0,
                        "y": 80.0,
                    },
                    {
                        "component_type": "junction",
                        "technical_key": "junction_a",
                        "display_name": "Junction A",
                        "x": 300.0,
                        "y": 110.0,
                    },
                ],
                "reaches": [
                    {
                        "technical_key": "reach_missing",
                        "display_name": "Missing endpoint",
                        "from_node_key": "junction_up",
                        "to_node_key": "junction_a",
                        "reach_type": "canal",
                    }
                ],
            },
        )
        self.assertEqual(first_save_response.status_code, 200)

        save_response = self.client.put(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram",
            json={
                "revision": first_save_response.json()["diagram"]["revision"],
                "nodes": [
                    {
                        "component_type": "junction",
                        "technical_key": "junction_up",
                        "display_name": "Junction Up",
                        "x": 120.0,
                        "y": 80.0,
                    }
                ],
                "reaches": [
                    {
                        "technical_key": "reach_missing",
                        "display_name": "Missing endpoint",
                        "from_node_key": "junction_up",
                        "to_node_key": "junction_a",
                        "reach_type": "canal",
                    }
                ],
            },
        )
        self.assertEqual(save_response.status_code, 200)

        validation_response = self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram/validate"
        )
        self.assertEqual(validation_response.status_code, 200)
        validation = validation_response.json()["validation"]
        self.assertFalse(validation["ok"])
        self.assertEqual(validation["warnings"], [])
        self.assertEqual(
            [
                (
                    error["code"],
                    error["entity_type"],
                    error["entity_id"],
                    error["technical_key"],
                )
                for error in validation["errors"]
            ],
            [
                (
                    "inactive_or_missing_endpoint",
                    "case_hydraulic_reach",
                    save_response.json()["diagram"]["reaches"][0]["entity_id"],
                    "reach_missing",
                )
            ],
        )

    def _min_flow_series(self, *values, version_label="v1"):
        return {
            "version_label": version_label,
            "points": [
                {
                    "timestamp": f"2026-01-01T{index:02d}:00:00",
                    "duration_hours": 1.0,
                    "value_m3s": float(value),
                }
                for index, value in enumerate(values)
            ],
        }

    def _save_reach_with_controls(self, **reach_overrides):
        created = self._create_diagram()
        reach = {
            "technical_key": "reach_alpha_junction",
            "display_name": "Alpha to Junction",
            "from_node_key": "junction_up",
            "to_node_key": "junction_a",
            "reach_type": "river",
        }
        reach.update(reach_overrides)
        return self.client.put(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram",
            json={
                "revision": created["revision"],
                "nodes": [
                    {
                        "component_type": "junction",
                        "technical_key": "junction_up",
                        "display_name": "Junction Up",
                        "x": 120.0,
                        "y": 80.0,
                    },
                    {
                        "component_type": "junction",
                        "technical_key": "junction_a",
                        "display_name": "Junction A",
                        "x": 300.0,
                        "y": 110.0,
                    },
                ],
                "reaches": [reach],
            },
        )

    def test_reach_minimum_flow_and_spill_penalty_persist_and_reload(self):
        response = self._save_reach_with_controls(
            reach_type="spillway",
            flow_min_m3s=3.5,
            spill_penalty_usd_per_hm3=150.0,
        )
        self.assertEqual(response.status_code, 200)
        reach = response.json()["diagram"]["reaches"][0]
        self.assertEqual(reach["flow_min_m3s"], 3.5)
        self.assertEqual(reach["spill_penalty_usd_per_hm3"], 150.0)
        self.assertIsNone(reach["minimum_flow_series"])

        reloaded = self.client.get(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram"
        ).json()["diagram"]
        self.assertEqual(reloaded["reaches"][0], reach)

    def test_reach_minimum_flow_series_persists_and_reloads(self):
        response = self._save_reach_with_controls(
            minimum_flow_series=self._min_flow_series(2.0, 4.0)
        )
        self.assertEqual(response.status_code, 200)
        reach = response.json()["diagram"]["reaches"][0]
        series = reach["minimum_flow_series"]
        self.assertEqual(series["version_number"], 1)
        self.assertEqual(
            series["points"],
            [
                {"timestamp": "2026-01-01T00:00:00", "duration_hours": 1.0, "value_m3s": 2.0},
                {"timestamp": "2026-01-01T01:00:00", "duration_hours": 1.0, "value_m3s": 4.0},
            ],
        )
        self.assertEqual(len(reach["available_minimum_flow_series"]), 1)

        reloaded = self.client.get(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram"
        ).json()["diagram"]
        self.assertEqual(reloaded["reaches"][0], reach)

    def test_reach_v3_preview_includes_scalar_minimum_flow_and_spill_penalty(self):
        self._save_complete_v3_diagram(
            reach_overrides={"flow_min_m3s": 6.0}
        )
        preview = self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram/v3-preview"
        ).json()
        reach = preview["validation"]["system_case"]["hydraulic_network"]["reaches"][0]
        self.assertEqual(reach["flow_min_m3s"], 6.0)
        self.assertIsNone(reach["spill_penalty_usd_per_hm3"])

    def test_reach_v3_preview_resolves_minimum_flow_series_into_time_series(self):
        self._save_complete_v3_diagram(
            reach_overrides={
                "minimum_flow_series": self._min_flow_series(7.0, 9.0)
            }
        )
        preview = self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram/v3-preview"
        ).json()
        system_case = preview["validation"]["system_case"]
        periods = system_case["time_series"]
        self.assertEqual(
            [period["minimum_flow_m3s"]["reach_reservoir_intake"] for period in periods],
            [7.0, 9.0],
        )

    def test_deferred_inflow_preserves_the_horizon_of_a_bound_reach(self):
        self._save_complete_v3_diagram(defer_inflow=True,
            reach_overrides={"minimum_flow_series": self._min_flow_series(7.0, 9.0)})
        path = f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram/v3-preview"
        periods = self.client.post(path).json()["validation"]["system_case"]["time_series"]
        self.assertEqual([p["minimum_flow_m3s"] for p in periods],
                         [{"reach_reservoir_intake": 7.0}, {"reach_reservoir_intake": 9.0}])
        self.assertEqual([p["natural_inflow_m3s"] for p in periods], [{}, {}])

    def test_validation_rejects_negative_minimum_flow_and_spill_penalty(self):
        save = self._save_reach_with_controls(
            reach_type="spillway",
            flow_min_m3s=-1.0,
            spill_penalty_usd_per_hm3=-2.0,
        )
        self.assertEqual(save.status_code, 200)
        validation = self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram/validate"
        ).json()["validation"]
        self.assertFalse(validation["ok"])
        codes = {error["code"] for error in validation["errors"]}
        self.assertIn("negative_minimum_flow", codes)
        self.assertIn("negative_spill_penalty", codes)

    def test_validation_rejects_spill_penalty_on_non_spillway_reach(self):
        save = self._save_reach_with_controls(
            reach_type="river",
            spill_penalty_usd_per_hm3=10.0,
        )
        self.assertEqual(save.status_code, 200)
        validation = self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram/validate"
        ).json()["validation"]
        self.assertFalse(validation["ok"])
        codes = {error["code"] for error in validation["errors"]}
        self.assertIn("spill_penalty_requires_spillway", codes)

    def test_validation_rejects_minimum_flow_series_horizon_mismatch(self):
        diagram = self._save_complete_v3_diagram(
            reach_overrides={
                "minimum_flow_series": self._min_flow_series(7.0, 9.0, 11.0)
            }
        )
        del diagram
        validation = self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram/validate"
        ).json()["validation"]
        self.assertFalse(validation["ok"])
        codes = {error["code"] for error in validation["errors"]}
        self.assertIn("minimum_flow_horizon_mismatch", codes)

    def _create_diagram(self):
        return self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram"
        ).json()["diagram"]

    def _save(self, revision, *, reservoir=None, curve=None, inflow=None):
        node = {
            "component_type": "reservoir",
            "technical_key": "reservoir_alpha",
            "display_name": "Reservoir Alpha",
            "x": 120.0,
            "y": 80.0,
        }
        if reservoir is not None:
            node["reservoir"] = reservoir
        if curve is not None:
            node["storage_elevation_curve"] = curve
        if inflow is not None:
            node["natural_inflow_series"] = inflow
        return self.client.put(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram",
            json={"revision": revision, "nodes": [node]},
        )

    def _reservoir_node(self, diagram):
        return next(
            node for node in diagram["nodes"] if node["component_type"] == "reservoir"
        )

    def test_reservoir_parameters_and_storage_elevation_curve_persist_and_reload(self):
        created = self._create_diagram()
        reservoir = {
            "storage_min_hm3": 5.0,
            "storage_max_hm3": 50.0,
            "initial_storage_hm3": 20.0,
            "terminal_condition": "equal_initial",
            "terminal_water_value_usd_per_hm3": 12.5,
        }
        curve = {
            "version_label": "v1",
            "points": [
                {"x_value": 5.0, "y_value": 700.0},
                {"x_value": 50.0, "y_value": 760.0},
            ],
        }
        response = self._save(created["revision"], reservoir=reservoir, curve=curve)
        self.assertEqual(response.status_code, 200)
        node = self._reservoir_node(response.json()["diagram"])
        self.assertEqual(node["reservoir"]["storage_min_hm3"], 5.0)
        self.assertEqual(node["reservoir"]["storage_max_hm3"], 50.0)
        self.assertEqual(node["reservoir"]["initial_storage_hm3"], 20.0)
        self.assertEqual(node["reservoir"]["terminal_condition"], "equal_initial")
        self.assertIsNone(node["reservoir"]["terminal_storage_min_hm3"])
        self.assertEqual(node["reservoir"]["terminal_water_value_usd_per_hm3"], 12.5)
        self.assertEqual(node["storage_elevation_curve"]["version_number"], 1)
        self.assertEqual(node["storage_elevation_curve"]["version_label"], "v1")
        self.assertEqual(
            node["storage_elevation_curve"]["points"],
            [
                {"x_value": 5.0, "y_value": 700.0},
                {"x_value": 50.0, "y_value": 760.0},
            ],
        )
        self.assertEqual(len(node["available_curves"]), 1)
        first_curve_set_id = node["storage_elevation_curve"]["curve_set_id"]

        reloaded = self.client.get(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram"
        ).json()["diagram"]
        self.assertEqual(self._reservoir_node(reloaded), node)

        # Editing points to a new shape creates a new version.
        edited_curve = {
            "version_label": "v2",
            "points": [
                {"x_value": 5.0, "y_value": 705.0},
                {"x_value": 50.0, "y_value": 765.0},
            ],
        }
        edited = self._save(
            reloaded["revision"], reservoir=reservoir, curve=edited_curve
        )
        edited_node = self._reservoir_node(edited.json()["diagram"])
        self.assertEqual(edited_node["storage_elevation_curve"]["version_number"], 2)
        self.assertNotEqual(
            edited_node["storage_elevation_curve"]["curve_set_id"], first_curve_set_id
        )
        self.assertEqual(len(edited_node["available_curves"]), 2)

        # Selecting an existing version by id reuses it without a new version.
        selected = self._save(
            edited.json()["diagram"]["revision"],
            reservoir=reservoir,
            curve={"curve_set_id": first_curve_set_id},
        )
        selected_node = self._reservoir_node(selected.json()["diagram"])
        self.assertEqual(
            selected_node["storage_elevation_curve"]["curve_set_id"], first_curve_set_id
        )
        self.assertEqual(selected_node["storage_elevation_curve"]["version_number"], 1)
        self.assertEqual(len(selected_node["available_curves"]), 2)

    def _inflow_series(self, *values, version_label="v1"):
        return {
            "version_label": version_label,
            "points": [
                {
                    "timestamp": f"2026-01-01T{index:02d}:00:00",
                    "duration_hours": 1.0,
                    "value_m3s": float(value),
                }
                for index, value in enumerate(values)
            ],
        }

    def _save_reservoir_with_inflow(self, revision, series):
        node = {
            "component_type": "reservoir",
            "technical_key": "reservoir_alpha",
            "display_name": "Reservoir Alpha",
            "x": 120.0,
            "y": 80.0,
            "reservoir": {
                "storage_min_hm3": 5.0,
                "storage_max_hm3": 50.0,
                "initial_storage_hm3": 20.0,
                "terminal_condition": "none",
                "terminal_water_value_usd_per_hm3": 0.0,
            },
            "storage_elevation_curve": {
                "version_label": "v1",
                "points": [
                    {"x_value": 5.0, "y_value": 700.0},
                    {"x_value": 50.0, "y_value": 760.0},
                ],
            },
            "natural_inflow_series": series,
        }
        return self.client.put(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram",
            json={"revision": revision, "nodes": [node]},
        )

    def test_natural_inflow_series_binds_to_node_persists_and_reloads(self):
        created = self._create_diagram()
        response = self._save_reservoir_with_inflow(
            created["revision"], self._inflow_series(5.0, 6.0)
        )
        self.assertEqual(response.status_code, 200)
        node = self._reservoir_node(response.json()["diagram"])
        series = node["natural_inflow_series"]
        self.assertEqual(series["version_number"], 1)
        self.assertEqual(series["version_label"], "v1")
        self.assertEqual(
            series["points"],
            [
                {"timestamp": "2026-01-01T00:00:00", "duration_hours": 1.0, "value_m3s": 5.0},
                {"timestamp": "2026-01-01T01:00:00", "duration_hours": 1.0, "value_m3s": 6.0},
            ],
        )
        self.assertEqual(len(node["available_inflow_series"]), 1)

        reloaded = self.client.get(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram"
        ).json()["diagram"]
        self.assertEqual(self._reservoir_node(reloaded), node)

    def test_validation_requires_reservoir_parameters_and_curve(self):
        created = self._create_diagram()
        save_response = self._save(created["revision"])
        self.assertEqual(save_response.status_code, 200)

        validation = self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram/validate"
        ).json()["validation"]
        self.assertFalse(validation["ok"])
        codes = {error["code"] for error in validation["errors"]}
        self.assertIn("missing_reservoir_parameters", codes)
        self.assertIn("missing_storage_elevation_curve", codes)
        for error in validation["errors"]:
            if error["code"] in {
                "missing_reservoir_parameters",
                "missing_storage_elevation_curve",
            }:
                self.assertEqual(error["entity_type"], "case_hydraulic_node")
                self.assertEqual(error["technical_key"], "reservoir_alpha")

    def test_saving_curve_refreshes_topology_errors_on_save_and_reload(self):
        path = f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram"
        initial = self._create_diagram()
        incomplete = self._save(initial["revision"]).json()["diagram"]
        validation = self.client.post(path + "/validate").json()["validation"]
        self.assertIn(
            "missing_storage_elevation_curve", {error["code"] for error in validation["errors"]}
        )

        saved = self._save_reservoir_with_inflow(incomplete["revision"], None).json()["diagram"]
        self.assertEqual(self._reservoir_node(saved)["storage_elevation_curve"]["version_label"], "v1")
        for diagram in (saved, self.client.get(path).json()["diagram"]):
            self.assertEqual(diagram["validation"]["revision"], saved["revision"])
            self.assertTrue(diagram["validation"]["ok"], diagram["validation"])
            self.assertEqual(diagram["validation"]["errors"], [])

        # Reports saved before validation tracked revisions can still be present on first load.
        legacy_report = {key: validation[key] for key in ("ok", "errors", "warnings", "summary")}
        connection = self.client.app.state.analyst_store.connection
        connection.execute(
            "UPDATE optimization_cases SET validation_payload_json = ? WHERE id = ?",
            (json.dumps(legacy_report), saved["optimization_case"]["id"]),
        )
        connection.commit()
        self.assertEqual(self.client.get(path).json()["diagram"]["validation"], saved["validation"])

        # Current-revision reports from the former inline-inflow rule also need a refresh.
        legacy_report.update(kind="hydraulic_topology", revision=saved["revision"],
                             errors=[{"code": "missing_natural_inflow_series"}])
        connection.execute(
            "UPDATE optimization_cases SET validation_payload_json = ? WHERE id = ?",
            (json.dumps(legacy_report), saved["optimization_case"]["id"]),
        )
        connection.commit()
        self.assertEqual(self.client.get(path).json()["diagram"]["validation"], saved["validation"])

    def test_validation_rejects_bad_curve_and_terminal_settings(self):
        created = self._create_diagram()
        bad_reservoir = {
            "storage_min_hm3": 1.0,
            "storage_max_hm3": 200.0,
            "initial_storage_hm3": 20.0,
            "terminal_condition": "min_terminal",
            "terminal_water_value_usd_per_hm3": 0.0,
        }
        bad_curve = {
            "version_label": "bad",
            "points": [
                {"x_value": 50.0, "y_value": 760.0},
                {"x_value": 5.0, "y_value": 700.0},
            ],
        }
        save_response = self._save(
            created["revision"], reservoir=bad_reservoir, curve=bad_curve
        )
        self.assertEqual(save_response.status_code, 200)

        validation = self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram/validate"
        ).json()["validation"]
        self.assertFalse(validation["ok"])
        codes = {error["code"] for error in validation["errors"]}
        self.assertIn("non_increasing_storage_points", codes)
        self.assertIn("storage_bounds_outside_curve_domain", codes)
        self.assertIn("invalid_terminal_settings", codes)

    def _plant_node(self, diagram):
        return next(
            node for node in diagram["nodes"] if node["component_type"] == "plant"
        )

    def _save_plant(self, revision, *, plant=None, units=None, extra_nodes=None):
        nodes = list(extra_nodes or [])
        plant_node = {
            "component_type": "plant",
            "technical_key": "plant_laja",
            "display_name": "Plant Laja",
            "x": 480.0,
            "y": 140.0,
        }
        if plant is not None:
            plant_node["plant"] = plant
        if units is not None:
            plant_node["units"] = units
        nodes.append(plant_node)
        return self.client.put(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram",
            json={"revision": revision, "nodes": nodes},
        )

    def _intake_discharge_nodes(self):
        return [
            {
                "component_type": "junction",
                "technical_key": "junction_in",
                "display_name": "Intake",
                "x": 120.0,
                "y": 80.0,
            },
            {
                "component_type": "junction",
                "technical_key": "junction_out",
                "display_name": "Tailrace",
                "x": 300.0,
                "y": 110.0,
            },
        ]

    def test_plant_units_and_flow_power_curve_persist_and_reload(self):
        created = self._create_diagram()
        unit = {
            "technical_key": "unit_1",
            "display_name": "Unit 1",
            "is_active": True,
            "intake_node_key": "junction_in",
            "discharge_node_key": "junction_out",
            "min_power_mw": 0.0,
            "max_power_mw": 30.0,
            "min_flow_m3s": 0.0,
            "max_flow_m3s": 40.0,
            "flow_power_curve": {
                "version_label": "v1",
                "points": [
                    {"x_value": 0.0, "y_value": 0.0},
                    {"x_value": 40.0, "y_value": 30.0},
                ],
            },
        }
        response = self._save_plant(
            created["revision"],
            plant={"non_modeled": False, "min_power_mw": None, "max_power_mw": 60.0},
            units=[unit],
            extra_nodes=self._intake_discharge_nodes(),
        )
        self.assertEqual(response.status_code, 200)
        node = self._plant_node(response.json()["diagram"])
        self.assertEqual(node["plant"]["non_modeled"], False)
        self.assertIsNone(node["plant"]["min_power_mw"])
        self.assertEqual(node["plant"]["max_power_mw"], 60.0)
        self.assertEqual(len(node["units"]), 1)
        saved_unit = node["units"][0]
        self.assertEqual(saved_unit["technical_key"], "unit_1")
        self.assertEqual(saved_unit["is_active"], True)
        self.assertEqual(saved_unit["intake_node_key"], "junction_in")
        self.assertEqual(saved_unit["discharge_node_key"], "junction_out")
        self.assertEqual(saved_unit["max_power_mw"], 30.0)
        self.assertEqual(saved_unit["max_flow_m3s"], 40.0)
        self.assertEqual(saved_unit["flow_power_curve"]["version_number"], 1)
        self.assertEqual(saved_unit["flow_power_curve"]["version_label"], "v1")
        self.assertEqual(
            saved_unit["flow_power_curve"]["points"],
            [
                {"x_value": 0.0, "y_value": 0.0},
                {"x_value": 40.0, "y_value": 30.0},
            ],
        )
        self.assertEqual(len(saved_unit["available_curves"]), 1)
        first_curve_set_id = saved_unit["flow_power_curve"]["curve_set_id"]

        reloaded = self.client.get(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram"
        ).json()["diagram"]
        self.assertEqual(self._plant_node(reloaded), node)

        # Editing curve points to a new shape creates a new version.
        edited_unit = dict(unit)
        edited_unit["flow_power_curve"] = {
            "version_label": "v2",
            "points": [
                {"x_value": 0.0, "y_value": 0.0},
                {"x_value": 40.0, "y_value": 28.0},
            ],
        }
        edited = self._save_plant(
            reloaded["revision"],
            plant={"non_modeled": False, "min_power_mw": None, "max_power_mw": 60.0},
            units=[edited_unit],
            extra_nodes=self._intake_discharge_nodes(),
        )
        edited_unit_out = self._plant_node(edited.json()["diagram"])["units"][0]
        self.assertEqual(edited_unit_out["flow_power_curve"]["version_number"], 2)
        self.assertNotEqual(
            edited_unit_out["flow_power_curve"]["curve_set_id"], first_curve_set_id
        )
        self.assertEqual(len(edited_unit_out["available_curves"]), 2)

        # Selecting an existing version by id reuses it without a new version.
        selected_unit = dict(unit)
        selected_unit["flow_power_curve"] = {"curve_set_id": first_curve_set_id}
        selected = self._save_plant(
            edited.json()["diagram"]["revision"],
            plant={"non_modeled": False, "min_power_mw": None, "max_power_mw": 60.0},
            units=[selected_unit],
            extra_nodes=self._intake_discharge_nodes(),
        )
        selected_unit_out = self._plant_node(selected.json()["diagram"])["units"][0]
        self.assertEqual(
            selected_unit_out["flow_power_curve"]["curve_set_id"], first_curve_set_id
        )
        self.assertEqual(selected_unit_out["flow_power_curve"]["version_number"], 1)
        self.assertEqual(len(selected_unit_out["available_curves"]), 2)

    def _valid_unit(self, **overrides):
        unit = {
            "technical_key": "unit_1",
            "display_name": "Unit 1",
            "is_active": True,
            "intake_node_key": "junction_in",
            "discharge_node_key": "junction_out",
            "min_power_mw": 0.0,
            "max_power_mw": 30.0,
            "min_flow_m3s": 0.0,
            "max_flow_m3s": 40.0,
            "flow_power_curve": {
                "version_label": "v1",
                "points": [
                    {"x_value": 0.0, "y_value": 0.0},
                    {"x_value": 40.0, "y_value": 30.0},
                ],
            },
        }
        unit.update(overrides)
        return unit

    def test_validation_requires_active_plant_to_have_units(self):
        created = self._create_diagram()
        save = self._save_plant(
            created["revision"],
            plant={"non_modeled": False},
            units=[],
        )
        self.assertEqual(save.status_code, 200)
        validation = self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram/validate"
        ).json()["validation"]
        self.assertFalse(validation["ok"])
        codes = {error["code"] for error in validation["errors"]}
        self.assertIn("plant_without_active_units", codes)
        plant_error = next(
            error
            for error in validation["errors"]
            if error["code"] == "plant_without_active_units"
        )
        self.assertEqual(plant_error["entity_type"], "case_hydraulic_plant")
        self.assertEqual(plant_error["technical_key"], "plant_laja")

    def test_validation_skips_non_modeled_plant_without_units(self):
        created = self._create_diagram()
        save = self._save_plant(
            created["revision"],
            plant={"non_modeled": True},
            units=[],
        )
        self.assertEqual(save.status_code, 200)
        validation = self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram/validate"
        ).json()["validation"]
        codes = {error["code"] for error in validation["errors"]}
        self.assertNotIn("plant_without_active_units", codes)

    def test_validation_rejects_bad_unit_nodes_and_flow_power_curve(self):
        created = self._create_diagram()
        equal_no_curve = self._valid_unit(
            intake_node_key="junction_in",
            discharge_node_key="junction_in",
            flow_power_curve=None,
        )
        save = self._save_plant(
            created["revision"],
            plant={"non_modeled": False},
            units=[equal_no_curve],
            extra_nodes=self._intake_discharge_nodes(),
        )
        self.assertEqual(save.status_code, 200)
        validation = self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram/validate"
        ).json()["validation"]
        self.assertFalse(validation["ok"])
        codes = {error["code"] for error in validation["errors"]}
        self.assertIn("inactive_or_equal_unit_nodes", codes)
        self.assertIn("missing_flow_power_curve", codes)
        for error in validation["errors"]:
            if error["code"] in {
                "inactive_or_equal_unit_nodes",
                "missing_flow_power_curve",
            }:
                self.assertEqual(error["entity_type"], "case_hydraulic_unit")
                self.assertEqual(error["technical_key"], "unit_1")

    def test_validation_rejects_invalid_flow_power_curve_shape(self):
        created = self._create_diagram()
        bad_curve_unit = self._valid_unit(
            flow_power_curve={
                "version_label": "bad",
                "points": [
                    {"x_value": 40.0, "y_value": 30.0},
                    {"x_value": 10.0, "y_value": 20.0},
                ],
            }
        )
        save = self._save_plant(
            created["revision"],
            plant={"non_modeled": False},
            units=[bad_curve_unit],
            extra_nodes=self._intake_discharge_nodes(),
        )
        self.assertEqual(save.status_code, 200)
        validation = self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram/validate"
        ).json()["validation"]
        codes = {error["code"] for error in validation["errors"]}
        self.assertIn("invalid_flow_power_curve", codes)

    def test_flow_power_selection_round_trips_and_only_exports_the_active_relation(self):
        self._save_complete_v3_diagram(unit_overrides={"power_per_flow_mw_per_m3s": 0.5})
        path = f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram"
        for mode in ("linear", "piecewise_linear", "linear"):
            diagram = self.client.get(path).json()["diagram"]
            unit = self._plant_node(diagram)["units"][0]
            unit["flow_power_mode"] = mode
            response = self.client.put(path, json={
                "revision": diagram["revision"], "nodes": diagram["nodes"], "reaches": diagram["reaches"],
            })
            self.assertEqual(response.status_code, 200, response.text)
            stored = self._plant_node(self.client.get(path).json()["diagram"])["units"][0]
            self.assertEqual(stored["flow_power_mode"], mode)
            self.assertEqual(stored["power_per_flow_mw_per_m3s"], 0.5)
            self.assertEqual(stored["flow_power_curve"]["points"], self._valid_unit()["flow_power_curve"]["points"])
            result = self.client.post(f"{path}/v3-preview")
            self.assertEqual(result.status_code, 200, result.text)
            network = result.json()["validation"]["system_case"]["hydraulic_network"]
            active = network["units"][0]
            has_curve = mode == "piecewise_linear"
            self.assertEqual("flow_power" in active["curves"], has_curve)
            self.assertEqual(any(c["curve_role"] == "flow_power" for c in network["curves"]), has_curve)
            if has_curve:
                self.assertNotIn("power_per_flow_mw_per_m3s", active)
            else:
                self.assertEqual(active["power_per_flow_mw_per_m3s"], 0.5)

    def test_linear_validation_checks_the_coefficient_and_allows_an_incomplete_inactive_curve(self):
        revision = self._create_diagram()["revision"]
        path = f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram"
        for coefficient in (None, -1, 0, 0.25):
            unit = self._valid_unit(flow_power_mode="linear", power_per_flow_mw_per_m3s=coefficient,
                                    flow_power_curve={"points": [{"x_value": 0, "y_value": 0}]})
            saved = self._save_plant(revision, units=[unit], extra_nodes=self._intake_discharge_nodes())
            self.assertEqual(saved.status_code, 200, saved.text)
            revision = saved.json()["diagram"]["revision"]
            errors = self.client.post(f"{path}/validate").json()["validation"]["errors"]
            expected = ["invalid_power_per_flow"] if coefficient is None or coefficient < 0 else []
            self.assertEqual([error["code"] for error in errors], expected)

    def test_validation_passes_for_complete_plant_with_unit(self):
        created = self._create_diagram()
        save = self._save_plant(
            created["revision"],
            plant={"non_modeled": False},
            units=[self._valid_unit()],
            extra_nodes=self._intake_discharge_nodes(),
        )
        self.assertEqual(save.status_code, 200)
        validation = self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram/validate"
        ).json()["validation"]
        self.assertTrue(validation["ok"])
        self.assertEqual(validation["errors"], [])

    def test_validation_passes_for_complete_reservoir(self):
        created = self._create_diagram()
        reservoir = {
            "storage_min_hm3": 5.0,
            "storage_max_hm3": 50.0,
            "initial_storage_hm3": 20.0,
            "terminal_condition": "min_terminal",
            "terminal_storage_min_hm3": 10.0,
            "terminal_water_value_usd_per_hm3": 8.0,
        }
        curve = {
            "version_label": "v1",
            "points": [
                {"x_value": 5.0, "y_value": 700.0},
                {"x_value": 25.0, "y_value": 730.0},
                {"x_value": 50.0, "y_value": 760.0},
            ],
        }
        save_response = self._save(
            created["revision"],
            reservoir=reservoir,
            curve=curve,
            inflow=self._inflow_series(5.0, 6.0),
        )
        self.assertEqual(save_response.status_code, 200)

        validation = self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram/validate"
        ).json()["validation"]
        self.assertTrue(validation["ok"])
        self.assertEqual(validation["errors"], [])

    def test_natural_inflow_series_binds_to_non_reservoir_node(self):
        created = self._create_diagram()
        save_response = self.client.put(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram",
            json={
                "revision": created["revision"],
                "nodes": [
                    {
                        "component_type": "junction",
                        "technical_key": "junction_lat",
                        "display_name": "Lateral inflow",
                        "x": 200.0,
                        "y": 90.0,
                        "natural_inflow_series": self._inflow_series(2.0, 3.0),
                    }
                ],
            },
        )
        self.assertEqual(save_response.status_code, 200)
        node = next(
            n
            for n in save_response.json()["diagram"]["nodes"]
            if n["technical_key"] == "junction_lat"
        )
        self.assertEqual(node["component_type"], "junction")
        self.assertEqual(
            [point["value_m3s"] for point in node["natural_inflow_series"]["points"]],
            [2.0, 3.0],
        )

    def test_promote_network_before_assigning_the_reservoir_inflow(self):
        self._save_complete_v3_diagram(defer_inflow=True)
        path = f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram"
        validation = self.client.post(path + "/validate").json()["validation"]
        self.assertTrue(validation["ok"], validation)
        preview = self.client.post(path + "/v3-preview").json()["validation"]["system_case"]
        self.assertEqual(preview["time_series"], [])
        self.assertEqual(preview["hydraulic_network"]["required_time_series"], [{
            "entity_type": "hydraulic_node", "entity_id": "reservoir_alpha",
            "signal_key": "natural_inflow_m3s", "binding_status": "required",
        }])
        promoted = self.client.post(path + "/promote")
        self.assertEqual(promoted.status_code, 201, promoted.text)
        run = self.client.post(f"/api/scenario-versions/{promoted.json()['id']}/runs")
        self.assertEqual(run.status_code, 400)
        self.assertIn("afluente natural de reservoir_alpha", run.json()["detail"])

    def test_validation_rejects_negative_inflow_values(self):
        created = self._create_diagram()
        reservoir = {
            "storage_min_hm3": 5.0,
            "storage_max_hm3": 50.0,
            "initial_storage_hm3": 20.0,
            "terminal_condition": "none",
            "terminal_water_value_usd_per_hm3": 0.0,
        }
        curve = {
            "version_label": "v1",
            "points": [
                {"x_value": 5.0, "y_value": 700.0},
                {"x_value": 50.0, "y_value": 760.0},
            ],
        }
        save_response = self._save(
            created["revision"],
            reservoir=reservoir,
            curve=curve,
            inflow=self._inflow_series(5.0, -3.0),
        )
        self.assertEqual(save_response.status_code, 200)

        validation = self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram/validate"
        ).json()["validation"]
        self.assertFalse(validation["ok"])
        codes = {error["code"] for error in validation["errors"]}
        self.assertIn("negative_inflow_value", codes)
        negative = next(
            error
            for error in validation["errors"]
            if error["code"] == "negative_inflow_value"
        )
        self.assertEqual(negative["entity_type"], "case_hydraulic_node")
        self.assertEqual(negative["technical_key"], "reservoir_alpha")

    def test_validation_rejects_inflow_horizon_mismatch(self):
        created = self._create_diagram()
        save_response = self.client.put(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram",
            json={
                "revision": created["revision"],
                "nodes": [
                    {
                        "component_type": "reservoir",
                        "technical_key": "reservoir_alpha",
                        "display_name": "Reservoir Alpha",
                        "x": 120.0,
                        "y": 80.0,
                        "reservoir": {
                            "storage_min_hm3": 5.0,
                            "storage_max_hm3": 50.0,
                            "initial_storage_hm3": 20.0,
                            "terminal_condition": "none",
                            "terminal_water_value_usd_per_hm3": 0.0,
                        },
                        "storage_elevation_curve": {
                            "version_label": "v1",
                            "points": [
                                {"x_value": 5.0, "y_value": 700.0},
                                {"x_value": 50.0, "y_value": 760.0},
                            ],
                        },
                        "natural_inflow_series": self._inflow_series(5.0, 6.0),
                    },
                    {
                        "component_type": "junction",
                        "technical_key": "junction_lat",
                        "display_name": "Lateral",
                        "x": 300.0,
                        "y": 80.0,
                        "natural_inflow_series": self._inflow_series(1.0),
                    },
                ],
            },
        )
        self.assertEqual(save_response.status_code, 200)

        validation = self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram/validate"
        ).json()["validation"]
        self.assertFalse(validation["ok"])
        codes = {error["code"] for error in validation["errors"]}
        self.assertIn("inflow_horizon_mismatch", codes)

    def test_v3_preview_generation_validates_with_julia_persists_snapshot_and_marks_stale_after_edit(self):
        self._save_complete_v3_diagram()

        preview_response = self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram/v3-preview"
        )

        self.assertEqual(preview_response.status_code, 200)
        validation = preview_response.json()["validation"]
        preview = validation["system_case"]
        self.assertTrue(validation["ok"])
        self.assertFalse(validation["stale"])
        self.assertEqual(preview["schema_version"], "bess_system_dispatch.v3")
        self.assertEqual(preview["hydraulic_network"]["nodes"][0]["id"], "reservoir_alpha")
        self.assertEqual(
            preview["hydraulic_network"]["nodes"][0]["curves"]["storage_elevation"],
            [
                {"storage_hm3": 5.0, "elevation_masl": 700.0},
                {"storage_hm3": 50.0, "elevation_masl": 760.0},
            ],
        )
        self.assertEqual(
            preview["hydraulic_network"]["units"][0]["curves"]["flow_power"],
            [
                {"flow_m3s": 0.0, "power_mw": 0.0},
                {"flow_m3s": 40.0, "power_mw": 30.0},
            ],
        )
        self.assertEqual(
            preview["hydraulic_network"]["required_time_series"],
            [
                {
                    "entity_type": "hydraulic_node",
                    "entity_id": "reservoir_alpha",
                    "signal_key": "natural_inflow_m3s",
                    "binding_status": "required",
                }
            ],
        )
        self.assertEqual(len(self.validation_service.validated_texts), 1)
        self.assertIn('"schema_version": "bess_system_dispatch.v3"', self.validation_service.validated_texts[0])

        reloaded = self.client.get(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram"
        ).json()["diagram"]
        self.assertTrue(reloaded["validation"]["ok"])
        self.assertFalse(reloaded["validation"]["stale"])

        edited_nodes = reloaded["nodes"]
        edited_nodes[0]["display_name"] = "Reservoir Alpha Edited"
        stale_response = self.client.put(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram",
            json={
                "revision": reloaded["revision"],
                "nodes": edited_nodes,
                "reaches": reloaded["reaches"],
                "viewport": reloaded["layout"]["viewport"],
            },
        )
        self.assertEqual(stale_response.status_code, 200)
        self.assertTrue(stale_response.json()["diagram"]["validation"]["stale"])

    def test_v3_preview_resolves_bound_inflow_series_into_time_series(self):
        self._save_complete_v3_diagram()
        preview = self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram/v3-preview"
        ).json()["validation"]["system_case"]
        self.assertEqual(
            preview["time_series"],
            [
                {
                    "timestamp": "2026-01-01T00:00:00",
                    "duration_hours": 1.0,
                    "natural_inflow_m3s": {"reservoir_alpha": 5.0},
                },
                {
                    "timestamp": "2026-01-01T01:00:00",
                    "duration_hours": 1.0,
                    "natural_inflow_m3s": {"reservoir_alpha": 6.0},
                },
            ],
        )

    def test_validated_v3_diagram_promotes_to_version_and_manual_run_artifacts(self):
        with tempfile.TemporaryDirectory() as temp_dir:
            artifact_root = Path(temp_dir) / "artifacts"
            store = AnalystStore("sqlite:///:memory:")
            validation_service = StubValidationService()
            run_process = HydraulicV3RunProcess()
            executor = JuliaRunExecutor(
                store=store,
                artifact_root=artifact_root,
                runner=run_process,
                validation_service=validation_service,
            )
            client = TestClient(
                create_app(
                    validation_service=validation_service,
                    store=store,
                    run_queue=SynchronousRunQueue(executor),
                    artifact_root=artifact_root,
                )
            )
            try:
                project = client.post("/api/projects", json={"name": "Hydro Project"}).json()
                scenario = client.post(
                    f"/api/projects/{project['id']}/scenarios",
                    json={"name": "Hydraulic v3 run"},
                ).json()
                self.client = client
                self.scenario = scenario
                self.validation_service = validation_service
                self._save_complete_v3_diagram()

                preview_response = client.post(
                    f"/api/scenarios/{scenario['id']}/hydraulic-diagram/v3-preview"
                )
                self.assertEqual(preview_response.status_code, 200)
                system_case = preview_response.json()["validation"]["system_case"]

                promote_response = client.post(
                    f"/api/scenarios/{scenario['id']}/hydraulic-diagram/promote"
                )

                self.assertEqual(promote_response.status_code, 201)
                version = promote_response.json()
                stored_version = client.get(f"/api/scenario-versions/{version['id']}").json()[
                    "scenario_version"
                ]
                self.assertEqual(stored_version["schema_version"], "bess_system_dispatch.v3")
                self.assertEqual(stored_version["system_case_json"], system_case)
                self.assertEqual(stored_version["generation_metadata"]["kind"], "hydraulic_diagram_v3")

                run_response = client.post(f"/api/scenario-versions/{version['id']}/runs")
                self.assertEqual(run_response.status_code, 201)
                run = client.get(f"/api/runs/{run_response.json()['id']}").json()["run"]
                self.assertEqual(run["status"], "succeeded")
                self.assertEqual(validation_service.file_validation_count, 1)
                self.assertTrue(run_process.completed_commands)

                artifacts = client.get(f"/api/runs/{run['id']}/artifacts").json()["artifacts"]
                artifacts_by_type = {artifact["artifact_type"]: artifact for artifact in artifacts}
                self.assertEqual(
                    set(artifacts_by_type),
                    {
                        "input_snapshot",
                        "stdout_log",
                        "stderr_log",
                        "progress_log",
                        "summary_json",
                        "dispatch_csv",
                        "asset_dispatch_csv",
                        "system_case_resolved_json",
                        "model_metadata_json",
                    },
                )
                resolved = json.loads(
                    Path(artifacts_by_type["system_case_resolved_json"]["path"]).read_text(
                        encoding="utf-8"
                    )
                )
                self.assertEqual(resolved["schema_version"], "bess_system_dispatch.v3")
                metadata = json.loads(
                    Path(artifacts_by_type["model_metadata_json"]["path"]).read_text(
                        encoding="utf-8"
                    )
                )
                self.assertEqual(metadata["schema_version"], "bess_system_dispatch.v3")
            finally:
                store.close()

    def test_promotion_freezes_readonly_layout_snapshot(self):
        self._save_complete_v3_diagram()
        preview_response = self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram/v3-preview"
        )
        self.assertEqual(preview_response.status_code, 200)

        promote_response = self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram/promote"
        )
        self.assertEqual(promote_response.status_code, 201)
        version = promote_response.json()

        snapshot_response = self.client.get(
            f"/api/scenario-versions/{version['id']}/hydraulic-diagram-snapshot"
        )
        self.assertEqual(snapshot_response.status_code, 200)
        snapshot = snapshot_response.json()["snapshot"]
        self.assertEqual(snapshot["scenario_version_id"], version["id"])
        self.assertEqual(snapshot["layout_key"], "default")

        layout = snapshot["layout_snapshot"]
        node_keys = {
            (node["component_type"], node["technical_key"]) for node in layout["nodes"]
        }
        self.assertIn(("reservoir", "reservoir_alpha"), node_keys)
        self.assertIn(("plant", "plant_laja"), node_keys)
        reservoir = next(
            node for node in layout["nodes"] if node["technical_key"] == "reservoir_alpha"
        )
        self.assertEqual((reservoir["x"], reservoir["y"]), (120.0, 80.0))
        # The snapshot is a lightweight visual record, not executable physics.
        self.assertNotIn("reservoir", reservoir)
        self.assertNotIn("storage_elevation_curve", reservoir)
        reach_keys = {reach["technical_key"] for reach in layout["reaches"]}
        self.assertIn("reach_reservoir_intake", reach_keys)

    def test_editing_case_after_promotion_does_not_change_snapshot(self):
        self._save_complete_v3_diagram()
        self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram/v3-preview"
        )
        version = self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram/promote"
        ).json()
        snapshot_before = self.client.get(
            f"/api/scenario-versions/{version['id']}/hydraulic-diagram-snapshot"
        ).json()["snapshot"]

        # Move every node after promotion; the active case changes but history must not.
        self._save_complete_v3_diagram(
            node_positions={
                "reservoir_alpha": (999.0, 999.0),
                "junction_in": (888.0, 888.0),
                "junction_out": (777.0, 777.0),
                "plant_laja": (666.0, 666.0),
            },
            viewport={"x": 50.0, "y": 60.0, "zoom": 2.0},
        )

        snapshot_after = self.client.get(
            f"/api/scenario-versions/{version['id']}/hydraulic-diagram-snapshot"
        ).json()["snapshot"]
        self.assertEqual(snapshot_before, snapshot_after)

    def test_layout_only_change_does_not_change_generated_system_case(self):
        self._save_complete_v3_diagram()
        first = self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram/v3-preview"
        ).json()["validation"]["system_case"]

        self._save_complete_v3_diagram(
            node_positions={
                "reservoir_alpha": (10.0, 10.0),
                "junction_in": (20.0, 20.0),
                "junction_out": (30.0, 30.0),
                "plant_laja": (40.0, 40.0),
            },
            viewport={"x": 5.0, "y": 6.0, "zoom": 1.5},
        )
        second = self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram/v3-preview"
        ).json()["validation"]["system_case"]

        self.assertEqual(first, second)

    def test_new_nodes_without_positions_receive_deterministic_autolayout(self):
        created = self._create_diagram()
        save_response = self.client.put(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram",
            json={
                "revision": created["revision"],
                "nodes": [
                    {
                        "component_type": "junction",
                        "technical_key": "junction_a",
                        "display_name": "Junction A",
                    },
                    {
                        "component_type": "junction",
                        "technical_key": "junction_b",
                        "display_name": "Junction B",
                    },
                    {
                        "component_type": "junction",
                        "technical_key": "junction_c",
                        "display_name": "Junction C",
                    },
                ],
                "reaches": [],
            },
        )
        self.assertEqual(save_response.status_code, 200)
        nodes = save_response.json()["diagram"]["nodes"]
        positions = [(node["x"], node["y"]) for node in nodes]
        # Autolayout assigns distinct, non-origin positions instead of stacking at 0,0.
        self.assertEqual(len(set(positions)), len(positions))
        self.assertNotIn((0.0, 0.0), positions)

        # Determinism: an identical save reproduces identical positions.
        reloaded = self.client.get(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram"
        ).json()["diagram"]
        repeat = self.client.put(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram",
            json={
                "revision": reloaded["revision"],
                "nodes": [
                    {
                        "component_type": "junction",
                        "technical_key": "junction_a",
                        "display_name": "Junction A",
                    },
                    {
                        "component_type": "junction",
                        "technical_key": "junction_b",
                        "display_name": "Junction B",
                    },
                    {
                        "component_type": "junction",
                        "technical_key": "junction_c",
                        "display_name": "Junction C",
                    },
                ],
                "reaches": [],
            },
        ).json()["diagram"]
        self.assertEqual(
            [(node["x"], node["y"]) for node in repeat["nodes"]], positions
        )

    def _validation_for(self):
        return self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram/validate"
        ).json()["validation"]

    def test_fixed_delay_survives_editor_save_and_preview(self):
        diagram = self._save_complete_v3_diagram(reach_overrides={
            "routing_method": "fixed_delay", "travel_time_hours": 0.75,
            "travel_time_unit": "minutes",
        })
        self.assertEqual(diagram["reaches"][0]["travel_time_unit"], "minutes")
        preview = self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram/v3-preview"
        ).json()["validation"]
        self.assertTrue(preview["ok"], preview)
        reach = preview["system_case"]["hydraulic_network"]["reaches"][0]
        self.assertEqual((reach["routing_method"], reach["travel_time_hours"]), ("fixed_delay", 0.75))

    def test_plant_links_keep_independent_delays_and_share_transport_between_units(self):
        diagram = self._save_complete_v3_diagram()
        plant = next(n for n in diagram["nodes"] if n["component_type"] == "plant")
        second = copy.deepcopy(plant["units"][0])
        second["technical_key"] = "unit_2"
        second["flow_power_curve"]["curve_set_id"] = None
        plant["units"].append(second)
        plant["link_transit"] = {
            "in:junction_in": {"travel_time_hours": 0.5, "travel_time_unit": "minutes"},
            "out:junction_out": {"travel_time_hours": 0.25, "travel_time_unit": "seconds"},
        }
        root = f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram"
        response = self.client.put(root, json={
            "revision": diagram["revision"], "nodes": diagram["nodes"], "reaches": diagram["reaches"],
        })
        self.assertEqual(response.status_code, 200, response.text)
        reloaded = self.client.get(root).json()["diagram"]
        saved_plant = next(n for n in reloaded["nodes"] if n["component_type"] == "plant")
        self.assertEqual(saved_plant["link_transit"], plant["link_transit"])
        preview = self.client.post(root + "/v3-preview").json()["validation"]
        self.assertTrue(preview["ok"], preview)
        network = preview["system_case"]["hydraulic_network"]
        links = {r["diagram_link"]["side"]: r for r in network["reaches"] if "diagram_link" in r}
        self.assertEqual(len(links), 2)
        self.assertEqual((links["intake"]["from_node"], links["intake"]["travel_time_hours"]), ("junction_in", 0.5))
        self.assertEqual((links["discharge"]["to_node"], links["discharge"]["travel_time_hours"]), ("junction_out", 0.25))
        for unit in network["units"]:
            self.assertEqual(unit["intake_node"], links["intake"]["to_node"])
            self.assertEqual(unit["discharge_node"], links["discharge"]["from_node"])

    def test_initial_transit_conditions_are_preserved_for_reaches_and_plant_links(self):
        diagram = self._save_complete_v3_diagram(reach_overrides={
            "travel_time_hours": 0.75, "initial_flow_m3s": 4,
        })
        self.assertEqual(diagram["reaches"][0]["initial_flow_m3s"], 4)
        arrivals = [{"timestamp": "2026-01-01T00:00:00", "duration_hours": 0.25, "value_m3s": 2}]
        plant = next(n for n in diagram["nodes"] if n["component_type"] == "plant")
        plant["link_transit"] = {"in:junction_in": {"travel_time_hours": 0.5, "initial_arrivals": arrivals}}
        root = f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram"
        response = self.client.put(root, json={"revision": diagram["revision"], "nodes": diagram["nodes"], "reaches": diagram["reaches"]})
        self.assertEqual(response.status_code, 200, response.text)
        validation = self.client.post(root + "/v3-preview").json()["validation"]
        self.assertTrue(validation["ok"], validation)
        reaches = validation["system_case"]["hydraulic_network"]["reaches"]
        self.assertEqual(reaches[0]["initial_flow_m3s"], 4)
        link = next(r for r in reaches if "diagram_link" in r)
        self.assertEqual(link["initial_arrivals"], arrivals)

    def test_zero_delay_cannot_silently_discard_imported_water(self):
        diagram = self._save_complete_v3_diagram()
        arrivals = [{"timestamp": "2026-01-01T00:00:00", "duration_hours": 0.25, "value_m3s": 2}]
        for kind in ("reach", "plant_link"):
            with self.subTest(kind=kind):
                payload = copy.deepcopy(diagram)
                if kind == "reach":
                    payload["reaches"][0]["initial_arrivals"] = arrivals
                else:
                    plant = next(n for n in payload["nodes"] if n["component_type"] == "plant")
                    plant["link_transit"] = {"in:junction_in": {"travel_time_hours": 0, "initial_arrivals": arrivals}}
                response = self.client.put(
                    f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram",
                    json={"revision": diagram["revision"], "nodes": payload["nodes"], "reaches": payload["reaches"]},
                )
                self.assertEqual(response.status_code, 400, response.text)

    def test_validation_rejects_unsupported_reach_routing_method(self):
        self._save_complete_v3_diagram(
            reach_overrides={"routing_method": "linear_reservoir"}
        )
        validation = self._validation_for()
        self.assertFalse(validation["ok"])
        routing = [
            error
            for error in validation["errors"]
            if error["code"] == "unsupported_reach_routing"
        ]
        self.assertEqual(len(routing), 1)
        self.assertEqual(routing[0]["entity_type"], "case_hydraulic_reach")
        self.assertEqual(routing[0]["technical_key"], "reach_reservoir_intake")

    def test_validation_accepts_reach_travel_time_delay(self):
        self._save_complete_v3_diagram(
            reach_overrides={"travel_time_hours": 2.0}
        )
        validation = self._validation_for()
        self.assertTrue(validation["ok"])
        delays = [
            error
            for error in validation["errors"]
            if error["code"] == "unsupported_reach_travel_time"
        ]
        self.assertEqual(delays, [])

    def test_routing_and_travel_time_round_trip_on_reach(self):
        diagram = self._save_complete_v3_diagram(
            reach_overrides={
                "routing_method": "fixed_delay",
                "travel_time_hours": 3.5,
            }
        )
        reach = next(
            reach
            for reach in diagram["reaches"]
            if reach["technical_key"] == "reach_reservoir_intake"
        )
        self.assertEqual(reach["routing_method"], "fixed_delay")
        self.assertEqual(reach["travel_time_hours"], 3.5)

    def test_validation_rejects_unsupported_cycle(self):
        self._save_complete_v3_diagram(
            extra_reaches=[
                {
                    "technical_key": "reach_tailrace_return",
                    "display_name": "Tailrace back to reservoir",
                    "from_node_key": "junction_out",
                    "to_node_key": "reservoir_alpha",
                    "reach_type": "river",
                }
            ]
        )
        validation = self._validation_for()
        self.assertFalse(validation["ok"])
        cycles = [
            error
            for error in validation["errors"]
            if error["code"] == "unsupported_cycle"
        ]
        self.assertTrue(cycles)
        self.assertTrue(
            all(error["entity_type"] == "case_hydraulic_reach" for error in cycles)
        )
        self.assertIn(
            "reach_tailrace_return",
            {error["technical_key"] for error in cycles},
        )

    def test_validation_rejects_island_without_boundary(self):
        self._save_complete_v3_diagram(
            extra_nodes=[
                {
                    "component_type": "junction",
                    "technical_key": "junction_orphan_a",
                    "display_name": "Orphan A",
                    "x": 700.0,
                    "y": 400.0,
                },
                {
                    "component_type": "junction",
                    "technical_key": "junction_orphan_b",
                    "display_name": "Orphan B",
                    "x": 760.0,
                    "y": 460.0,
                },
            ],
            extra_reaches=[
                {
                    "technical_key": "reach_orphan",
                    "display_name": "Orphan reach",
                    "from_node_key": "junction_orphan_a",
                    "to_node_key": "junction_orphan_b",
                    "reach_type": "river",
                }
            ],
        )
        validation = self._validation_for()
        self.assertFalse(validation["ok"])
        islands = [
            error
            for error in validation["errors"]
            if error["code"] == "island_without_boundary"
        ]
        self.assertEqual(len(islands), 1)
        self.assertEqual(islands[0]["entity_type"], "case_hydraulic_node")
        self.assertIn("junction_orphan", islands[0]["technical_key"])

    def test_validation_allows_disconnected_island_with_inflow_boundary(self):
        self._save_complete_v3_diagram(
            extra_nodes=[
                {
                    "component_type": "junction",
                    "technical_key": "junction_lateral",
                    "display_name": "Lateral inflow island",
                    "x": 700.0,
                    "y": 400.0,
                    "natural_inflow_series": {
                        "version_label": "v1",
                        "points": [
                            {
                                "timestamp": "2026-01-01T00:00:00",
                                "duration_hours": 1.0,
                                "value_m3s": 2.0,
                            },
                            {
                                "timestamp": "2026-01-01T01:00:00",
                                "duration_hours": 1.0,
                                "value_m3s": 3.0,
                            },
                        ],
                    },
                }
            ]
        )
        validation = self._validation_for()
        islands = [
            error
            for error in validation["errors"]
            if error["code"] == "island_without_boundary"
        ]
        self.assertEqual(islands, [])

    def test_validation_rejects_pump_only_unit_mode(self):
        self._save_complete_v3_diagram(unit_overrides={"operation_mode": "pump_only"})
        validation = self._validation_for()
        self.assertFalse(validation["ok"])
        modes = [
            error
            for error in validation["errors"]
            if error["code"] == "unsupported_unit_operation_mode"
        ]
        self.assertEqual(len(modes), 1)
        self.assertEqual(modes[0]["entity_type"], "case_hydraulic_unit")
        self.assertEqual(modes[0]["technical_key"], "unit_1")

    def test_validation_rejects_reversible_unit_mode(self):
        self._save_complete_v3_diagram(unit_overrides={"operation_mode": "reversible"})
        validation = self._validation_for()
        modes = [
            error
            for error in validation["errors"]
            if error["code"] == "unsupported_unit_operation_mode"
        ]
        self.assertEqual(len(modes), 1)

    def test_validation_rejects_head_dependent_unit_generation_mode(self):
        self._save_complete_v3_diagram(
            unit_overrides={"generation_mode": "head_dependent"}
        )
        validation = self._validation_for()
        modes = [
            error
            for error in validation["errors"]
            if error["code"] == "unsupported_unit_generation_mode"
        ]
        self.assertEqual(len(modes), 1)
        self.assertEqual(modes[0]["technical_key"], "unit_1")

    def test_unit_modes_round_trip(self):
        diagram = self._save_complete_v3_diagram(
            unit_overrides={
                "operation_mode": "reversible",
                "generation_mode": "head_dependent",
            }
        )
        plant = next(
            node for node in diagram["nodes"] if node["component_type"] == "plant"
        )
        unit = plant["units"][0]
        self.assertEqual(unit["operation_mode"], "reversible")
        self.assertEqual(unit["generation_mode"], "head_dependent")

    def test_complete_v3_diagram_has_no_unsupported_topology_errors(self):
        self._save_complete_v3_diagram()
        validation = self._validation_for()
        unsupported_codes = {
            "unsupported_reach_routing",
            "unsupported_reach_travel_time",
            "unsupported_cycle",
            "island_without_boundary",
            "unsupported_unit_operation_mode",
            "unsupported_unit_generation_mode",
        }
        self.assertEqual(
            [
                error
                for error in validation["errors"]
                if error["code"] in unsupported_codes
            ],
            [],
        )
        self.assertTrue(validation["ok"])

    def test_cyclic_diagram_cannot_be_promoted(self):
        self._save_complete_v3_diagram(
            extra_reaches=[
                {
                    "technical_key": "reach_tailrace_return",
                    "display_name": "Tailrace back to reservoir",
                    "from_node_key": "junction_out",
                    "to_node_key": "reservoir_alpha",
                    "reach_type": "river",
                }
            ]
        )
        # v3 preview must reflect the topology error and never produce a payload.
        preview = self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram/v3-preview"
        ).json()["validation"]
        self.assertFalse(preview["ok"])
        self.assertIsNone(preview.get("system_case"))
        # Promotion is blocked because no valid v3 validation exists.
        promote = self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram/promote"
        )
        self.assertEqual(promote.status_code, 400)

    def test_parameter_edit_marks_validation_stale_and_blocks_promotion(self):
        self._save_complete_v3_diagram()
        preview = self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram/v3-preview"
        ).json()["validation"]
        self.assertTrue(preview["ok"])
        self.assertFalse(preview["stale"])

        reloaded = self.client.get(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram"
        ).json()["diagram"]
        nodes = reloaded["nodes"]
        reservoir = next(
            node for node in nodes if node["component_type"] == "reservoir"
        )
        reservoir["reservoir"]["storage_max_hm3"] = 60.0
        stale_save = self.client.put(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram",
            json={
                "revision": reloaded["revision"],
                "nodes": nodes,
                "reaches": reloaded["reaches"],
                "viewport": reloaded["layout"]["viewport"],
            },
        )
        self.assertEqual(stale_save.status_code, 200)
        self.assertTrue(stale_save.json()["diagram"]["validation"]["stale"])

        promote = self.client.post(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram/promote"
        )
        self.assertEqual(promote.status_code, 400)

    def _save_complete_v3_diagram(
        self,
        *,
        reach_overrides=None,
        node_positions=None,
        viewport=None,
        extra_reaches=None,
        extra_nodes=None,
        unit_overrides=None,
        defer_inflow=False,
    ):
        reach = {
            "technical_key": "reach_reservoir_intake",
            "display_name": "Reservoir to intake",
            "from_node_key": "reservoir_alpha",
            "to_node_key": "junction_in",
            "reach_type": "river",
        }
        if reach_overrides:
            reach.update(reach_overrides)
        created = self._create_diagram()
        nodes = [
                    {
                        "component_type": "reservoir",
                        "technical_key": "reservoir_alpha",
                        "display_name": "Reservoir Alpha",
                        "x": 120.0,
                        "y": 80.0,
                        "reservoir": {
                            "storage_min_hm3": 5.0,
                            "storage_max_hm3": 50.0,
                            "initial_storage_hm3": 20.0,
                            "terminal_condition": "min_terminal",
                            "terminal_storage_min_hm3": 10.0,
                            "terminal_water_value_usd_per_hm3": 8.0,
                        },
                        "storage_elevation_curve": {
                            "version_label": "v1",
                            "points": [
                                {"x_value": 5.0, "y_value": 700.0},
                                {"x_value": 50.0, "y_value": 760.0},
                            ],
                        },
                        "natural_inflow_series": {
                            "version_label": "v1",
                            "points": [
                                {
                                    "timestamp": "2026-01-01T00:00:00",
                                    "duration_hours": 1.0,
                                    "value_m3s": 5.0,
                                },
                                {
                                    "timestamp": "2026-01-01T01:00:00",
                                    "duration_hours": 1.0,
                                    "value_m3s": 6.0,
                                },
                            ],
                        },
                    },
                    {
                        "component_type": "junction",
                        "technical_key": "junction_in",
                        "display_name": "Intake",
                        "x": 300.0,
                        "y": 80.0,
                    },
                    {
                        "component_type": "junction",
                        "technical_key": "junction_out",
                        "display_name": "Tailrace",
                        "x": 480.0,
                        "y": 120.0,
                    },
                    {
                        "component_type": "plant",
                        "technical_key": "plant_laja",
                        "display_name": "Plant Laja",
                        "x": 390.0,
                        "y": 200.0,
                        "plant": {"non_modeled": False, "max_power_mw": 30.0},
                        "units": [
                            {
                                "technical_key": "unit_1",
                                "display_name": "Unit 1",
                                "is_active": True,
                                "intake_node_key": "junction_in",
                                "discharge_node_key": "junction_out",
                                "min_power_mw": 0.0,
                                "max_power_mw": 30.0,
                                "min_flow_m3s": 0.0,
                                "max_flow_m3s": 40.0,
                                "flow_power_curve": {
                                    "version_label": "v1",
                                    "points": [
                                        {"x_value": 0.0, "y_value": 0.0},
                                        {"x_value": 40.0, "y_value": 30.0},
                                    ],
                                },
                            }
                        ],
                    },
                ]
        if defer_inflow:
            del nodes[0]["natural_inflow_series"]
        if unit_overrides:
            plant_node = next(
                node for node in nodes if node["component_type"] == "plant"
            )
            plant_node["units"][0].update(unit_overrides)
        if extra_nodes:
            nodes.extend(extra_nodes)
        if node_positions:
            for node in nodes:
                override = node_positions.get(node["technical_key"])
                if override is not None:
                    node["x"], node["y"] = float(override[0]), float(override[1])
        reaches = [reach]
        if extra_reaches:
            reaches.extend(extra_reaches)
        payload = {
            "revision": created["revision"],
            "nodes": nodes,
            "reaches": reaches,
        }
        if viewport is not None:
            payload["viewport"] = viewport
        save_response = self.client.put(
            f"/api/scenarios/{self.scenario['id']}/hydraulic-diagram",
            json=payload,
        )
        self.assertEqual(save_response.status_code, 200)
        return save_response.json()["diagram"]


if __name__ == "__main__":
    unittest.main()
