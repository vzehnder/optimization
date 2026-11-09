"""Create an independent sensitivity variant with scaled natural inflows.

Copies the saved variant and publishes synthetic inflow inputs for the copy.
Preserves the reference network, parameters, other inputs and historical runs.
The complete operation is atomic; an existing name is never overwritten.
"""
import argparse
from contextlib import contextmanager
from copy import deepcopy
from datetime import datetime, timedelta
import json
import math
from pathlib import Path
import sys

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from app.persistence import AnalystStore
from app.mesa_hydraulic_execution import MesaHydraulicRequest, prepare
from app.variant_revisions import current, ensure_revision, lock_execution


@contextmanager
def variant_transaction(store):
    with store._lock, store._run_materialization_transaction():
        nested = getattr(store, "_mesa_transaction_active", False)
        store._mesa_transaction_active = True
        try:
            yield
        finally:
            store._mesa_transaction_active = nested


def create_variant(store, scenario_id, source_variant_id, name, factor=0.95):
    if not math.isfinite(factor) or factor <= 0 or factor == 1:
        raise ValueError("El factor debe ser positivo, finito y distinto de 1.")
    actor = "codex:inflow-sensitivity"
    with variant_transaction(store):
        case = store.get_or_create_case_for_scenario(scenario_id)
        store.get_case_input_variant_for_case(case["id"], source_variant_id)
        lock_execution(store, scenario_id, source_variant_id)
        if any(v["display_name"] == name for v in store.list_case_input_variants(case["id"])):
            raise ValueError("Ya existe una variante con ese nombre; no se modificó.")
        source = ensure_revision(store, scenario_id, source_variant_id)
        base_id = source["configuration"]["base_scenario_version_id"]
        if not base_id:
            raise ValueError("Guarda una red de referencia en la variante antes de duplicarla.")
        base = store.get_scenario_version(base_id)["system_case_json"]
        rows = base["time_series"]
        start = rows[0]["timestamp"]
        end = (datetime.fromisoformat(rows[-1]["timestamp"].replace("Z", "+00:00"))
               + timedelta(hours=rows[-1]["duration_hours"])).isoformat()
        request = dict(case_id=case["id"], range_start=start, range_end=end,
                       resolution_hours=rows[0]["duration_hours"])
        original, _, _ = prepare(store, scenario_id, MesaHydraulicRequest(variant_id=source_variant_id, **request))
        expected = deepcopy(original)
        for row in expected["time_series"]:
            row["natural_inflow_m3s"] = {key: value * factor for key, value in row.get("natural_inflow_m3s", {}).items()}
        inflows = sorted({key for row in original["time_series"] for key in row.get("natural_inflow_m3s", {})})
        if not inflows or expected == original:
            raise ValueError("La variante no tiene aportes distintos de cero que permitan esta prueba.")
        project_id = store.get_scenario(scenario_id)["project_id"]
        objects = {o["object_key"]: o for o in store.list_linkable_objects(project_id=project_id)
                   if o["object_kind"] == "hydraulic_node"}
        missing = set(inflows) - objects.keys()
        if missing:
            raise ValueError(f"Faltan objetos hidráulicos para: {sorted(missing)}")
        clone = store.clone_case_input_variant(case_id=case["id"], source_variant_id=source_variant_id,
                                              display_name=name, created_by=actor)
        periods = []
        for row in original["time_series"]:
            instant = datetime.fromisoformat(row["timestamp"].replace("Z", "+00:00"))
            periods.append({"timestamp_start": instant.isoformat(),
                "timestamp_end": (instant + timedelta(hours=row["duration_hours"])).isoformat(),
                "duration_hours": row["duration_hours"]})
        collection = store.read_case_bindings(scenario_id=scenario_id, variant_id=clone["id"])
        operations, summary = [], []
        for entity in inflows:
            values = [row.get("natural_inflow_m3s", {}).get(entity, 0) * factor for row in original["time_series"]]
            receipt = store.publish_canonical_set_revision(project_id=project_id,
                name=f"{name} · {entity}", data_class_key="synthetic", timezone="UTC",
                signals=[{"series_key": "inflow", "display_name": f"Aporte natural · {entity}",
                    "semantic_type_key": "natural_inflow", "unit_key": "m3_per_s", "signal_role": "input", "aggregation": "mean"}],
                periods=periods, values={"inflow": values}, actor=actor)
            obj = objects[entity]
            binding = next((b for b in collection["items"] if b["status"] == "active"
                and b["object"]["id"] == obj["id"] and b["binding_role"]["key"] == "natural_inflow"), None)
            operation = {"client_operation_id": entity, "action": "replace" if binding else "create",
                "linkable_object_id": obj["id"], "binding_role_key": "natural_inflow",
                "signal_id": receipt["signal_ids"]["inflow"],
                "revision": {"mode": "current", "revision_id": receipt["revision_id"], "content_hash": receipt["content_hash"]},
                "catalog_association_id": None, "reason_code": "variant_input_selected",
                "reason_text": f"Sensibilidad sintética: aporte de variante #{source_variant_id}, revisión #{source['id']}, multiplicado por {factor}"}
            if binding:
                operation.update(binding_id=binding["binding_id"], expected_lifecycle_revision=binding["lifecycle_revision"])
            operations.append(operation)
            summary.append({"entity": entity, "periods": len(values), "factor": factor,
                            "min": min(values), "max": max(values)})
        batch = {"expected_bindings_revision": collection["meta"]["bindings_revision"], "operations": operations}
        preview = store.prevalidate_case_binding_batch(scenario_id=scenario_id, variant_id=clone["id"],
                                                       document=batch, actor_class="internal")
        key = f"inflow-sensitivity-{clone['id']}"
        store.commit_case_binding_batch(scenario_id=scenario_id, variant_id=clone["id"], document=batch,
            actor_user={"id": None, "email": actor, "role": "analyst"}, actor_class="internal", request_id=key,
            prevalidation_token=preview["prevalidation_token"], if_match=preview["commit_etag"], idempotency_key=key, confirmed=True)
        actual, _, _ = prepare(store, scenario_id, MesaHydraulicRequest(variant_id=clone["id"], **request))
        checked = deepcopy(actual)
        for original_row, checked_row in zip(expected["time_series"], checked["time_series"], strict=True):
            wanted = original_row["natural_inflow_m3s"]
            got = checked_row["natural_inflow_m3s"]
            # Duration-weighted resampling can differ by a floating-point ULP.
            if wanted.keys() != got.keys() or any(not math.isclose(value, got[key], rel_tol=1e-12, abs_tol=1e-12)
                                                  for key, value in wanted.items()):
                raise ValueError("Los aportes de la copia no coinciden con el factor solicitado; se revierte la operación.")
            checked_row["natural_inflow_m3s"] = wanted
        if checked != expected:
            raise ValueError("Cambió una entrada distinta de los aportes; se revierte la operación.")
        if current(store, source_variant_id) != source:
            raise ValueError("La revisión original cambió durante la copia; se revierte la operación.")
        revision = current(store, clone["id"])
    return {"scenario_id": scenario_id, "case_id": case["id"], "variant_id": clone["id"], "name": name,
            "revision_number": revision["revision_number"], "source_variant_id": source_variant_id,
            "source_revision_id": source["id"], "base_scenario_version_id": base_id, "series": summary}


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--scenario", type=int, required=True)
    parser.add_argument("--source-variant", type=int, required=True)
    parser.add_argument("--name", required=True)
    parser.add_argument("--factor", type=float, default=0.95)
    args = parser.parse_args()
    store = AnalystStore()
    try:
        print(json.dumps(create_variant(store, args.scenario, args.source_variant, args.name, args.factor), ensure_ascii=True))
    finally:
        store.close()
