import { describe, expect, it } from "vitest";
import { mesaTableRows, type TableSeries } from "./mesaTableData";

const series = (points: TableSeries["points"]): TableSeries => ({
  signal_key: "load_demand_mw",
  name: "Demanda",
  unit: "MW",
  role: "input",
  editable: true,
  real_layers: false,
  input_sources: false,
  status: "available",
  message: "",
  points,
});
const first = {
  start: "2026-10-20T00:00:00-03:00",
  end: "2026-10-20T01:00:00-03:00",
  value: 0,
};
const second = {
  start: "2026-10-20T01:00:00-03:00",
  end: "2026-10-20T02:00:00-03:00",
  value: 12,
};

describe("tabla de series por fecha", () => {
  it("alinea instantes equivalentes, ordena fechas y conserva ceros y huecos", () => {
    const rows = mesaTableRows(
      [
        series([second, first]),
        series([
          {
            start: "2026-10-20T03:00:00Z",
            end: "2026-10-20T04:00:00Z",
            value: 50,
          },
        ]),
      ],
      null,
    );
    expect(rows.map((row) => row.start)).toEqual([first.start, second.start]);
    expect(rows[0].points.map((point) => point?.value)).toEqual([0, 50]);
    expect(rows[1].points[1]).toBeUndefined();
  });
  it("recorta por solapamiento con fin exclusivo sin agregar ni cambiar intervalos", () => {
    const rows = mesaTableRows([series([first, second])], {
      start: Date.parse("2026-10-20T03:30:00Z"),
      end: Date.parse("2026-10-20T04:00:00Z"),
    });
    expect(rows.map((row) => row.points[0])).toEqual([first]);
    expect(mesaTableRows([series([first, second])], null)).toHaveLength(2);
  });
  it("no atribuye valores de resoluciones distintas a un mismo intervalo", () => {
    const rows = mesaTableRows(
      [series([first]), series([{ ...first, end: second.end, value: 8 }])],
      null,
    );
    expect(rows).toHaveLength(2);
    expect(rows[0].points[1]).toBeUndefined();
    expect(rows[1].points[0]).toBeUndefined();
  });
  it("no alinea horas sin zona con fechas absolutas ni muestra fuentes no disponibles", () => {
    const rows = mesaTableRows(
      [
        series([first]),
        series([
          {
            start: "2026-10-20T00:00:00",
            end: "2026-10-20T01:00:00",
            value: 9,
          },
        ]),
        { ...series([first]), status: "unavailable" },
      ],
      null,
    );
    expect(rows).toHaveLength(2);
    expect(rows.every((row) => row.points[2] === undefined)).toBe(true);
  });
});
