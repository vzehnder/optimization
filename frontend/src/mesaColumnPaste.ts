export function adjustmentValue(text: string) {
  let literal = text.trim();
  if (/^[+-]?\d{1,3}(?:\.\d{3})+,\d+$/.test(literal))
    literal = literal.replaceAll(".", "");
  if (/^[+-]?\d{1,3}(?:,\d{3})+\.\d+$/.test(literal))
    literal = literal.replaceAll(",", "");
  const value = literal.replace(",", ".");
  if (!value) return null;
  if (
    !/^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:e[+-]?\d+)?$/i.test(value) ||
    !Number.isFinite(Number(value))
  )
    throw new Error("Escribe un número válido o deja la celda vacía.");
  return Number(value);
}

export function pastedColumn(clipboard: DataTransfer, available: number) {
  const html = clipboard.getData("text/html");
  const table =
    html &&
    new DOMParser().parseFromString(html, "text/html").querySelector("table");
  let values: string[];
  if (table && table.rows.length) {
    values = Array.from(table.rows, (row) => {
      if (
        row.cells.length !== 1 ||
        row.cells[0].colSpan !== 1 ||
        row.cells[0].rowSpan !== 1
      )
        throw new Error("Copia una sola columna de Excel.");
      return (
        row.cells[0].getAttribute("x:num") ||
        row.cells[0].textContent?.trim() ||
        ""
      );
    });
  } else {
    const plain = clipboard.getData("text/plain").replace(/\r\n?/g, "\n");
    if (plain.includes("\t"))
      throw new Error("Copia una sola columna de Excel.");
    values = plain.replace(/\n$/, "").split("\n");
  }
  if (values.length > available)
    throw new Error(
      `Pegaste ${values.length} filas y solo caben ${available} desde esta celda. El pegado se canceló.`,
    );
  values.forEach((value, index) => {
    try {
      adjustmentValue(value);
    } catch {
      throw new Error(
        `La fila ${index + 1} del pegado debe contener un número o estar vacía.`,
      );
    }
  });
  return values;
}
