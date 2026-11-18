"""Read-only run history in the same context as mesa results."""

from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from pydantic import BaseModel, Field

from app.optimization_mesa import MesaRun, _frozen_timezone
from app.mesa_modes import operating_mode
from app.mesa_replicas import ProductionHistory, history_records, history_state
from app.mesa_runtime import execution_environment


class MesaHistoryRun(MesaRun):
    status: str
    created_at: str
    range_start: str | None = None
    range_end: str | None = None
    variant_id: int | None = None
    source_scenario_version_id: int | None = None
    variant_revision_id: int | None = None
    options: dict = Field(default_factory=dict)
    production_history: ProductionHistory | None = None


class MesaHistoryResponse(BaseModel):
    case_id: int
    runs: list[MesaHistoryRun]
    revisions: list[dict] = Field(default_factory=list)
    unassigned_runs: list[MesaHistoryRun] = Field(default_factory=list)


def read_history(store, *, scenario_id, case_id, variant_id, artifact_root):
    case = store.get_or_create_case_for_scenario(scenario_id)
    if case["id"] != case_id:
        raise KeyError("El caso no pertenece al escenario.")
    variant = store.get_case_input_variant_for_case(case_id, variant_id)
    from app.variant_revisions import ensure_revision, revisions
    ensure_revision(store, scenario_id, variant_id)
    items, unassigned = [], []
    mode = operating_mode(store, case_id, variant_id)
    records = history_records(store, case_id) if mode == "production" else {}
    environments = {}
    for run in store.list_scenario_runs(scenario_id):
        if run["purpose"] != mode:
            continue
        version = store.get_scenario_version(run["scenario_version_id"])
        document = version["system_case_json"]
        metadata = {**version["generation_metadata"], **run.get("materialized_lineage", {})}
        contract = document.get("schema_version")
        if mode != "production" and contract not in {"bess_system_dispatch.v1", "bess_system_dispatch.v2", "bess_system_dispatch.v3"}:
            continue
        origin = metadata.get("input_variant")
        if origin and origin.get("id") != variant_id:
            continue
        zone = (metadata.get("production_grid", {}).get("timezone") if mode == "production" else _frozen_timezone(store, metadata))
        if contract == "bess_system_dispatch.v3" and mode == "production":
            zone = "UTC"
        start = end = None
        periods = document.get("time_series", [])
        if periods and all(p.get("timestamp") and p.get("duration_hours") for p in (periods[0], periods[-1])):
            first = datetime.fromisoformat(periods[0]["timestamp"])
            last = datetime.fromisoformat(periods[-1]["timestamp"])
            if zone and first.tzinfo is None:
                first, last = first.replace(tzinfo=ZoneInfo(zone)), last.replace(tzinfo=ZoneInfo(zone))
            duration = timedelta(hours=float(periods[-1]["duration_hours"]))
            finish = ((last.astimezone(timezone.utc) + duration).astimezone(last.tzinfo)
                      if last.tzinfo else last + duration)
            start, end = first.isoformat(), finish.isoformat()
        item = dict(id=run["id"], scenario_version_id=version["id"], model_contract=contract or "desconocido", purpose=run["purpose"],
            timezone=zone, status=run["status"], created_at=run["created_at"], range_start=start, range_end=end,
            variant_id=origin.get("id") if origin else None,
            variant_revision_id=metadata.get("variant_revision_id"),
            options=metadata.get("hydraulic_simulation", metadata.get("mesa_execution", {})),
            source_scenario_version_id=metadata.get("source_scenario_version_id"))
        if mode == "production":
            if contract not in environments:
                environments[contract] = execution_environment(contract)
            item["production_history"] = history_state(store, run, version, records.get(run["id"]),
                                                       environments[contract], artifact_root)
        items.append(item)
        if not origin:
            unassigned.append(item)
    history = revisions(store, variant_id)
    for revision in history:
        grouped = {}
        for run in items:
            if run["variant_revision_id"] == revision["id"]:
                group = grouped.setdefault(run["scenario_version_id"], {"scenario_version_id": run["scenario_version_id"],
                    "range_start": run["range_start"], "range_end": run["range_end"], "options": run["options"], "runs": []})
                group["runs"].append(run)
        revision["versions"] = list(grouped.values())
    return dict(case_id=case_id, runs=items, revisions=history, unassigned_runs=unassigned)
