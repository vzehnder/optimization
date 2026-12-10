import { utils, writeFileXLSX } from "xlsx";
import { adjustmentValue } from "./mesaColumnPaste";
import {
  detailKey,
  originalValue,
  type TableRow,
  type TableSeries,
} from "./mesaTableData";

type CellValue = string | number | null | undefined;
type ExcelColumn = { header: string; value: (row: TableRow) => CellValue };

function excelValue(value: CellValue) {
  if (typeof value !== "string") return value;
  try {
    return adjustmentValue(value);
  } catch {
    // Preserve unfinished edits as literal text.
    return value;
  }
}

export function downloadMesaTable({
  title,
  variantId,
  series,
  rows,
  expanded,
  manualValue,
}: {
  title: string;
  variantId: number;
  series: TableSeries[];
  rows: TableRow[];
  expanded: Record<string, boolean>;
  manualValue: (key: string, row: TableRow, index: number) => CellValue;
}) {
  const columns: ExcelColumn[] = [
    { header: "Fecha", value: (row) => row.start },
  ];
  series.forEach((item, index) => {
    const label = `${item.name} (${item.unit})`;
    const key = detailKey(item);
    const showDetail = key && expanded[key];
    columns.push({
      header: showDetail ? `${label} · Valor usado` : label,
      value: (row) => row.points[index]?.value,
    });
    if (key && showDetail) {
      columns.push(
        {
          header: `${label} · Original importado`,
          value: (row) => originalValue(row, index),
        },
        {
          header: `${label} · Ajuste manual`,
          value: (row) =>
            item.adjustment_key && row.layers[index]
              ? excelValue(manualValue(key, row, index))
              : null,
        },
      );
    }
  });
  const sheet = utils.aoa_to_sheet([
    columns.map((column) => column.header),
    ...rows.map((row) => columns.map((column) => column.value(row))),
  ]);
  sheet["!cols"] = columns.map(({ header }, index) => ({
    wch: index === 0 ? 36 : Math.min(255, Math.max(16, header.length + 2)),
  }));
  const book = utils.book_new();
  utils.book_append_sheet(book, sheet, "Series");
  const fileTitle = title
    .replace(/[^\p{L}\p{N} ._-]/gu, "_")
    .trim()
    .slice(0, 90);
  writeFileXLSX(book, `mesa-variante-${variantId}-${fileTitle}.xlsx`);
}
