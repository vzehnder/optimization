"""Known output artifacts for HTTP consolidation tests, independent of solver tests."""
import csv
from datetime import datetime, timedelta
from pathlib import Path

from app.draft_editor import generate_system_case_from_draft


def request_output(store, fixture, variant_id, start, values, *, omit_entities=(), resolution_hours=24):
    document = generate_system_case_from_draft(store.get_scenario_draft(fixture["scenario"]["id"])["document"])
    document["time_series"] = [
        {"timestamp": (datetime.fromisoformat(start) + timedelta(hours=i * resolution_hours)).isoformat(), "duration_hours": resolution_hours}
        for i in range(len(values))]
    document["nodes"] = [n for n in document["nodes"] if n["id"] not in omit_entities]
    version = store.create_scenario_version(scenario_id=fixture["scenario"]["id"], system_case_json=document,
        validation_payload={"status": "ok"}, generation_metadata={"input_variant": {"id": variant_id}})
    return store.create_run(scenario_version_id=version["id"]), document, values


def finish_output(store, requested, root):
    run, document, values = requested
    path = Path(root) / "runs" / str(run["id"]) / "outputs" / "fixture" / "asset_dispatch.csv"
    path.parent.mkdir(parents=True, exist_ok=True)
    columns = ["timestamp", "duration_hours", "asset_id", "asset_type", "battery_charge_mw",
               "battery_discharge_mw", "battery_energy_mwh", "renewable_used_mw", "renewable_curtailed_mw",
               "grid_import_mw", "grid_export_mw", "hydro_power_mw", "hydro_turbine_flow_m3s",
               "hydro_storage_hm3", "hydro_reservoir_elevation_masl", "hydro_spill_flow_m3s"]
    with path.open("w", encoding="utf8", newline="") as stream:
        writer = csv.DictWriter(stream, fieldnames=columns)
        writer.writeheader()
        for period, value in zip(document["time_series"], values):
            for node in document["nodes"]:
                if node["type"] not in {"battery", "renewable", "grid", "hydro"}:
                    continue
                writer.writerow({"timestamp": period["timestamp"], "duration_hours": period["duration_hours"],
                    "asset_id": node["id"], "asset_type": node["type"], "battery_charge_mw": 0,
                    "battery_discharge_mw": value, "battery_energy_mwh": 2,
                    "renewable_used_mw": 1, "renewable_curtailed_mw": 0,
                    "grid_import_mw": 1, "grid_export_mw": 0, "hydro_power_mw": 5,
                    "hydro_turbine_flow_m3s": 6, "hydro_storage_hm3": 9,
                    "hydro_reservoir_elevation_masl": 709, "hydro_spill_flow_m3s": 0})
    store.register_run_artifact(run_id=run["id"], artifact_type="asset_dispatch_csv", path=str(path),
        display_name="asset_dispatch.csv", media_type="text/csv")
    store.mark_run_succeeded(run["id"], exit_code=0, stdout="", stderr="",
        success_payload={"termination_status": "OPTIMAL"}, output_dir=str(path.parent), summary_path=None)
    return path
