import { test } from "node:test";
import assert from "node:assert/strict";
import { appTitle, headNameOf, OldListFile } from "./oldList";
import { checkVoter } from "./eligibility";

test("old list: titles and head name as the app writes them", () => {
  assert.equal(appTitle("सौ"), "सौ.");
  assert.equal(appTitle("श्री"), "श्री");
  assert.equal(headNameOf({ title: "श्री", firstName: "अजित", middleName: "शांतीलाल", surname: "ओस्तवाल" }), "श्री अजित शांतीलाल ओस्तवाल");
});

test("old list file is checked before loading", () => {
  const ok = OldListFile.safeParse({ kind: "old-list-2021", version: 1, entries: [{ oldSerial: 1183, listNo: 2, raw: "श्री. ओस्तवाल अजित शांतीलाल", title: "श्री", firstName: "अजित", middleName: "शांतीलाल", surname: "ओस्तवाल", gender: "MALE", address: "आनंदपुजा सोसा.", groupKey: "G001", suggestion: { kind: "newHead", text: "x" } }] });
  assert.equal(ok.success, true);
  assert.equal(OldListFile.safeParse({ kind: "other", version: 1, entries: [] }).success, false);
});

test("2021-list members count as 18+ without an age (3 Dec 2026)", () => {
  const fam = { panth: "STHANAKVASI", panthStatus: "CONFIRMED", status: "ACTIVE", voterOverride: "AUTO" };
  const asOf = { asOfDate: new Date("2026-10-01") };
  const noAge = { age: null, ageRecordedOn: null, dob: null, status: "ACTIVE" };
  assert.equal(checkVoter({ ...noAge, oldList2021: true }, fam, asOf).eligible, true);
  assert.deepEqual(checkVoter(noAge, fam, asOf).reasons, ["AGE_UNKNOWN"]);
  assert.equal(checkVoter({ ...noAge, oldList2021: true, age: 15, ageRecordedOn: new Date("2026-10-01") }, fam, asOf).eligible, false, "a real age still counts");
});
