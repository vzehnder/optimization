"""Add rule ports by canonical keys without reserving IDs used by custom types."""
from app.time_series_classification import ClassificationContractDriftError


def seed_rule_classification(store):
    tables = ("time_series_semantic_types", "time_series_binding_roles", "time_series_role_compatibilities")
    if store.database_backend == "postgresql":
        store.connection.execute("LOCK TABLE " + ", ".join((*tables, "measurement_dimensions", "measurement_units")) + " IN SHARE ROW EXCLUSIVE MODE")
    at = "2026-09-22T00:00:00+00:00"
    audit = {"created_at": at, "created_by": "reg-003"}

    def ensure(table, key, contract, labels):
        where = " AND ".join(f"{column} = ?" for column in key)
        row = store.connection.execute(f"SELECT * FROM {table} WHERE {where}", tuple(key.values())).fetchone()
        if row is not None:
            for field, expected in contract.items():
                if row[field] != expected:
                    raise ClassificationContractDriftError(context={"catalog": table, "key": str(key), "field": field, "expected": expected, "actual": row[field]})
            return row["id"]
        identity = store.connection.execute(f"SELECT COALESCE(MAX(id), 0) + 1 AS id FROM {table}").fetchone()["id"]
        document = {"id": identity, **key, **contract, **labels, "status": "active"}
        store.connection.execute(f"INSERT INTO {table} ({', '.join(document)}) VALUES ({', '.join('?' for _ in document)})", tuple(document.values()))
        if store.database_backend == "postgresql":
            store.connection.execute(f"SELECT setval(pg_get_serial_sequence('{table}', 'id'), GREATEST(MAX(id), nextval(pg_get_serial_sequence('{table}', 'id'))), true) FROM {table}")
        return identity

    def identity(table, key, value):
        return store.connection.execute(f"SELECT id FROM {table} WHERE {key} = ?", (value,)).fetchone()["id"]

    # New ports use natural keys: installed catalogs already have custom/rule IDs
    # immediately after the original fixed seed rows.
    price_semantic = store.connection.execute("SELECT * FROM time_series_semantic_types WHERE semantic_key = ?", ("energy_price",)).fetchone()
    price_role = ensure(tables[1], {"role_key": "hydraulic_plant_price"},
        {"dimension_id": price_semantic["dimension_id"], "canonical_unit_id": price_semantic["canonical_unit_id"],
         "association_allowed": 1, "execution_allowed": 1, "execution_contract_key": "price_usd_per_mwh", "is_system": 1},
        {"display_name": "CMg de la central"})
    ensure(tables[2], {"semantic_type_id": price_semantic["id"], "binding_role_id": price_role,
        "object_type_id": identity("linkable_object_types", "object_type_key", "hydraulic_plant"), "rule_version": 1},
        {"association_allowed": 1, "execution_allowed": 1},
        {"supersedes_rule_id": None, "created_at": "2026-11-03T00:00:00+00:00", "created_by": "mesa-plant-cmg",
         "archived_at": None, "archived_by": None})

    volume = ensure("measurement_dimensions", {"dimension_key": "volume"}, {"value_kind": "numeric"}, {"display_name": "Volume"})
    ensure("measurement_units", {"unit_key": "hm3"}, {"dimension_id": volume, "physical_dimension": "volume"}, {"symbol": "hm³"})
    ensure("measurement_units", {"unit_key": "m3"}, {"dimension_id": volume, "physical_dimension": "volume"}, {"symbol": "m³"})
    energy = ensure("measurement_dimensions", {"dimension_key": "energy"}, {"value_kind": "numeric"}, {"display_name": "Energy"})
    ensure("measurement_units", {"unit_key": "mwh"}, {"dimension_id": energy, "physical_dimension": "energy"}, {"symbol": "MWh"})
    # Observed states are instantaneous samples, never interval averages or
    # battery reserve targets. They use the existing canonical ingestion path.
    for key, label, dimension_id, unit_key in (
        ("stored_energy", "Energía almacenada", energy, "mwh"),
        ("reservoir_volume", "Volumen de embalse", volume, "hm3"),
    ):
        ensure(tables[0], {"semantic_key": key},
            {"dimension_id": dimension_id, "canonical_unit_id": identity("measurement_units", "unit_key", unit_key),
             "value_kind": "numeric", "default_aggregation": "last", "validation_rules_json": '{"minimum":0}', "is_system": 1},
            {"display_name": label, "description": "Observed state at the explicitly declared period boundary.",
             "created_at": "2026-11-17T00:00:00+00:00", "created_by": "mesa-mod-004",
             "updated_at": "2026-11-17T00:00:00+00:00", "updated_by": "mesa-mod-004"})
    length = ensure("measurement_dimensions", {"dimension_key": "length"}, {"value_kind": "numeric"}, {"display_name": "Length"})
    ensure("measurement_units", {"unit_key": "m"}, {"dimension_id": length, "physical_dimension": "length"}, {"symbol": "m"})
    for key, label, dimension, unit, aggregation, rules in (
        ("bess_discharge_power", "Potencia de descarga BESS", "power", "mw", "mean", '{"minimum":0}'),
        ("bess_charge_power", "Potencia de carga BESS", "power", "mw", "mean", '{"minimum":0}'),
        ("renewable_generation", "Generación renovable utilizada", "power", "mw", "mean", '{"minimum":0}'),
        ("renewable_curtailment", "Generación renovable vertida", "power", "mw", "mean", '{"minimum":0}'),
        ("hydro_generation", "Potencia hidráulica medida", "power", "mw", "mean", '{"minimum":0}'),
        ("hydro_turbine_flow", "Caudal turbinado medido", "flow", "m3_per_s", "mean", '{"minimum":0}'),
        ("hydro_spill_flow", "Caudal vertido medido", "flow", "m3_per_s", "mean", '{"minimum":0}'),
        ("hydraulic_flow", "Caudal del tramo medido", "flow", "m3_per_s", "mean", '{"minimum":0}'),
        ("reservoir_elevation", "Cota del embalse medida", "length", "m", "last", '{}'),
    ):
        ensure(tables[0], {"semantic_key": key},
            {"dimension_id": identity("measurement_dimensions", "dimension_key", dimension),
             "canonical_unit_id": identity("measurement_units", "unit_key", unit),
             "value_kind": "numeric", "default_aggregation": aggregation, "validation_rules_json": rules, "is_system": 1},
            {"display_name": label, "description": "Observed operation with explicit interval or state convention.",
             "created_at": "2026-11-18T00:00:00+00:00", "created_by": "mesa-mod-007",
             "updated_at": "2026-11-18T00:00:00+00:00", "updated_by": "mesa-mod-007"})
    # These catalog associations permit measured operation, never model inputs.
    for semantic_key, object_types in (
        ("bess_discharge_power", ("component:battery",)),
        ("bess_charge_power", ("component:battery",)),
        ("stored_energy", ("component:battery",)),
        ("renewable_generation", ("component:renewable",)),
        ("renewable_curtailment", ("component:renewable",)),
        ("reservoir_volume", ("component:hydro", "hydraulic_node")),
        ("reservoir_elevation", ("component:hydro", "hydraulic_node")),
        ("hydro_generation", ("component:hydro", "hydraulic_plant", "hydraulic_unit")),
        ("hydro_turbine_flow", ("component:hydro", "hydraulic_plant", "hydraulic_unit")),
        ("hydro_spill_flow", ("component:hydro", "hydraulic_node")),
        ("hydraulic_flow", ("hydraulic_reach",)),
    ):
        semantic = store.connection.execute("SELECT * FROM time_series_semantic_types WHERE semantic_key = ?", (semantic_key,)).fetchone()
        role = ensure(tables[1], {"role_key": f"observed_{semantic_key}"},
            {"dimension_id": semantic["dimension_id"], "canonical_unit_id": semantic["canonical_unit_id"],
             "association_allowed": 1, "execution_allowed": 0, "execution_contract_key": None, "is_system": 1},
            {"display_name": f"Medición: {semantic['display_name']}"})
        for object_type_key in object_types:
            ensure(tables[2], {"semantic_type_id": semantic["id"], "binding_role_id": role,
                "object_type_id": identity("linkable_object_types", "object_type_key", object_type_key), "rule_version": 1},
                {"association_allowed": 1, "execution_allowed": 0},
                {"supersedes_rule_id": None, "created_at": "2026-11-18T00:00:00+00:00", "created_by": "mesa-mod-007",
                 "archived_at": None, "archived_by": None})
    for key, unit_key, symbol in (("time", "h", "h"), ("power_ramp", "mw_per_h", "MW/h"),
                                  ("flow_ramp", "m3_per_s_per_h", "m³/s por hora")):
        dimension_id = ensure("measurement_dimensions", {"dimension_key": key}, {"value_kind": "numeric"}, {"display_name": key})
        ensure("measurement_units", {"unit_key": unit_key}, {"dimension_id": dimension_id, "physical_dimension": key}, {"symbol": symbol})

    dimension = identity("measurement_dimensions", "dimension_key", "dimensionless")
    unit = identity("measurement_units", "unit_key", "dimensionless")
    availability = ensure(tables[0], {"semantic_key": "availability_factor"},
        {"dimension_id": dimension, "canonical_unit_id": unit, "value_kind": "numeric", "default_aggregation": "mean",
         "validation_rules_json": '{"minimum":0,"maximum":1}', "is_system": 1},
        {"display_name": "Availability factor", "description": "Known available fraction of a component's capacity.",
         **audit, "updated_at": at, "updated_by": "reg-003"})
    object_type = identity("linkable_object_types", "object_type_key", "hydraulic_unit")
    for key, dimension_key, unit_key, semantics in (
        ("rule_inflow", "flow", "m3_per_s", [identity(tables[0], "semantic_key", key) for key in ("natural_inflow", "hydro_inflow")]),
        ("rule_availability", "dimensionless", "dimensionless", [availability]),
    ):
        role = ensure(tables[1], {"role_key": key},
            {"dimension_id": identity("measurement_dimensions", "dimension_key", dimension_key),
             "canonical_unit_id": identity("measurement_units", "unit_key", unit_key),
             "association_allowed": 1, "execution_allowed": 1, "execution_contract_key": "component_rule_input", "is_system": 1},
            {"display_name": key.replace("_", " ").title()})
        for target_type in (object_type, identity("linkable_object_types", "object_type_key", "hydraulic_reach"),
                            identity("linkable_object_types", "object_type_key", "component:hydro")):
            for semantic in semantics:
                ensure(tables[2], {"semantic_type_id": semantic, "binding_role_id": role, "object_type_id": target_type, "rule_version": 1},
                    {"association_allowed": 1, "execution_allowed": 1},
                    {"supersedes_rule_id": None, **audit, "archived_at": None, "archived_by": None})
    at = "2026-09-24T00:00:00+00:00"
    audit = {"created_at": at, "created_by": "reg-012"}
    battery_type = identity("linkable_object_types", "object_type_key", "component:battery")
    reserve = ensure(tables[0], {"semantic_key": "battery_energy_reserve"},
        {"dimension_id": energy, "canonical_unit_id": identity("measurement_units", "unit_key", "mwh"),
         "value_kind": "numeric", "default_aggregation": "mean", "validation_rules_json": '{"minimum":0}', "is_system": 1},
        {"display_name": "Reserva de energía de batería", "description": "Minimum end-of-period energy target for each interval.",
         **audit, "updated_at": at, "updated_by": "reg-012"})
    reserve_role = ensure(tables[1], {"role_key": "rule_energy_reserve"},
        {"dimension_id": energy, "canonical_unit_id": identity("measurement_units", "unit_key", "mwh"),
         "association_allowed": 1, "execution_allowed": 1, "execution_contract_key": "component_rule_input", "is_system": 1},
        {"display_name": "Reserva de energía al final del período"})
    for semantic, role in ((reserve, reserve_role), (availability, identity(tables[1], "role_key", "rule_availability"))):
        ensure(tables[2], {"semantic_type_id": semantic, "binding_role_id": role, "object_type_id": battery_type, "rule_version": 1},
            {"association_allowed": 1, "execution_allowed": 1},
            {"supersedes_rule_id": None, **audit, "archived_at": None, "archived_by": None})
    for kind in ("grid", "renewable"):
        ensure(tables[2], {"semantic_type_id": availability,
               "binding_role_id": identity(tables[1], "role_key", "rule_availability"),
               "object_type_id": identity("linkable_object_types", "object_type_key", "component:" + kind), "rule_version": 1},
            {"association_allowed": 1, "execution_allowed": 1},
            {"supersedes_rule_id": None, "created_at": "2026-09-25T00:00:00+00:00", "created_by": "reg-013",
             "archived_at": None, "archived_by": None})
