"""Attach synthetic hourly CMg to each plant of an explicitly selected variant.

Keeps existing plant price bindings. Creates a validated base from the current
diagram only when the variant has no base, and never changes historical runs.
"""
import argparse
from datetime import datetime, timedelta
import json
import math
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.persistence import AnalystStore, build_hydraulic_diagram_layout_snapshot
from app.validation import JuliaValidationService
from app.variant_revisions import ensure_revision, save_variant, VariantSaveRequest
from app.mesa_hydraulic_execution import MesaHydraulicRequest, prepare


def seed(store, scenario_id, variant_id):
    scenario = store.get_scenario(scenario_id)
    case = store.get_or_create_case_for_scenario(scenario_id)
    store.get_case_input_variant_for_case(case["id"], variant_id)
    actor = "codex:synthetic-plant-cmg"
    revision = ensure_revision(store, scenario_id, variant_id)
    base_id = revision["configuration"]["base_scenario_version_id"]
    document = (store.get_scenario_version(base_id)["system_case_json"] if base_id
                else store.generate_hydraulic_v3_preview(scenario_id))
    validated = JuliaValidationService(timeout_seconds=120).validate_text(json.dumps(document))
    if not validated.ok:
        raise ValueError(validated.message)
    periods = []
    for row in document["time_series"]:
        start = datetime.fromisoformat(row["timestamp"].replace("Z", "+00:00"))
        periods.append({"timestamp_start": start.isoformat(),
            "timestamp_end": (start + timedelta(hours=row["duration_hours"])).isoformat(), "duration_hours": row["duration_hours"]})
    with store._lock, store._run_materialization_transaction():
        if not base_id:
            base = store.create_scenario_version(scenario_id=scenario_id, system_case_json=document,
                validation_payload=validated.payload, generation_metadata={"kind": "hydraulic_diagram_v3", "source_case_id": case["id"], "created_by": actor})
            base_id = base["id"]
            diagram = store.get_hydraulic_diagram(scenario_id)
            store.persist_scenario_version_hydraulic_diagram_snapshot(scenario_version_id=base_id,
                layout_snapshot=build_hydraulic_diagram_layout_snapshot(diagram), source_case_id=case["id"], layout_key=diagram["layout"]["layout_key"])
        params = {**revision["configuration"]["parameters"], "objective": "market_value"}
        save_variant(store, scenario_id, variant_id, VariantSaveRequest(case_id=case["id"],
            expected_revision_id=revision["id"], base_scenario_version_id=base_id, parameters=params), actor)
        objects = {o["object_key"]: o for o in store.list_linkable_objects(project_id=scenario["project_id"]) if o["object_kind"] == "hydraulic_plant"}
        bindings = store.read_case_bindings(scenario_id=scenario_id, variant_id=variant_id)
        operations, summary = [], []
        for index, plant in enumerate(document["hydraulic_network"]["plants"]):
            if plant.get("non_modeled", False) or not plant.get("units"):
                continue
            obj = objects[plant["id"]]
            if any(b["status"] == "active" and b["object"]["id"] == obj["id"] and b["binding_role"]["key"] == "hydraulic_plant_price" for b in bindings["items"]):
                summary.append({"plant": plant["id"], "status": "existing_binding_preserved"})
                continue
            values = []
            for i, period in enumerate(periods):
                hour = datetime.fromisoformat(period["timestamp_start"]).hour
                # Different daily profiles, seasonal variation, and occasional
                # negative midday prices; all explicitly labeled synthetic.
                price = 38 + index * 9 + 18 * math.cos((hour - 20 - index) * math.pi / 12) + 5 * math.sin(i * math.pi / (24 * 14))
                if i // 24 % 9 == 4 and 11 <= hour <= 14:
                    price = -8 + index * 3
                values.append(round(price, 2))
            receipt = store.publish_canonical_set_revision(project_id=scenario["project_id"],
                name=f"CMg sintético de ejemplo · {plant['id']}", data_class_key="synthetic", timezone="UTC",
                signals=[{"series_key": "cmg", "display_name": f"CMg de ejemplo {plant['id']}", "semantic_type_key": "energy_price",
                    "unit_key": "usd_per_mwh", "signal_role": "input", "aggregation": "mean"}],
                periods=periods, values={"cmg": values}, actor=actor)
            operations.append({"client_operation_id": plant["id"], "action": "create", "linkable_object_id": obj["id"],
                "binding_role_key": "hydraulic_plant_price", "signal_id": receipt["signal_ids"]["cmg"],
                "revision": {"mode": "current", "revision_id": receipt["revision_id"], "content_hash": receipt["content_hash"]},
                "catalog_association_id": None, "reason_code": "variant_input_selected", "reason_text": "CMg sintético solicitado para probar el proyecto ejemplo"})
            summary.append({"plant": plant["id"], "signal_id": receipt["signal_ids"]["cmg"], "periods": len(periods), "min": min(values), "max": max(values)})
        if operations:
            batch = {"expected_bindings_revision": bindings["meta"]["bindings_revision"], "operations": operations}
            preview = store.prevalidate_case_binding_batch(scenario_id=scenario_id, variant_id=variant_id, document=batch, actor_class="internal")
            key = f"example-cmg-{scenario_id}-{variant_id}-{revision['id']}"
            store.commit_case_binding_batch(scenario_id=scenario_id, variant_id=variant_id, document=batch,
                actor_user={"id": None, "email": actor, "role": "admin"}, actor_class="internal", request_id=key,
                prevalidation_token=preview["prevalidation_token"], if_match=preview["commit_etag"], idempotency_key=key, confirmed=True)
        prepared, _, _ = prepare(store, scenario_id, MesaHydraulicRequest(case_id=case["id"], variant_id=variant_id,
            range_start=periods[0]["timestamp_start"], range_end=periods[-1]["timestamp_end"], resolution_hours=periods[0]["duration_hours"]))
        check = JuliaValidationService(timeout_seconds=120).validate_text(json.dumps(prepared))
        if not check.ok:
            raise ValueError(check.message)
    return {"project_id": scenario["project_id"], "scenario_id": scenario_id, "variant_id": variant_id,
        "base_scenario_version_id": base_id, "start": periods[0]["timestamp_start"], "end": periods[-1]["timestamp_end"], "series": summary}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--scenario", type=int, required=True)
    parser.add_argument("--variant", type=int, required=True)
    args = parser.parse_args()
    store = AnalystStore()
    try:
        print(json.dumps(seed(store, args.scenario, args.variant), ensure_ascii=True))
    finally:
        store.close()
