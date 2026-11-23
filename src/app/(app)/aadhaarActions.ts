"use server";
// Use or turn down what was read from a member's Aadhaar card; read waiting cards in small batches (23 Nov 2026).
import { revalidatePath } from "next/cache";
import { Prisma } from "@prisma/client";
import { prisma } from "@/lib/db";
import { requireSession } from "@/lib/session";
import { audit } from "@/lib/audit";
import { computeSearchKey } from "@/lib/members";
import { ageFromDobString } from "@/lib/eligibility";
import { asRead, readMemberAadhaar, suggestionsFor, UNREAD_WHERE, type SuggestField } from "@/lib/aadhaarSuggest";

const FIELDS: SuggestField[] = ["dob", "age", "mobile"];

export async function useAadhaarSuggestion(fd: FormData) {
  const s = await requireSession("edit");
  const id = String(fd.get("memberId") ?? "");
  const field = String(fd.get("field") ?? "") as SuggestField;
  const use = fd.get("use") === "1";
  if (!FIELDS.includes(field)) return;
  const m = await prisma.member.findUnique({ where: { id }, include: { family: { select: { code: true } } } });
  if (!m) return;
  const read = asRead(m.aadhaarRead);
  const sug = suggestionsFor(m).find((x) => x.field === field);
  if (!read || !sug) return;

  if (!use) {
    const dismissed = Array.from(new Set([...(read.dismissed ?? []), field]));
    await prisma.member.update({ where: { id }, data: { aadhaarRead: { ...read, dismissed } as unknown as Prisma.InputJsonValue } });
  } else if (field === "dob") {
    await prisma.member.update({ where: { id }, data: { dob: new Date(sug.value), age: Number(ageFromDobString(sug.value)), ageRecordedOn: new Date() } });
  } else if (field === "age") {
    await prisma.member.update({ where: { id }, data: { age: Number(sug.value), ageRecordedOn: new Date() } });
  } else {
    await prisma.member.update({ where: { id }, data: { mobile: sug.value, searchKey: computeSearchKey({ ...m, mobile: sug.value }, m.family.code) } });
  }
  await audit(s.uid, use ? "aadhaar-suggestion-used" : "aadhaar-suggestion-declined", "Member", id, { field });
  revalidatePath(`/families/${m.familyId}`);
  revalidatePath("/aadhaar-read");
}

/** Read the next few cards that are waiting (a few at a time so the request never runs too long). */
export async function readWaitingCards() {
  const s = await requireSession("viewAadhaar");
  const batch = await prisma.member.findMany({ where: UNREAD_WHERE, select: { id: true }, orderBy: { updatedAt: "asc" }, take: 15 });
  for (const m of batch) await readMemberAadhaar(m.id);
  await audit(s.uid, "aadhaar-read-batch", "Member", null, { count: batch.length });
  revalidatePath("/aadhaar-read");
}
