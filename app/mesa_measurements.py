"""Authorized current measurement metadata from catalog or object-owned sources."""
from app.object_time_series import ObjectSeriesError


def measurement_detail(store, scenario_id, object_id, signal_id):
    try:
        return store.read_catalog_input_detail(signal_id)
    except KeyError:
        project_id = store.get_scenario(scenario_id)["project_id"]
        try:
            local = store.read_object_series(project_id=project_id, linkable_object_id=object_id, signal_id=signal_id)
        except ObjectSeriesError as error:
            raise KeyError("La medición no pertenece al activo autorizado.") from error
        if local["availability"] != "ready":
            raise ValueError("La medición del activo no está publicada o está archivada.")
        revision = store.read_canonical_revision(local["current_revision"]["revision_id"], with_values=False)
        signal = next(s for s in revision["signals"] if s["signal_id"] == signal_id)
        catalog = store.get_time_series_classification_catalog()
        contract = {"aggregation": signal["aggregation"], "signal_role": signal["signal_role"]}
        for field, table, key in (("semantic_type", "time_series_semantic_types", "semantic_key"),
                                  ("unit", "measurement_units", "unit_key"), ("data_class", "time_series_data_classes", "data_class_key")):
            value = signal[f"{field}_key"] if field != "data_class" else revision["data_class_key"]
            descriptor = next(item for item in catalog[table] if item[key] == value)
            contract[field] = {"key": value, "status": descriptor["status"]}
        return {"identity": {"series_key": local["object_series_key"], "display_name": local["display_name"], "status": "active"},
                "owner": local["owner"], "set": {"id": local["set_id"], "status": local["set_status"], "visibility_scope": "project"},
                "contract": contract, "current_revision": {"id": revision["id"]}}


def local_measurement_ids(store, scenario_id, object_id):
    cursor = None
    while True:
        page = store.read_object_time_series_context(project_id=store.get_scenario(scenario_id)["project_id"],
            linkable_object_id=object_id, filters={"kind": "object_specific"}, limit=100, cursor=cursor)
        yield from (item["signal_id"] for item in page["items"] if item["source_kind"] == "object_specific")
        cursor = page["page"]["next_cursor"]
        if not cursor:
            return
