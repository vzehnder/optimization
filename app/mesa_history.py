"""Read-only run history in the same context as mesa results."""

from datetime import datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from pydantic import BaseModel, Field

from app.optimization_mesa import MesaRun, _frozen_timezone


class MesaHistoryRun(MesaRun):
    status: str
    created_at: str
    range_start: str | None = None
    range_end: str | None = None
    variant_id: int | None = None
    source_scenario_version_id: int | None = None
    variant_revision_id: int | None = None
    options: dict = Field(default_factory=dict)


class MesaHistoryResponse(BaseModel):
    case_id: int
    runs: list[MesaHistoryRun]
    revisions: list[dict] = Field(default_factory=list)
    unassigned_runs: list[MesaHistoryRun] = Field(default_factory=list)


def read_history(store, *, scenario_id, case_id, variant_id):
    case = store.get_or_create_case_for_scenario(scenario_id)
    if case["id"] != case_id:
        raise KeyError("El caso no pertenece al escenario.")
    variant = store.get_case_input_variant_for_case(case_id, variant_id)
    from app.variant_revisions import ensure_revision, revisions
    ensure_revision(store, scenario_id, variant_id)
    items, unassigned = [], []
    for run in store.list_scenario_runs(scenario_id):
        version = store.get_scenario_version(run["scenario_version_id"])
        document = version["system_case_json"]
        metadata = {**version["generation_metadata"], **run.get("materialized_lineage", {})}
        contract = document.get("schema_version")
        if contract not in {"bess_system_dispatch.v1", "bess_system_dispatch.v2", "bess_system_dispatch.v3"}:
            continue
        origin = metadata.get("input_variant")
        hydraulic = metadata.get("mesa_hydraulic_execution") if contract == "bess_system_dispatch.v3" else None
        if origin and origin.get("id") != variant_id:
            continue
        zone = _frozen_timezone(store, metadata)
        start = end = None
        periods = document.get("time_series", [])
        if periods:
            first = datetime.fromisoformat(periods[0]["timestamp"])
            last = datetime.fromisoformat(periods[-1]["timestamp"])
            if zone and first.tzinfo is None:
                first, last = first.replace(tzinfo=ZoneInfo(zone)), last.replace(tzinfo=ZoneInfo(zone))
            duration = timedelta(hours=float(periods[-1]["duration_hours"]))
            finish = ((last.astimezone(timezone.utc) + duration).astimezone(last.tzinfo)
                      if last.tzinfo else last + duration)
            start, end = first.isoformat(), finish.isoformat()
        item = dict(id=run["id"], scenario_version_id=version["id"], model_contract=contract,
            timezone=zone, status=run["status"], created_at=run["created_at"], range_start=start, range_end=end,
            variant_id=origin.get("id") if origin else None,
            variant_revision_id=metadata.get("variant_revision_id"),
            options=metadata.get("hydraulic_simulation", metadata.get("mesa_execution", {})),
            source_scenario_version_id=metadata.get("source_scenario_version_id"))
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
