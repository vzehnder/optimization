"""Isolated authenticated HTTP fixture for MESA-002 browser acceptance."""

import os
import sys
import tempfile
from pathlib import Path

import uvicorn

REPO_ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(REPO_ROOT))

from app.auth import hash_password
from app.main import create_app
from app.persistence import AnalystStore
from tests.mesa_fixture import seed_mesa_case, seed_mesa_run
from tests.mesa_hydraulic_fixture import seed_hydraulic_mesa, seed_hydraulic_mesa_run, bind_hydraulic_plant_price
from app.variant_revisions import ensure_revision, save_variant, VariantSaveRequest
from tests.mesa_execution_fixture import seed_executable_mesa
from tests.mesa_comparison_fixture import seed_comparison_runs
from tests.mesa_hydraulic_execution_fixture import seed_executable_hydraulic_mesa, add_unbound_electrical_draft


def main():
    store = AnalystStore("sqlite:///:memory:")
    store.create_user(
        email="mesa@example.local", display_name="Analista mesa", role="analyst",
        password_hash=hash_password("mesa test pass"),
    )
    fixture = seed_mesa_case(store, variant_name="Demanda alternativa")
    store.create_user(email="dispatch@example.local", display_name="Programador", role="admin",
                      password_hash=hash_password("dispatch password"))
    artifact_dir = tempfile.TemporaryDirectory()
    app = create_app(store=store, auth_enabled=True, artifact_root=artifact_dir.name)

    @app.get("/api/auth/mesa-fixture", include_in_schema=False)
    async def mesa_test_fixture(case_name: str | None = None, with_replacement: bool = False, electrical: bool = False, with_run: bool = False, hydraulic: bool = False, executable: bool = False, hydraulic_execution: bool = False, comparison: bool = False, market_prices: bool = False, electrical_draft: bool = False, plant_prices: bool = False, input_sources: bool = False, synthetic_input: bool = False, initial_states: bool = False, versioned_comparison: bool = False, production_outputs: bool = False, production_failure: bool = False):
        result = (seed_executable_hydraulic_mesa(store, name=case_name or "Ejecución hidráulica", initial_states=not initial_states) if hydraulic_execution else
                  seed_executable_mesa(store, name=case_name or "Ejecución eléctrica", initial_states=not initial_states) if executable or production_outputs or (comparison and not hydraulic) else
                  seed_hydraulic_mesa(store, name=case_name or "Consulta hidráulica") if hydraulic else
                  seed_mesa_case(store, name=case_name, variant_name="Demanda alternativa", electrical=electrical) if case_name else fixture)
        if electrical_draft:
            add_unbound_electrical_draft(store, result)
        if initial_states:
            hydro = hydraulic or hydraulic_execution
            offset = '+00:00' if hydro else '-03:00'
            result["state_source"] = store.publish_canonical_set_revision(
                project_id=result["project"]["id"], name="Estado real observado", data_class_key="real",
                timezone="UTC" if hydro else "America/Santiago", signals=[{
                    "series_key": "state", "display_name": "Volumen observado" if hydro else "Energía observada",
                    "semantic_type_key": "reservoir_volume" if hydro else "stored_energy",
                    "unit_key": "hm3" if hydro else "mwh", "signal_role": "input", "aggregation": "last"}],
                periods=[{"timestamp_start": f"2026-10-20T0{i}:00:00{offset}",
                          "timestamp_end": f"2026-10-20T0{i+1}:00:00{offset}", "duration_hours": 1} for i in range(2)],
                values={"state": [10, 12] if hydro else [3, 6]}, actor="measurement-fixture")
        if input_sources:
            original = store.read_canonical_revision(result["receipt"]["revision_id"])
            result["forecast"] = store.publish_canonical_set_revision(
                project_id=result["project"]["id"], name="Demanda proyectada", data_class_key="forecast",
                timezone="America/Santiago", signals=[{"series_key": "forecast", "display_name": "Pronóstico demanda",
                    "semantic_type_key": "load_demand", "unit_key": "mw", "signal_role": "input", "aggregation": "mean"}],
                periods=original["periods"], values={"forecast": [8, 9]}, actor="mesa-fixture")
            result["forecast_prices"] = store.publish_canonical_set_revision(
                project_id=result["project"]["id"], name="Precio proyectado", data_class_key="forecast",
                timezone="America/Santiago", signals=[{"series_key": "price", "display_name": "Precio proyectado",
                    "semantic_type_key": "energy_price", "unit_key": "usd_per_mwh", "signal_role": "input", "aggregation": "mean"}],
                periods=original["periods"], values={"price": [40, 80]}, actor="mesa-fixture")
            if synthetic_input:
                synthetic = store.publish_canonical_set_revision(
                    project_id=result["project"]["id"], name="Demanda sintética", data_class_key="synthetic",
                    timezone="America/Santiago", signals=[{"series_key": "demand", "display_name": "Demanda sintética",
                        "semantic_type_key": "load_demand", "unit_key": "mw", "signal_role": "input", "aggregation": "mean"}],
                    periods=original["periods"], values={"demand": [6, 7]}, actor="mesa-fixture")
                scenario_id, variant_id = result["scenario"]["id"], result["variant"]["id"]
                bindings = store.read_case_bindings(scenario_id=scenario_id, variant_id=variant_id)
                binding = next(b for b in bindings["items"] if b["object"]["id"] == result["object"]["id"])
                batch = {"expected_bindings_revision": bindings["meta"]["bindings_revision"], "operations": [{
                    "action": "replace", "client_operation_id": "synthetic", "binding_id": binding["binding_id"],
                    "expected_lifecycle_revision": binding["lifecycle_revision"], "linkable_object_id": result["object"]["id"],
                    "binding_role_key": "load_demand", "signal_id": synthetic["signal_ids"]["demand"],
                    "revision": {"mode": "current", "revision_id": synthetic["revision_id"], "content_hash": synthetic["content_hash"]},
                    "catalog_association_id": None, "reason_code": "variant_input_selected", "reason_text": "Fixture sintética"}]}
                pre = store.prevalidate_case_binding_batch(scenario_id=scenario_id, variant_id=variant_id, document=batch, actor_class="internal")
                store.commit_case_binding_batch(scenario_id=scenario_id, variant_id=variant_id, document=batch,
                    actor_user={"id": 1, "email": "mesa-fixture", "role": "analyst"}, actor_class="internal", request_id="synthetic",
                    prevalidation_token=pre["prevalidation_token"], if_match=pre["commit_etag"], idempotency_key=f"synthetic-{scenario_id}", confirmed=True)
        if plant_prices:
            bind_hydraulic_plant_price(store, result, result["variant"])
            revision = ensure_revision(store, result["scenario"]["id"], result["variant"]["id"])
            save_variant(store, result["scenario"]["id"], result["variant"]["id"], VariantSaveRequest(
                case_id=result["case"]["id"], expected_revision_id=revision["id"], base_scenario_version_id=result["version"]["id"],
                parameters={"objective": "market_value"}), "mesa-fixture")
        if with_run:
            options = {}
            if hydraulic and market_prices:
                document = store.generate_hydraulic_v3_preview(result["scenario"]["id"])
                for period, price in zip(document["time_series"], [-20, 80]):
                    period["price_usd_per_mwh"] = price
                options["document"] = document
            result["run"] = (seed_hydraulic_mesa_run if hydraulic else seed_mesa_run)(store, result, artifact_dir.name, **options)
        if comparison and hydraulic:
            result["reference"] = seed_hydraulic_mesa_run(store, result, artifact_dir.name, volume=(10, 9), indexed=False)
            result["run"] = seed_hydraulic_mesa_run(store, result, artifact_dir.name)
        elif comparison:
            revision_id = ensure_revision(store, result["scenario"]["id"], result["variant"]["id"])["id"] if versioned_comparison else None
            seed_comparison_runs(store, result, artifact_dir.name, variant_revision_id=revision_id)
        if with_replacement:
            result["replacement"] = store.ensure_project_component(
                project_id=result["project"]["id"], component_key="load_replacement",
                component_type="load", display_name="Demanda Norte",
            )
        if production_outputs and hydraulic_execution:
            from app.mesa_modes import activate, ProductionActivation
            from app.mesa_production_outputs import attempt_consolidation
            revision = ensure_revision(store, result["scenario"]["id"], result["variant"]["id"])
            revision = save_variant(store, result["scenario"]["id"], result["variant"]["id"], VariantSaveRequest(
                case_id=result["case"]["id"], expected_revision_id=revision["id"], base_scenario_version_id=result["version"]["id"],
                parameters={"objective": "energy"}), "mesa-fixture")
            production = activate(store, result["scenario"]["id"], ProductionActivation(
                case_id=result["case"]["id"], source_variant_id=result["variant"]["id"],
                expected_revision_id=revision["id"], resolution_hours=1, timezone="UTC",
                grid_anchor="2026-10-20T00:00:00Z"), "mesa-fixture")["production"]
            run = seed_hydraulic_mesa_run(store, result, artifact_dir.name, variant_id=production["variant_id"])
            attempt_consolidation(store, run["id"], artifact_dir.name)
            result.update(production=production, production_runs=[run])
            result["measurement"] = store.publish_canonical_set_revision(
                project_id=result["project"]["id"], name="Volumen medido", data_class_key="real",
                timezone="UTC", timestamp_convention="period_end",
                signals=[{"series_key": "observed_volume", "display_name": "Volumen medido",
                    "semantic_type_key": "reservoir_volume", "unit_key": "hm3", "signal_role": "input", "aggregation": "last"}],
                periods=[{"timestamp_start": "2026-10-20T00:00:00Z", "timestamp_end": "2026-10-20T01:00:00Z", "duration_hours": 1},
                         {"timestamp_start": "2026-10-20T01:00:00Z", "timestamp_end": "2026-10-20T02:00:00Z", "duration_hours": 1}],
                values={"observed_volume": [9, 8]}, actor="measurement-fixture")
        if production_outputs and not hydraulic_execution:
            from app.mesa_modes import activate, ProductionActivation
            from app.mesa_production_outputs import attempt_consolidation
            from tests.mesa_production_fixture import request_output, finish_output
            revision = ensure_revision(store, result["scenario"]["id"], result["variant"]["id"])
            production = activate(store, result["scenario"]["id"], ProductionActivation(
                case_id=result["case"]["id"], source_variant_id=result["variant"]["id"],
                expected_revision_id=revision["id"], resolution_hours=24, timezone="America/Santiago",
                grid_anchor="2026-11-01T00:00:00-03:00"), "mesa-fixture")["production"]
            first = request_output(store, result, production["variant_id"], "2026-11-01T00:00:00-03:00", [11, 12, 13, 14, 15, 16, 17])
            second = request_output(store, result, production["variant_id"], "2026-11-05T00:00:00-03:00", [25, 26, 27, 28, 29, 30])
            for requested in (second, first):
                finish_output(store, requested, artifact_dir.name)
                attempt_consolidation(store, requested[0]["id"], artifact_dir.name)
            result.update(production=production, production_runs=[first[0], second[0]])
            result["measurement"] = store.publish_canonical_set_revision(
                project_id=result["project"]["id"], name="Descarga medida", data_class_key="real",
                timezone="America/Santiago", timestamp_convention="period_start",
                signals=[{"series_key": "observed_discharge", "display_name": "Descarga medida",
                    "semantic_type_key": "bess_discharge_power", "unit_key": "mw", "signal_role": "input", "aggregation": "mean"}],
                periods=[{"timestamp_start": "2026-11-01T00:00:00-03:00", "timestamp_end": "2026-11-02T00:00:00-03:00", "duration_hours": 24},
                         {"timestamp_start": "2026-11-02T00:00:00-03:00", "timestamp_end": "2026-11-03T00:00:00-03:00", "duration_hours": 24}],
                values={"observed_discharge": [10, 0]}, actor="measurement-fixture")
            if production_failure:
                recovery = request_output(store, result, production["variant_id"], "2026-11-05T00:00:00-03:00", [45, 46])
                path = finish_output(store, recovery, artifact_dir.name)
                complete = path.read_text(encoding="utf8")
                path.write_text("\n".join(complete.splitlines()[:-1]) + "\n", encoding="utf8")
                attempt_consolidation(store, recovery[0]["id"], artifact_dir.name)
                path.write_text(complete, encoding="utf8")
                result["recovery_run"] = recovery[0]
        return result

    @app.get("/api/auth/smoke-token", include_in_schema=False)
    async def smoke_token():
        return {"token": os.environ.get("REACT_SMOKE_TOKEN", "")}

    uvicorn.run(app, host="127.0.0.1", port=int(os.environ.get("REACT_SMOKE_PORT", "8141")), log_level="warning")


if __name__ == "__main__":
    main()
