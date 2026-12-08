// Suggestions from an uploaded Aadhaar card for a member's missing date of birth, age or mobile (23 Nov 2026).
import { Prisma } from "@prisma/client";
import { prisma } from "./db";
import { getFile } from "./storage";
import { cardText, mergeFound, parseAadhaarText, type AadhaarRead } from "./aadhaarRead";
import { ageFromDobString } from "./eligibility";
import { encrypt } from "./crypto";

export type SuggestField = "dob" | "age" | "mobile" | "aadhaar";
export interface Suggestion {
  field: SuggestField;
  value: string; // YYYY-MM-DD, age in years, 10-digit mobile, or "XXXX XXXX 1234" for the Aadhaar number (never shown in full)
}

type Missing = { mobile: string; dob: Date | null; age: number | null; aadhaarEnc: string | null; aadhaarRead: Prisma.JsonValue | null };

/** Does this member lack something an Aadhaar card can give? */
export const needsAadhaarRead = (m: Pick<Missing, "mobile" | "dob" | "aadhaarEnc">) => !m.mobile || !m.dob || !m.aadhaarEnc;

/** Reads made before the Aadhaar number was looked for (8 Dec 2026) are read again. */
export const READ_VERSION = 2;

export function asRead(v: Prisma.JsonValue | null | undefined): AadhaarRead | null {
  return v && typeof v === "object" && !Array.isArray(v) && "readAt" in v ? (v as unknown as AadhaarRead) : null;
}

/** What to offer the volunteer: only fields still missing and not turned down. */
export function suggestionsFor(m: Missing, today: Date = new Date()): Suggestion[] {
  const r = asRead(m.aadhaarRead);
  if (!r || r.failed) return [];
  const no = new Set(r.dismissed ?? []);
  const out: Suggestion[] = [];
  if (!m.dob && r.dob && !no.has("dob") && ageFromDobString(r.dob, today)) out.push({ field: "dob", value: r.dob });
  if (!m.dob && m.age == null && !r.dob && r.yob && !no.has("age")) {
    const age = today.getFullYear() - r.yob;
    if (age >= 0 && age < 120) out.push({ field: "age", value: String(age) });
  }
  if (!m.mobile && r.mobile && !no.has("mobile")) out.push({ field: "mobile", value: r.mobile });
  if (!m.aadhaarEnc && r.aadhaarEnc && r.aadhaarLast4 && !no.has("aadhaar")) out.push({ field: "aadhaar", value: `XXXX XXXX ${r.aadhaarLast4}` });
  return out;
}

const typeOf = (key: string) => (key.endsWith(".pdf") ? "application/pdf" : key.endsWith(".png") ? "image/png" : key.endsWith(".webp") ? "image/webp" : "image/jpeg");

/** Read the member's Aadhaar card(s) on this server and keep what was found. Never throws. */
export async function readMemberAadhaar(memberId: string): Promise<void> {
  const m = await prisma.member.findUnique({ where: { id: memberId }, select: { kycFileKey: true, kycDocType: true, aadhaarBackKey: true, mobile: true, dob: true, aadhaarEnc: true, aadhaarRead: true } });
  if (!m || !needsAadhaarRead(m)) return;
  const keys = [m.kycDocType === "AADHAAR" || !m.kycDocType ? m.kycFileKey : null, m.aadhaarBackKey].filter((k): k is string => !!k);
  if (!keys.length) return;
  let read: AadhaarRead;
  try {
    const found = [];
    for (const k of keys) found.push(parseAadhaarText(await cardText(await getFile("kyc", k), typeOf(k))));
    const { aadhaar, ...rest } = mergeFound(...found);
    read = { ...rest, readAt: new Date().toISOString(), v: READ_VERSION, dismissed: asRead(m.aadhaarRead)?.dismissed };
    if (aadhaar) Object.assign(read, { aadhaarEnc: encrypt(aadhaar), aadhaarLast4: aadhaar.slice(-4) });
  } catch {
    read = { readAt: new Date().toISOString(), failed: true, v: READ_VERSION };
  }
  await prisma.member.update({ where: { id: memberId }, data: { aadhaarRead: read as unknown as Prisma.InputJsonValue } });
}

/** Members with an Aadhaar card uploaded and something missing (the card may or may not have been read). */
const CARD_AND_GAP = {
  deletedAt: null,
  status: { notIn: ["DECEASED", "MOVED_OUT"] },
  family: { deletedAt: null },
  OR: [{ kycFileKey: { not: null }, kycDocType: "AADHAAR" }, { aadhaarBackKey: { not: null } }],
  AND: [{ OR: [{ mobile: "" }, { dob: null }, { aadhaarEnc: null }] }],
} satisfies Prisma.MemberWhereInput;

/** Not read yet, or read before the reader also looked for the Aadhaar number (oldest first). */
export async function unreadMemberIds(limit?: number): Promise<string[]> {
  const rows = await prisma.member.findMany({ where: CARD_AND_GAP, select: { id: true, aadhaarRead: true }, orderBy: { updatedAt: "asc" } });
  const ids = rows.filter((r) => (asRead(r.aadhaarRead)?.v ?? 0) < READ_VERSION).map((r) => r.id);
  return limit ? ids.slice(0, limit) : ids;
}
