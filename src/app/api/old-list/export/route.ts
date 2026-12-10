// Old list review download (Admin, 9 Dec 2026): one Excel sheet, rows from src/lib/oldListReport.ts.
import { NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { getLiveSession } from "@/lib/session";
import { can } from "@/lib/rbac";
import { audit } from "@/lib/audit";
import { getLang } from "@/lib/i18n";
import { oldListReport } from "@/lib/oldListReport";

export const dynamic = "force-dynamic";

export async function GET() {
  const s = await getLiveSession();
  if (!s || !can(s.role, "settings")) return new NextResponse("Forbidden", { status: 403 });
  const r = await oldListReport(getLang() === "en" ? "en" : "mr");
  const wb = new ExcelJS.Workbook();
  wb.creator = "Jain Sangh Nashik Road";
  const ws = wb.addWorksheet(r.title.slice(0, 31).replace(/[:\\/?*[\]]/g, " "), {
    pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    views: [{ state: "frozen", ySplit: 3 }],
  });
  ws.mergeCells(1, 1, 1, r.headers.length);
  ws.getCell(1, 1).value = r.title;
  ws.getCell(1, 1).font = { bold: true, size: 14 };
  ws.mergeCells(2, 1, 2, r.headers.length);
  ws.getCell(2, 1).value = r.subtitle;
  const head = ws.getRow(3);
  r.headers.forEach((h, i) => {
    const c = head.getCell(i + 1);
    c.value = h;
    c.font = { bold: true };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFBE0E0" } };
  });
  for (const row of r.rows) {
    const x = ws.addRow(row.cells);
    if (row.skipped) x.getCell(2).font = { color: { argb: "FF9A3412" } };
  }
  [6, 14, 7, 6, 9, 32, 8, 40, 50, 24, 11, 16].forEach((w, i) => (ws.getColumn(i + 1).width = w));
  [8, 9].forEach((c) => (ws.getColumn(c).alignment = { wrapText: true, vertical: "top" }));
  ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3, column: r.headers.length } };
  ws.pageSetup.printTitlesRow = "3:3";

  const buf = await wb.xlsx.writeBuffer();
  await audit(s.uid, "export", "old-list", null, { format: "xlsx", rows: r.rows.length });
  const name = `old-list-not-added-${new Date().toISOString().slice(0, 10)}.xlsx`;
  return new NextResponse(buf as ArrayBuffer, {
    headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${name}"` },
  });
}
