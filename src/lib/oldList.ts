// The 2021 voter-member list: people who did not fill a form, reviewed one by one on /old-list (3 Dec 2026).
import { z } from "zod";

const TITLE_AS_IN_APP: Record<string, string> = { "श्री": "श्री", "सौ": "सौ.", "कु": "कु.", "चि": "चि.", "श्रीमती": "श्रीमती", "डॉ": "डॉ.", "स्व": "" };
/** Title written the way the app writes it ("सौ" -> "सौ."). */
export const appTitle = (t: string) => TITLE_AS_IN_APP[t.replace(/\.$/, "")] ?? t;

export const SKIP_REASONS = ["IN_APP", "DECEASED", "MOVED_OUT", "MARRIED_OUT", "OTHER"] as const;
export type SkipReason = (typeof SKIP_REASONS)[number];

const Suggestion = z.object({
  kind: z.enum(["inApp", "family", "newHead", "groupMember", "single"]),
  text: z.string(),
  code: z.string().optional(),
  relation: z.string().optional(),
  note: z.string().optional(),
  hints: z.array(z.object({ code: z.string(), text: z.string() })).max(5).optional(), // app families with the same surname
});
export type OldListSuggestion = z.infer<typeof Suggestion>;

export const OldListFile = z.object({
  kind: z.literal("old-list-2021"),
  version: z.literal(1),
  entries: z
    .array(
      z.object({
        oldSerial: z.number().int().positive(),
        listNo: z.number().int().nonnegative(),
        raw: z.string().min(1),
        title: z.string(),
        firstName: z.string().min(1),
        middleName: z.string(),
        surname: z.string().min(1),
        gender: z.enum(["MALE", "FEMALE", "UNKNOWN"]),
        address: z.string(),
        groupKey: z.string(),
        suggestion: Suggestion,
      }),
    )
    .min(1)
    .max(2000),
});
export type OldListFileT = z.infer<typeof OldListFile>;

export function asSuggestion(v: unknown): OldListSuggestion | null {
  const r = Suggestion.safeParse(v);
  return r.success ? r.data : null;
}

/** Family head name as the app writes it: "श्री अजित शांतीलाल ओस्तवाल". */
export function headNameOf(e: { title: string; firstName: string; middleName: string; surname: string }) {
  return [appTitle(e.title), e.firstName, e.middleName, e.surname].map((x) => x.trim()).filter(Boolean).join(" ");
}

/** Shown under "family groups" (proposed family, matching app family, or maybe already in the app) rather than "single". */
export function inGroupsTab(e: { groupKey: string; suggestion: unknown }): boolean {
  return !!e.groupKey || ["family", "inApp"].includes(asSuggestion(e.suggestion)?.kind ?? "");
}
