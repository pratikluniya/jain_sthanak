// Read uploaded Aadhaar cards for a missing date of birth / mobile, and check what was found (23 Nov 2026).
import Link from "next/link";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { getDict, getLang } from "@/lib/i18n";
import { requireSession } from "@/lib/session";
import { memberFullName } from "@/lib/members";
import { suggestionsFor, unreadMemberIds } from "@/lib/aadhaarSuggest";
import AadhaarSuggestions from "@/components/AadhaarSuggestions";
import { readWaitingCards } from "../aadhaarActions";

export const dynamic = "force-dynamic";

export default async function AadhaarReadPage() {
  await requireSession("viewAadhaar");
  const t = getDict();
  const en = getLang() === "en";
  const waiting = (await unreadMemberIds()).length;
  const read = await prisma.member.findMany({
    where: { deletedAt: null, status: { notIn: ["DECEASED", "MOVED_OUT"] }, family: { deletedAt: null }, NOT: { aadhaarRead: { equals: Prisma.DbNull } }, OR: [{ mobile: "" }, { dob: null }, { aadhaarEnc: null }] },
    select: { id: true, title: true, firstName: true, middleName: true, surname: true, firstNameEn: true, middleNameEn: true, surnameEn: true, mobile: true, dob: true, age: true, aadhaarEnc: true, aadhaarRead: true, family: { select: { id: true, code: true } } },
  });
  const toCheck = read.map((m) => ({ m, items: suggestionsFor(m) })).filter((x) => x.items.length > 0);

  return (
    <div className="space-y-3">
      <h1 className="page-title">{t.ar_title}</h1>
      <p className="text-sm text-stone-600">{t.ar_help}</p>
      <div className="card p-3 flex flex-wrap items-center gap-3 text-sm">
        <span className="badge-amber">{t.ar_waiting}: {waiting}</span>
        <span className="badge-green">{t.ar_toCheck}: {toCheck.length}</span>
        {waiting > 0 && (
          <form action={readWaitingCards}>
            <button className="btn-primary btn-sm">{t.ar_readNext}</button>
          </form>
        )}
      </div>
      {toCheck.length === 0 && <p className="text-stone-500">{t.ar_none}</p>}
      <ul className="grid gap-2 sm:grid-cols-2">
        {toCheck.map(({ m, items }) => (
          <li key={m.id} className="card p-3">
            <div className="flex items-start justify-between gap-2">
              <Link href={`/families/${m.family.id}`} className="font-semibold text-brand-700">{memberFullName(m, true, en)}</Link>
              <span className="badge-gray shrink-0">{m.family.code}</span>
            </div>
            <AadhaarSuggestions memberId={m.id} items={items} t={t} />
          </li>
        ))}
      </ul>
    </div>
  );
}
