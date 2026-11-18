"""Explicit dated test readings; never infer a real state from model parameters."""
from copy import deepcopy

from app.variant_revisions import ensure_revision, _record


def seed_initial_reading(store, fixture, *, hydraulic=False):
    scenario_id, variant_id = fixture["scenario"]["id"], fixture["variant"]["id"]
    kind, entity = ("hydraulic_node", "reservoir") if hydraulic else ("component:battery", "battery_1")
    obj = next(o for o in store.list_linkable_objects(project_id=fixture["project"]["id"])
               if o["object_type_key"] == kind and o["object_key"] == entity)
    signal_key = "reservoir_volume_hm3" if hydraulic else "battery_energy_mwh"
    # These fixtures stipulate readings at two instants, independently of the
    # inherited model. Changing initial parameters must not alter the readings.
    points = ({"2026-10-20T00:00:00+00:00": 10, "2026-10-20T01:00:00+00:00": 10} if hydraulic else
              {"2026-10-20T03:00:00+00:00": 4, "2026-10-20T04:00:00+00:00": 4})
    revision = ensure_revision(store, scenario_id, variant_id)
    config = deepcopy(revision["configuration"])
    config.setdefault("real_adjustments", {})[f"{obj['id']}:{signal_key}"] = {
        "points": points, "token": "fixture-state", "created_at": "2026-10-20T00:00:00+00:00",
        "created_by": "measurement-fixture", "reason": "Lecturas puntuales de prueba",
        "changes": [{"at": at, "value": value} for at, value in points.items()]}
    with store._lock, store._run_materialization_transaction():
        _record(store, variant_id, config, "measurement-fixture", revision)
