// Rows of the old list review download (Excel and PDF, 9-10 Dec 2026): everyone not added yet (family groups, each
// group together, then single) and everyone skipped with the reason.
import { prisma } from "./db";
import { asSuggestion, inGroupsTab } from "./oldList";

export const OLD_LIST_LABELS = {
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


export async function oldListReport(lang: "mr" | "en", forPdf = false) {
  const t = OLD_LIST_LABELS[lang];
  const all = await prisma.oldListEntry.findMany({ where: { status: { not: "ADDED" } }, orderBy: { listNo: "asc" } });
  const users = new Map((await prisma.user.findMany({ select: { id: true, name: true } })).map((u) => [u.id, u.name]));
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
    { kind: t.groups, skipped: false, rows: together(pending.filter(inGroupsTab)) },
    { kind: t.singles, skipped: false, rows: pending.filter((e) => !inGroupsTab(e)) },
    { kind: t.skipped, skipped: true, rows: together(all.filter((e) => e.status === "SKIPPED")) },
  ];
  const headers = forPdf
    ? ["#", t.kind, t.group, t.listNo, t.oldNo, t.name, t.address, `${t.suggestion} / ${t.reason}`]
    : ["#", t.kind, t.group, t.listNo, t.oldNo, t.name, t.gender, t.address, t.suggestion, t.reason, t.date, t.by];
  const rows: { cells: (string | number)[]; skipped: boolean }[] = [];
  let n = 0;
  for (const p of parts) {
    for (const e of p.rows) {
      const sug = asSuggestion(e.suggestion);
      const sugText = e.status === "PENDING" ? [sug?.text, sug?.note].filter(Boolean).join(" · ") : "";
      const reason = e.status === "SKIPPED" ? t.reasons[e.skipReason] ?? e.skipReason : "";
      n++;
      rows.push({
        skipped: p.skipped,
        cells: forPdf
          ? [n, p.kind, e.groupKey, e.listNo, e.oldSerial, e.raw, e.address, sugText || reason]
          : [n, p.kind, e.groupKey, e.listNo, e.oldSerial, e.raw, t[e.gender], e.address, sugText, reason, e.decidedAt ? e.decidedAt.toLocaleDateString("en-IN") : "", e.decidedById ? users.get(e.decidedById) ?? "" : ""],
      });
    }
  }
  const subtitle = `${parts.map((p) => `${p.kind}: ${p.rows.length}`).join(" · ")} · ${t.total}: ${all.length}`;
  return { title: t.title, subtitle, headers, rows };
}
