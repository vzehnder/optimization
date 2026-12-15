"""Read-only plant revenue at the close of each executed dispatch interval."""
from itertools import groupby

from app.mesa_excel_inputs import ACTUAL_GENERATION
from app.mesa_real_layers import identity
from app.optimization_mesa import _cover_series, _instant


def _actual_power(component, periods, store, scenario_id, config, production, excel):
    """Mean measured MW over each complete run interval, including effective corrections."""
    kind, entity = component["entity_type"], component["entity_id"]
    key = identity(component["linkable_object_id"], "hydro_generation_power_mw")
    source = config.get("operational_measurements", {}).get(key)
    if excel and excel.source == "postgresql":
        source = None
    corrections = config.get("real_adjustments", {}).get(key, {}).get("points", {})
    if not source and not corrections:
        if excel:
            for start, end in periods:
                yield excel.mean_generation(kind, entity, start, end)
        return
    if not production:
        raise ValueError("Falta la configuración de producción para alinear la medición de la planta.")

    from app.mesa_variant_template import TemplateColumn, interval_cells, measured_generation_rows
    column = TemplateColumn(kind, entity, component["name"], "MW", component["linkable_object_id"])
    for step, group in groupby(periods, key=lambda period: period[1] - period[0]):
        intervals = list(group)
        grid = intervals[0][0], step, len(intervals)
        rows = measured_generation_rows(store, scenario_id, column, source, corrections, production, excel, grid)
        means = interval_cells(rows, grid, ACTUAL_GENERATION)
        for index in range(len(intervals)):
            yield means.get(index)


def append_plant_revenues(component, run, store, scenario_id, config, production, excel, range_start, range_end):
    sources = {s["signal_key"]: s for s in [component["series"], *component.get("additional_series", [])]}
    price = sources.get("price_usd_per_mwh", {})
    dispatch = sources.get("hydro_generation_power_mw", {})
    prices = price.get("points", []) if run and price.get("run_id") == run["id"] else []
    periods = [(_instant(p["start"], price["timezone"]), _instant(p["end"], price["timezone"])) for p in prices]
    actual = _actual_power(component, periods, store, scenario_id, config, production, excel)
    simulated = (p["value"] for p in dispatch.get("points", []))
    bounds = (_instant(range_start, None), _instant(range_end, None)) if range_start else None
    missing_zone = bool(periods and periods[0][0].tzinfo is None)
    for kind, label, role, power in (
        ("actual", "real", "observation", actual),
        ("simulated", "simulada", "output", simulated),
    ):
        series = dict(signal_key=f"hydro_{kind}_cumulative_revenue_usd", name=f"Ingresos acumulados · generación {label}",
                      unit="USD", role=role, source="derived:run_plant_revenue", status="unavailable", points=[],
                      run_id=run["id"] if run else None, scenario_version_id=run["scenario_version_id"] if run else None,
                      timezone=price.get("timezone"))
        component.setdefault("additional_series", []).append(series)
        if not component.get("is_active", True):
            series["message"] = "La planta está inactiva."
        elif not run:
            series["message"] = "Selecciona una corrida para usar su CMg."
        elif not prices:
            series["message"] = "Falta el CMg de esta planta en la corrida seleccionada."
        elif missing_zone and (kind == "actual" or bounds):
            series["message"] = "Falta la zona horaria de la corrida para alinear los períodos."
        else:
            total = 0.0
            try:
                for point, (start, end) in zip(prices, periods):
                    if bounds and start >= bounds[1]:
                        break
                    mw = next(power, None)
                    if mw is None:
                        series["message"] = f"Falta generación {label} en el período que comienza el {point['start']}."
                        break
                    total += mw * point["value"] * ((end - start).total_seconds() / 3600)
                    if not bounds or bounds[0] < end <= bounds[1]:
                        series["points"].append({**point, "value": total})
            except (ValueError, KeyError) as error:
                series["message"] = str(error)
            series["status"] = "available" if series["points"] else "no_coverage"
            series.setdefault("message", "" if series["points"] else "Sin cierres de período en el rango solicitado.")

    # Restore the ordinary range semantics for the two source series shown alongside revenue.
    if bounds and run:
        for source in (price, dispatch):
            if source.get("status") == "available":
                if not source.get("timezone"):
                    source.update(status="unavailable", points=[], message="El snapshot no registra zona horaria.")
                else:
                    source.update(_cover_series(source, range_start, range_end))
