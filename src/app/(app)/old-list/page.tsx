// Old list review (Admin only, 3 Dec 2026): the 2021 voter-member list people who did not fill a form.
// Each entry: add to a family in the app, start a new family, or skip. Nothing becomes a member until decided.
import Link from "next/link";
import { prisma } from "@/lib/db";
import { getLang } from "@/lib/i18n";
import { requireSession } from "@/lib/session";
import { RELATIONS } from "@/lib/relations";
import { matchesSearch, searchKey } from "@/lib/normalize";
import { asSuggestion, inGroupsTab, SKIP_REASONS } from "@/lib/oldList";
import { addToFamily, loadOldList, skipEntry, startFamily, undoEntry } from "./actions";

export const dynamic = "force-dynamic";

const T = {
  mr: {
    title: "जुनी यादी तपासणी (२०२१)", help: "जुन्या सभासद यादीत खूण (✓) केलेले, फॉर्म न भरलेले सभासद. प्रत्येकासाठी: कुटुंबात जोडा, नवीन कुटुंब करा किंवा वगळा. जोडलेले सभासद १८+ मानले जातात आणि मतदार यादीत येतात ('फॉर्म बाकी' खुणेसह).",
    groups: "कुटुंब गट", singles: "एकटे", added: "जोडलेले", skipped: "वगळलेले", search: "शोधा", searchPh: "नाव, पत्ता, जुना अ.क्र.",
    suggestion: "सुचवलेले", note: "टीप", addTo: "या कुटुंबात जोडा", code: "कुटुंब क्र.", relation: "नाते", add: "जोडा", newFam: "नवीन कुटुंब (प्रमुख)",
    skip: "वगळा", undo: "बदला (परत तपासायला)", group: "गट", oldNo: "जुना अ.क्र.", listNo: "क्र.", load: "यादी लोड करा", loadHelp: "तयार केलेली फाइल (old-list-review-entries.json) निवडा.", empty: "काही नाही.",
    toFamily: "कुटुंब", newFamilyMade: "नवीन कुटुंब", download: "Excel डाउनलोड", print: "प्रिंट", hints: "ॲपमधील याच आडनावाची कुटुंबे", reload: "नवीन यादी लोड करा (न ठरवलेले अद्ययावत होतील)", downloadHelp: "अजून न जोडलेले (कुटुंब गट, एकटे) आणि वगळलेले (कारणासह)",
    reasons: { IN_APP: "ॲपमध्ये आधीच आहे", DECEASED: "निधन", MOVED_OUT: "स्थलांतर", MARRIED_OUT: "लग्न होऊन बाहेर गावी", OTHER: "इतर" },
  },
  en: {
    title: "Old list review (2021)", help: "People ticked on the 2021 voter-member list who did not fill a form. For each: add to a family, start a new family, or skip. Added people count as 18+ and are on the voter list (marked 'form pending').",
    groups: "Family groups", singles: "Single", added: "Added", skipped: "Skipped", search: "Search", searchPh: "Name, address, old no.",
    suggestion: "Suggested", note: "Note", addTo: "Add to family", code: "Family no.", relation: "Relation", add: "Add", newFam: "New family (head)",
    skip: "Skip", undo: "Undo (back to review)", group: "Group", oldNo: "Old no.", listNo: "No.", load: "Load list", loadHelp: "Choose the prepared file (old-list-review-entries.json).", empty: "Nothing here.",
    toFamily: "Family", newFamilyMade: "new family", download: "Download Excel", print: "Print", hints: "App families with this surname", reload: "Load a newer list (undecided entries are updated)", downloadHelp: "Not added yet (family groups, single) and skipped (with reason)",
    reasons: { IN_APP: "Already in the app", DECEASED: "Deceased", MOVED_OUT: "Moved out", MARRIED_OUT: "Married, lives elsewhere", OTHER: "Other" },
  },
};

type Tab = "groups" | "singles" | "added" | "skipped";

export default async function OldListPage({ searchParams }: { searchParams: { tab?: string; q?: string } }) {
  await requireSession("settings");
  const lang = getLang();
  const t = T[lang === "en" ? "en" : "mr"];
  const tab: Tab = (["groups", "singles", "added", "skipped"] as const).find((x) => x === searchParams.tab) ?? "groups";
  const q = (searchParams.q ?? "").trim();
  const all = await prisma.oldListEntry.findMany({ orderBy: { listNo: "asc" } });

  if (all.length === 0) {
    return (
      <div className="space-y-3">
        <h1 className="page-title">{t.title}</h1>
        <p className="text-sm text-stone-600">{t.help}</p>
        <form action={loadOldList} className="card p-3 space-y-2">
          <p className="text-sm">{t.loadHelp}</p>
          <input type="file" name="file" accept="application/json,.json" required className="input" />
          <button className="btn-primary">{t.load}</button>
        </form>
      </div>
    );
  }

  const famIds = Array.from(new Set(all.map((e) => e.familyId).filter((x): x is string => !!x)));
  const fams = new Map((await prisma.family.findMany({ where: { id: { in: famIds } }, select: { id: true, code: true } })).map((f) => [f.id, f.code]));
  // a family started from one entry of a group is offered to the rest of that group
  const groupFamily = new Map<string, string>();
  for (const e of all) if (e.groupKey && e.newFamily && e.familyId && fams.get(e.familyId)) groupFamily.set(e.groupKey, fams.get(e.familyId)!);

  const isGroup = inGroupsTab;
  const counts = {
    groups: all.filter((e) => e.status === "PENDING" && isGroup(e)).length,
    singles: all.filter((e) => e.status === "PENDING" && !isGroup(e)).length,
    added: all.filter((e) => e.status === "ADDED").length,
    skipped: all.filter((e) => e.status === "SKIPPED").length,
  };
  const inTab = all.filter((e) =>
    tab === "added" ? e.status === "ADDED" : tab === "skipped" ? e.status === "SKIPPED" : e.status === "PENDING" && (tab === "groups" ? isGroup(e) : !isGroup(e)),
  );
  const shown = q ? inTab.filter((e) => matchesSearch([searchKey(e.raw), searchKey(e.address), String(e.oldSerial)].join(" "), q) || String(e.oldSerial) === q) : inTab;
  // keep each group together, in list order of its first entry
  const ordered: (typeof all)[] = [];
  const seen = new Set<string>();
  for (const e of shown) {
    if (!e.groupKey) ordered.push([e]);
    else if (!seen.has(e.groupKey)) {
      seen.add(e.groupKey);
      ordered.push(shown.filter((x) => x.groupKey === e.groupKey));
    }
  }
  const rel = RELATIONS.filter((r) => r.code !== "SELF");
  const tabLink = (k: Tab, label: string) => (
    <Link href={`/old-list?tab=${k}`} className={tab === k ? "badge-gray font-semibold ring-1 ring-stone-400" : "badge-gray opacity-70"}>
      {label} · {counts[k]}
    </Link>
  );

  return (
    <div className="space-y-3">
      <h1 className="page-title">{t.title}</h1>
      <p className="text-sm text-stone-600">{t.help}</p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className="text-sm text-stone-600">{t.downloadHelp}</span>
        <span className="flex flex-wrap gap-2">
          <a href="/api/old-list/export" data-download className="btn-secondary btn-sm">⬇ {t.download}</a>
          <a href="/print/old-list?pdf=1" target="_blank" rel="noopener" className="btn-secondary btn-sm">⬇ PDF</a>
          <a href="/print/old-list" target="_blank" rel="noopener" className="btn-secondary btn-sm">🖨 {t.print}</a>
        </span>
      </div>
      <div className="flex flex-wrap gap-2 text-sm">
        {tabLink("groups", t.groups)}
        {tabLink("singles", t.singles)}
        {tabLink("added", t.added)}
        {tabLink("skipped", t.skipped)}
      </div>
      <form className="flex gap-2" role="search">
        <input type="hidden" name="tab" value={tab} />
        <input name="q" defaultValue={q} placeholder={t.searchPh} className="input flex-1" autoComplete="off" />
        <button className="btn-primary">{t.search}</button>
      </form>
      {ordered.length === 0 && <p className="text-stone-500">{t.empty}</p>}
      <div className="space-y-3">
        {ordered.map((grp) => (
          <div key={grp[0].id} className={grp.length > 1 ? "rounded-xl border-2 border-amber-200 p-2 space-y-2" : ""}>
            {grp.length > 1 && <div className="text-xs font-semibold text-amber-800">{t.group} {grp[0].groupKey} · {grp.length}</div>}
            {grp.map((e) => {
              const sug = asSuggestion(e.suggestion);
              const preCode = (e.groupKey && groupFamily.get(e.groupKey)) || sug?.code || "";
              const preRel = sug?.relation && sug.relation !== "SELF" ? sug.relation : "OTHER";
              return (
                <div key={e.id} className="card p-3 space-y-2" id={`e${e.oldSerial}`}>
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <div className="font-semibold">{e.raw}</div>
                      <div className="text-xs text-stone-500">{e.address}</div>
                    </div>
                    <span className="badge-gray shrink-0 whitespace-nowrap">{t.listNo} {e.listNo} · {t.oldNo} {e.oldSerial}</span>
                  </div>
                  {sug && e.status === "PENDING" && (
                    <div className="rounded-lg bg-sky-50 border border-sky-200 p-2 text-sm">
                      <span className="text-xs font-semibold text-sky-800">{t.suggestion}: </span>{sug.text}
                      {sug.note && <div className="text-xs text-stone-600 mt-1">{t.note}: {sug.note}</div>}
                      {sug.hints && sug.hints.length > 0 && (
                        <div className="mt-1 text-xs text-stone-700">
                          <span className="font-semibold">{t.hints}:</span>
                          <ul className="list-disc pl-5">
                            {sug.hints.map((h) => (
                              <li key={h.code}><a href={`/families?q=${encodeURIComponent(h.code)}`} target="_blank" className="underline">{h.text}</a></li>
                            ))}
                          </ul>
                        </div>
                      )}
                    </div>
                  )}
                  {e.status === "PENDING" ? (
                    <div className="space-y-2">
                      <form action={addToFamily} className="flex flex-wrap items-end gap-2">
                        <input type="hidden" name="id" value={e.id} />
                        <label className="text-xs">{t.code}<input name="code" defaultValue={preCode} placeholder="NR-0000" required className="input w-28 block" /></label>
                        <label className="text-xs">{t.relation}
                          <select name="relation" defaultValue={preRel} className="input w-40 block">
                            {rel.map((r) => <option key={r.code} value={r.code}>{r[lang === "en" ? "en" : "mr"]}</option>)}
                          </select>
                        </label>
                        <button className="btn-primary btn-sm">{t.addTo}</button>
                      </form>
                      <div className="flex flex-wrap items-end gap-2">
                        <form action={startFamily}>
                          <input type="hidden" name="id" value={e.id} />
                          <button className="btn-secondary btn-sm">+ {t.newFam}</button>
                        </form>
                        <form action={skipEntry} className="flex items-end gap-2">
                          <input type="hidden" name="id" value={e.id} />
                          <select name="reason" defaultValue={sug?.kind === "inApp" ? "IN_APP" : "OTHER"} className="input w-44">
                            {SKIP_REASONS.map((r) => <option key={r} value={r}>{t.reasons[r]}</option>)}
                          </select>
                          <button className="btn-secondary btn-sm">{t.skip}</button>
                        </form>
                      </div>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2 text-sm">
                      {e.status === "ADDED" && e.familyId && (
                        <Link href={`/families/${e.familyId}`} className="badge-green">
                          {t.toFamily}: {fams.get(e.familyId) ?? "?"}{e.newFamily ? ` (${t.newFamilyMade})` : ""}
                        </Link>
                      )}
                      {e.status === "SKIPPED" && <span className="badge-amber">{t.reasons[e.skipReason as keyof typeof t.reasons] ?? e.skipReason}</span>}
                      <form action={undoEntry} data-danger>
                        <input type="hidden" name="id" value={e.id} />
                        <button className="btn-secondary btn-sm">{t.undo}</button>
                      </form>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        ))}
      </div>
      <details className="card p-3 text-sm">
        <summary className="cursor-pointer">{t.reload}</summary>
        <form action={loadOldList} className="mt-2 space-y-2">
          <input type="file" name="file" accept="application/json,.json" required className="input" />
          <button className="btn-secondary btn-sm">{t.load}</button>
        </form>
      </details>
    </div>
  );
}
