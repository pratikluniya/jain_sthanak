// "Found on Aadhaar card" with Use / No buttons (23 Nov 2026). Shown only for fields the member is still missing.
import type { Suggestion } from "@/lib/aadhaarSuggest";
import { useAadhaarSuggestion } from "@/app/(app)/aadhaarActions";

const show = (s: Suggestion) => (s.field === "dob" ? s.value.split("-").reverse().join("/") : s.value);

export default function AadhaarSuggestions({ memberId, items, t }: { memberId: string; items: Suggestion[]; t: Record<"ar_found" | "ar_use" | "ar_no" | "ar_dob" | "ar_age" | "ar_mobile" | "ar_aadhaar", string> }) {
  if (!items.length) return null;
  const label = { dob: t.ar_dob, age: t.ar_age, mobile: t.ar_mobile, aadhaar: t.ar_aadhaar };
  return (
    <div className="mt-2 rounded-lg border border-sky-200 bg-sky-50 p-2 text-sm">
      <div className="text-xs font-semibold text-sky-800">{t.ar_found}</div>
      {items.map((s) => (
        <form key={s.field} action={useAadhaarSuggestion} className="mt-1 flex flex-wrap items-center gap-2">
          <input type="hidden" name="memberId" value={memberId} />
          <input type="hidden" name="field" value={s.field} />
          <span>{label[s.field]}: <b>{show(s)}</b></span>
          <button name="use" value="1" className="btn-primary btn-sm">{t.ar_use}</button>
          <button name="use" value="0" className="btn-secondary btn-sm">{t.ar_no}</button>
        </form>
      ))}
    </div>
  );
}
