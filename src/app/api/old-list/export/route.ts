// Old list review download (Admin, 9 Dec 2026): one sheet with everyone not added yet (family groups, then single)
// and everyone skipped, with the reason. Order: group rows together, then list number.
import { NextResponse } from "next/server";
import ExcelJS from "exceljs";
import { getLiveSession } from "@/lib/session";
import { can } from "@/lib/rbac";
import { prisma } from "@/lib/db";
import { audit } from "@/lib/audit";
import { getLang } from "@/lib/i18n";
import { asSuggestion, inGroupsTab } from "@/lib/oldList";

export const dynamic = "force-dynamic";

const L = {
  mr: {
    title: "जुनी यादी २०२१: अजून न जोडलेले आणि वगळलेले", kind: "प्रकार", group: "गट", listNo: "क्र.", oldNo: "जुना अ.क्र.", name: "नाव", gender: "लिंग",
    address: "पत्ता", suggestion: "सुचवलेले", reason: "वगळण्याचे कारण", date: "दिनांक", by: "कोणी",
    groups: "कुटुंब गट", singles: "एकटे", skipped: "वगळलेले", total: "एकूण", MALE: "पुरुष", FEMALE: "स्त्री", UNKNOWN: "",
    reasons: { IN_APP: "ॲपमध्ये आधीच आहे", DECEASED: "निधन", MOVED_OUT: "स्थलांतर", MARRIED_OUT: "लग्न होऊन बाहेर गावी", OTHER: "इतर" } as Record<string, string>,
  },
  en: {
    title: "2021 list: not added yet and skipped", kind: "Type", group: "Group", listNo: "No.", oldNo: "Old no.", name: "Name", gender: "Gender",
    address: "Address", suggestion: "Suggested", reason: "Reason skipped", date: "Date", by: "By",
    groups: "Family group", singles: "Single", skipped: "Skipped", total: "Total", MALE: "Male", FEMALE: "Female", UNKNOWN: "",
    reasons: { IN_APP: "Already in the app", DECEASED: "Deceased", MOVED_OUT: "Moved out", MARRIED_OUT: "Married, lives elsewhere", OTHER: "Other" } as Record<string, string>,
  },
};

export async function GET() {
  const s = await getLiveSession();
  if (!s || !can(s.role, "settings")) return new NextResponse("Forbidden", { status: 403 });
  const t = L[getLang() === "en" ? "en" : "mr"];
  const all = await prisma.oldListEntry.findMany({ where: { status: { not: "ADDED" } }, orderBy: { listNo: "asc" } });
  const users = new Map((await prisma.user.findMany({ select: { id: true, name: true } })).map((u) => [u.id, u.name]));

  // a group stays together, placed at its first entry
  const together = <T extends { groupKey: string }>(rows: T[]): T[] => {
    const out: T[] = [];
    const seen = new Set<string>();
    for (const r of rows) {
      if (!r.groupKey) out.push(r);
      else if (!seen.has(r.groupKey)) {
        seen.add(r.groupKey);
        out.push(...rows.filter((x) => x.groupKey === r.groupKey));
      }
    }
    return out;
  };
  const pending = all.filter((e) => e.status === "PENDING");
  const parts = [
    { kind: t.groups, rows: together(pending.filter(inGroupsTab)) },
    { kind: t.singles, rows: pending.filter((e) => !inGroupsTab(e)) },
    { kind: t.skipped, rows: together(all.filter((e) => e.status === "SKIPPED")) },
  ];

  const wb = new ExcelJS.Workbook();
  wb.creator = "Jain Sangh Nashik Road";
  const ws = wb.addWorksheet(t.title.slice(0, 31).replace(/[:\\/?*[\]]/g, " "), {
    pageSetup: { paperSize: 9, orientation: "landscape", fitToPage: true, fitToWidth: 1, fitToHeight: 0 },
    views: [{ state: "frozen", ySplit: 3 }],
  });
  const headers = ["#", t.kind, t.group, t.listNo, t.oldNo, t.name, t.gender, t.address, t.suggestion, t.reason, t.date, t.by];
  ws.mergeCells(1, 1, 1, headers.length);
  ws.getCell(1, 1).value = t.title;
  ws.getCell(1, 1).font = { bold: true, size: 14 };
  ws.mergeCells(2, 1, 2, headers.length);
  ws.getCell(2, 1).value = `${parts.map((p) => `${p.kind}: ${p.rows.length}`).join(" · ")} · ${t.total}: ${all.length}`;
  const head = ws.getRow(3);
  headers.forEach((h, i) => {
    const c = head.getCell(i + 1);
    c.value = h;
    c.font = { bold: true };
    c.fill = { type: "pattern", pattern: "solid", fgColor: { argb: "FFFBE0E0" } };
  });
  let n = 0;
  for (const p of parts) {
    for (const e of p.rows) {
      const sug = asSuggestion(e.suggestion);
      const row = ws.addRow([
        ++n, p.kind, e.groupKey, e.listNo, e.oldSerial, e.raw, t[e.gender], e.address,
        e.status === "PENDING" ? [sug?.text, sug?.note].filter(Boolean).join(" · ") : "",
        e.status === "SKIPPED" ? t.reasons[e.skipReason] ?? e.skipReason : "",
        e.decidedAt ? e.decidedAt.toLocaleDateString("en-IN") : "",
        e.decidedById ? users.get(e.decidedById) ?? "" : "",
      ]);
      if (p.kind === t.skipped) row.getCell(2).font = { color: { argb: "FF9A3412" } };
    }
  }
  [6, 14, 7, 6, 9, 32, 8, 40, 50, 24, 11, 16].forEach((w, i) => (ws.getColumn(i + 1).width = w));
  [8, 9].forEach((c) => (ws.getColumn(c).alignment = { wrapText: true, vertical: "top" }));
  ws.autoFilter = { from: { row: 3, column: 1 }, to: { row: 3, column: headers.length } };
  ws.pageSetup.printTitlesRow = "3:3";

  const buf = await wb.xlsx.writeBuffer();
  await audit(s.uid, "export", "old-list", null, { format: "xlsx", rows: n });
  const name = `old-list-not-added-${new Date().toISOString().slice(0, 10)}.xlsx`;
  return new NextResponse(buf as ArrayBuffer, {
    headers: { "Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet", "Content-Disposition": `attachment; filename="${name}"` },
  });
}
