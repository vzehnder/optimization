import { describe, expect, it } from "vitest";
import { adjustmentValue, pastedColumn } from "./mesaColumnPaste";

function clipboard(plain: string, html = "") {
  return {
    getData: (format: string) => (format === "text/html" ? html : plain),
  } as DataTransfer;
}

describe("columna de ajustes desde Excel", () => {
  it("mantiene la fila vacía, el cero y la coma decimal", () => {
    expect(
      pastedColumn(clipboard("0\r\n\r\n-2,5\r\n"), 24).map(adjustmentValue),
    ).toEqual([0, null, -2.5]);
  });
  it("conserva una última fila vacía copiada en Excel", () => {
    const html = "<table><tr><td>8</td></tr><tr><td></td></tr></table>";
    expect(pastedColumn(clipboard("8\r\n", html), 8)).toEqual(["8", ""]);
  });
  it("rechaza un bloque demasiado largo, varias columnas y valores inválidos", () => {
    expect(() => pastedColumn(clipboard("1\r\n2"), 1)).toThrow("solo caben 1");
    expect(() => pastedColumn(clipboard("1\t2"), 2)).toThrow(
      "una sola columna",
    );
    expect(() => pastedColumn(clipboard("1\r\n=2+2"), 2)).toThrow("fila 2");
  });
});
