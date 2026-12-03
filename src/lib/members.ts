import type { Family, Member, Prisma } from "@prisma/client";
import { LIVE } from "./softDelete";
import { prisma } from "./db";
import { fullName, normalizeBloodGroup, normalizeMobile, parseAge, searchKey, splitName } from "./normalize";
import { genderFromRelation, genderFromTitle, relationFromRaw } from "./relations";
import { checkVoter, currentAge, type EligibilityResult } from "./eligibility";
import { titleToEnglish, toEnglishName } from "./translit";
import { effectiveAgeDate, getSettings } from "./settings";
import { cachedVoters } from "./voterCache";

export const collator = new Intl.Collator("mr", { sensitivity: "base", numeric: true });

type NameFields = Pick<Member, "title" | "firstName" | "middleName" | "surname"> &
  Partial<Pick<Member, "firstNameEn" | "middleNameEn" | "surnameEn">>;

/** Full name in Devanagari, or in English when english=true (falls back to an automatic spelling if none is saved). */
export function memberFullName(m: NameFields, withTitle = true, english = false) {
  if (!english) return fullName(m, withTitle);
  return fullName(
    {
      title: titleToEnglish(m.title),
      firstName: m.firstNameEn || toEnglishName(m.firstName),
      middleName: m.middleNameEn || toEnglishName(m.middleName),
      surname: m.surnameEn || toEnglishName(m.surname),
    },
    withTitle,
  );
}

/** Voter-list style name: surname first, then first and middle name, no title (decided 22 Oct 2026). */
export function surnameFirstName(m: NameFields, english = false): string {
  const p = english
    ? { surname: m.surnameEn || toEnglishName(m.surname), firstName: m.firstNameEn || toEnglishName(m.firstName), middleName: m.middleNameEn || toEnglishName(m.middleName) }
    : { surname: m.surname, firstName: m.firstName, middleName: m.middleName };
  return [p.surname, p.firstName, p.middleName].map((x) => (x ?? "").trim()).filter(Boolean).join(" ");
}

export function computeSearchKey(
  m: { firstName: string; middleName?: string; surname?: string; mobile?: string; firstNameEn?: string; middleNameEn?: string; surnameEn?: string },
  familyCode?: string,
) {
  return [
    searchKey([m.firstName, m.middleName, m.surname].filter(Boolean).join(" ")),
    searchKey([m.firstNameEn, m.middleNameEn, m.surnameEn].filter(Boolean).join(" ")),
    m.mobile ?? "",
    (familyCode ?? "").toLowerCase(),
  ]
    .filter(Boolean)
    .join(" ");
}

/** Head of family name for display, in English when asked. */
export function headLabel(f: Pick<Family, "headName"> & Partial<Pick<Family, "headNameEn">>, english = false) {
  return english ? f.headNameEn || toEnglishName(f.headName) : f.headName;
}

/** English spelling for each name part: what the volunteer typed, otherwise the automatic one. */
export function englishParts(p: { firstName: string; middleName: string; surname: string }, typed: { firstNameEn?: string; middleNameEn?: string; surnameEn?: string }) {
  return {
    firstNameEn: (typed.firstNameEn ?? "").trim() || toEnglishName(p.firstName),
    middleNameEn: (typed.middleNameEn ?? "").trim() || toEnglishName(p.middleName),
    surnameEn: (typed.surnameEn ?? "").trim() || toEnglishName(p.surname),
  };
}

/** Input as typed by a volunteer or read from a form. */
export interface MemberInput {
  nameRaw?: string;
  title?: string;
  firstName?: string;
  middleName?: string;
  surname?: string;
  firstNameEn?: string;
  middleNameEn?: string;
  surnameEn?: string;
  age?: string | number | null;
  dob?: string | null;
  relationRaw?: string;
  relation?: string;
  gender?: string;
  education?: string;
  occupation?: string;
  mobile?: string;
  bloodGroup?: string;
  status?: string;
  isHead?: boolean;
  serial?: number;
}

/** Turn raw input into clean DB fields (name split, digits, relation, gender, search key). */
export function prepareMember(input: MemberInput, familyCode: string, ageRecordedOn: Date) {
  const parts =
    input.firstName !== undefined
      ? { title: input.title ?? "", firstName: input.firstName ?? "", middleName: input.middleName ?? "", surname: input.surname ?? "", deceasedHint: false }
      : splitName(input.nameRaw ?? "");
  const relation = input.relation && input.relation !== "" ? input.relation : relationFromRaw(input.relationRaw ?? "");
  let gender = (input.gender as "MALE" | "FEMALE" | "UNKNOWN") || "UNKNOWN";
  if (gender === "UNKNOWN") gender = genderFromRelation(relation);
  if (gender === "UNKNOWN") gender = genderFromTitle(parts.title);
  const mobile = normalizeMobile(input.mobile ?? "").value;
  // a DOB decides the age, so the two can never disagree (decided 23 Oct 2026)
  const dob = input.dob ? new Date(input.dob) : null;
  const age = dob && !isNaN(dob.getTime()) ? currentAge({ dob, age: null, ageRecordedOn: null }, ageRecordedOn) : parseAge(input.age ?? null);
  const status = (input.status as Member["status"]) || (parts.deceasedHint ? "DECEASED" : "ACTIVE");
  const en = englishParts(parts, input);
  return {
    title: parts.title,
    firstName: parts.firstName,
    middleName: parts.middleName,
    surname: parts.surname,
    ...en,
    nameRaw: input.nameRaw ?? fullName(parts),
    searchKey: computeSearchKey({ ...parts, ...en, mobile }, familyCode),
    isHead: !!input.isHead || relation === "SELF",
    relation,
    relationRaw: input.relationRaw ?? "",
    gender,
    age,
    ageRecordedOn: age !== null ? ageRecordedOn : null,
    dob: dob && !isNaN(dob.getTime()) ? dob : null,
    education: (input.education ?? "").trim(),
    occupation: (input.occupation ?? "").trim(),
    mobile,
    bloodGroup: normalizeBloodGroup(input.bloodGroup ?? ""),
    status,
    serial: input.serial ?? 0,
  } satisfies Partial<Prisma.MemberUncheckedCreateInput>;
}

export type FamilyWithMembers = Family & { members: Member[] };

/**
 * Only the columns the voter rules, voter lists, downloads and public search use (4 Nov 2026). Reading all
 * ~45 member columns made the database layer about 4x slower; Aadhaar data and audit fields are not needed here.
 */
export const VOTER_MEMBER_SELECT = {
  id: true, familyId: true, serial: true, title: true, firstName: true, middleName: true, surname: true,
  firstNameEn: true, middleNameEn: true, surnameEn: true, searchKey: true, isHead: true, relation: true, relationRaw: true,
  gender: true, age: true, ageRecordedOn: true, dob: true, education: true, occupation: true, mobile: true, bloodGroup: true,
  status: true, dateOfDeath: true, voterNo: true, kycFileKey: true, kycDocType: true, aadhaarBackKey: true, photoKey: true,
  application: { select: { decision: true } }, oldList2021: true,
} satisfies Prisma.MemberSelect;
export const VOTER_FAMILY_SELECT = {
  id: true, code: true, headName: true, headNameEn: true, address: true, addressEn: true, area: true,
  panth: true, panthStatus: true, status: true, voterOverride: true,
} satisfies Prisma.FamilySelect;
export type VoterMember = Prisma.MemberGetPayload<{ select: typeof VOTER_MEMBER_SELECT }>;
export type VoterFamily = Prisma.FamilyGetPayload<{ select: typeof VOTER_FAMILY_SELECT }>;

export interface VoterRow {
  member: VoterMember;
  family: VoterFamily;
  result: EligibilityResult;
}

/** Evaluate every member against the voter rules. */
type Evaluated = { rows: VoterRow[]; ageDate: Date; electionDate: Date | null; applyStatusRules: boolean };

/** Voter rules over every living member. Reused for a few seconds (voterCache.ts); fresh: always recalculate. */
export function evaluateAll(opts: { fresh?: boolean } = {}): Promise<Evaluated> {
  return opts.fresh ? evaluateNow() : cachedVoters(evaluateNow);
}

async function evaluateNow(): Promise<Evaluated> {
  const settings = await getSettings();
  const ageDate = effectiveAgeDate(settings);
  // deleted and moved-out families / members are not part of any list (decided 7 Oct 2026)
  const families = await prisma.family.findMany({
    where: { ...LIVE, status: { not: "MOVED_OUT" } },
    select: { ...VOTER_FAMILY_SELECT, members: { where: { ...LIVE, status: { not: "MOVED_OUT" } }, select: VOTER_MEMBER_SELECT } },
  });
  const rows: VoterRow[] = [];
  for (const f of families) {
    for (const m of f.members) {
      rows.push({ member: m, family: f, result: checkVoter(m, f, { asOfDate: ageDate, applyStatusRules: settings.applyStatusRules }) });
    }
  }
  return { rows, ageDate, electionDate: settings.electionDate, applyStatusRules: settings.applyStatusRules };
}

/** Voter list order: surname, then first name, then middle name (Marathi alphabetical). */
export function sortBySurname<T extends { member: Pick<Member, "surname" | "firstName" | "middleName"> }>(rows: T[]): T[] {
  return [...rows].sort(
    (a, b) =>
      collator.compare(a.member.surname, b.member.surname) ||
      collator.compare(a.member.firstName, b.member.firstName) ||
      collator.compare(a.member.middleName, b.member.middleName),
  );
}

export function displayAge(r: EligibilityResult): string {
  if (r.age.min === null) return "";
  return r.age.min === r.age.max ? String(r.age.min) : `${r.age.min}-${r.age.max}`;
}

/**
 * The head's relation is "self", which says nothing about gender. If the family has a
 * wife (पत्नी/बायको) the head is male; if it has a husband, female.
 */
export async function inferHeadGender(familyId: string, tx: Pick<typeof prisma, "member"> = prisma) {
  const members = await tx.member.findMany({ where: { familyId }, select: { id: true, relation: true, gender: true } });
  const head = members.find((m) => m.relation === "SELF" && m.gender === "UNKNOWN");
  if (!head) return;
  const hasWife = members.some((m) => m.relation === "WIFE");
  const hasHusband = members.some((m) => m.relation === "HUSBAND");
  if (hasWife !== hasHusband) await tx.member.update({ where: { id: head.id }, data: { gender: hasWife ? "MALE" : "FEMALE" } });
}
