"use server";
// Review of the 2021-list people without a form (Admin only, 3 Dec 2026).
import { revalidatePath } from "next/cache";
import type { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/session";
import { audit } from "@/lib/audit";
import { nextFamilyCode } from "@/lib/counters";
import { inferHeadGender, prepareMember } from "@/lib/members";
import { toEnglishName } from "@/lib/translit";
import { addressToEnglish } from "@/lib/addressEn";
import { RELATIONS } from "@/lib/relations";
import { flashErr, flashOk } from "@/lib/flash";
import { appTitle, headNameOf, OldListFile, SKIP_REASONS, type SkipReason } from "@/lib/oldList";

const PERM = "settings" as const; // Admin only
const str = (fd: FormData, k: string) => String(fd.get(k) ?? "").trim();
const done = () => revalidatePath("/old-list");

/** Load the prepared file once (entries already loaded are left as they are). */
export async function loadOldList(fd: FormData) {
  const s = await requireSession(PERM);
  const f = fd.get("file");
  if (!f || typeof f !== "object" || !("text" in f)) return flashErr("error");
  let parsed;
  try {
    parsed = OldListFile.safeParse(JSON.parse(await (f as File).text()));
  } catch {
    parsed = null;
  }
  if (!parsed?.success) return flashErr("error");
  // new people are added; people not decided yet get the newer suggestion, group and hints; decided ones stay as they are
  const existing = new Map((await prisma.oldListEntry.findMany({ select: { oldSerial: true, status: true } })).map((e) => [e.oldSerial, e.status]));
  let added = 0;
  let updated = 0;
  for (const e of parsed.data.entries) {
    const data = { ...e, suggestion: e.suggestion as Prisma.InputJsonValue };
    const st = existing.get(e.oldSerial);
    if (!st) {
      await prisma.oldListEntry.create({ data });
      added++;
    } else if (st === "PENDING") {
      await prisma.oldListEntry.update({ where: { oldSerial: e.oldSerial }, data });
      updated++;
    }
  }
  await audit(s.uid, "old-list-load", "OldListEntry", null, { added, updated, inFile: parsed.data.entries.length });
  flashOk("saved");
  done();
}

async function pendingEntry(id: string) {
  const e = await prisma.oldListEntry.findUnique({ where: { id } });
  return e && e.status === "PENDING" ? e : null;
}

async function createMember(e: NonNullable<Awaited<ReturnType<typeof pendingEntry>>>, family: { id: string; code: string }, relation: string, isHead: boolean) {
  const count = await prisma.member.count({ where: { familyId: family.id } });
  const prepared = prepareMember(
    { title: appTitle(e.title), firstName: e.firstName, middleName: e.middleName, surname: e.surname, relation, gender: e.gender, status: "ACTIVE", isHead, serial: count + 1 },
    family.code,
    new Date(),
  );
  const m = await prisma.member.create({ data: { ...prepared, familyId: family.id, isHead, nameRaw: e.raw, relationRaw: "", oldList2021: true } });
  await inferHeadGender(family.id);
  return m;
}

/** Add the person to a family already in the app (or one started from another entry). */
export async function addToFamily(fd: FormData) {
  const s = await requireSession(PERM);
  const e = await pendingEntry(str(fd, "id"));
  const code = str(fd, "code").toUpperCase().replace(/\s+/g, "");
  const relation = RELATIONS.some((r) => r.code === str(fd, "relation")) ? str(fd, "relation") : "OTHER";
  const fam = e && code ? await prisma.family.findUnique({ where: { code } }) : null;
  if (!e || !fam || fam.deletedAt) return flashErr("error");
  const m = await createMember(e, fam, relation === "SELF" ? "OTHER" : relation, false);
  await prisma.oldListEntry.update({ where: { id: e.id }, data: { status: "ADDED", memberId: m.id, familyId: fam.id, newFamily: false, decidedById: s.uid, decidedAt: new Date() } });
  await audit(s.uid, "old-list-add", "Member", m.id, { oldSerial: e.oldSerial, family: fam.code, relation });
  flashOk("saved");
  done();
}

/** Start a new family with this person as head (panth Sthanakvasi, confirmed: decided 3 Dec 2026). */
export async function startFamily(fd: FormData) {
  const s = await requireSession(PERM);
  const e = await pendingEntry(str(fd, "id"));
  if (!e) return flashErr("error");
  const headName = headNameOf(e);
  const fam = await prisma.$transaction(async (tx) => {
    const code = await nextFamilyCode(tx);
    return tx.family.create({
      data: {
        code, headName, headNameEn: toEnglishName(headName), address: e.address, addressEn: addressToEnglish(e.address),
        panth: "STHANAKVASI", panthStatus: "CONFIRMED", notes: `जुनी सभासद यादी २०२१ (अ.क्र. ${e.oldSerial}) वरून; फॉर्म बाकी`,
      },
    });
  });
  const m = await createMember(e, fam, "SELF", true);
  await prisma.oldListEntry.update({ where: { id: e.id }, data: { status: "ADDED", memberId: m.id, familyId: fam.id, newFamily: true, decidedById: s.uid, decidedAt: new Date() } });
  await audit(s.uid, "old-list-new-family", "Family", fam.id, { oldSerial: e.oldSerial, code: fam.code });
  flashOk("created");
  done();
}

export async function skipEntry(fd: FormData) {
  const s = await requireSession(PERM);
  const e = await pendingEntry(str(fd, "id"));
  const reason = (SKIP_REASONS as readonly string[]).includes(str(fd, "reason")) ? (str(fd, "reason") as SkipReason) : "OTHER";
  if (!e) return flashErr("error");
  await prisma.oldListEntry.update({ where: { id: e.id }, data: { status: "SKIPPED", skipReason: reason, decidedById: s.uid, decidedAt: new Date() } });
  await audit(s.uid, "old-list-skip", "OldListEntry", e.id, { oldSerial: e.oldSerial, reason });
  flashOk("saved");
  done();
}

/** Undo a decision: the member it created is removed again (and a family started from it, if nobody else is in it). */
export async function undoEntry(fd: FormData) {
  const s = await requireSession(PERM);
  const e = await prisma.oldListEntry.findUnique({ where: { id: str(fd, "id") } });
  if (!e || e.status === "PENDING") return flashErr("error");
  if (e.status === "ADDED" && e.memberId) {
    const m = await prisma.member.findUnique({ where: { id: e.memberId }, select: { id: true, voterNo: true, familyId: true } });
    if (m?.voterNo != null) return flashErr("error"); // has a voter number: change it on the family page instead
    // the head of a family started here goes last: undo the others in that family first
    if (e.newFamily && e.familyId && (await prisma.member.count({ where: { familyId: e.familyId, id: { not: e.memberId } } })) > 0) return flashErr("error");
    if (m) await prisma.member.delete({ where: { id: m.id } });
    if (e.newFamily && e.familyId) {
      const left = await prisma.member.count({ where: { familyId: e.familyId } });
      if (left === 0) await prisma.family.delete({ where: { id: e.familyId } }).catch(() => undefined);
    }
  }
  await prisma.oldListEntry.update({ where: { id: e.id }, data: { status: "PENDING", skipReason: "", memberId: null, familyId: null, newFamily: false, decidedById: null, decidedAt: null } });
  await audit(s.uid, "old-list-undo", "OldListEntry", e.id, { oldSerial: e.oldSerial });
  flashOk("saved");
  done();
}
