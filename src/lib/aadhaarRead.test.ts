import { test } from "node:test";
import assert from "node:assert/strict";
import { mergeFound, parseAadhaarText } from "./aadhaarRead";

const today = new Date("2026-11-23T00:00:00Z");

test("Aadhaar text: date of birth, year of birth, mobile", () => {
  assert.deepEqual(parseAadhaarText("Smita Pramod Sabadra\nजन्म तारीख/DOB: 12/03/1968\nस्त्री/ FEMALE", today), { dob: "1968-03-12" });
  assert.deepEqual(parseAadhaarText("DOB : 05-11-1990", today), { dob: "1990-11-05" });
  assert.deepEqual(parseAadhaarText("जन्म वर्ष / Year of Birth : 1958\nMALE", today), { yob: 1958 });
  assert.deepEqual(parseAadhaarText("To\nSmita Sabadra\nMobile: 9822 511 384\n1234 5678 9012", today), { mobile: "9822511384" });
  assert.deepEqual(parseAadhaarText("1234 5678 9012\nVID : 9123 4567 8901 2345", today), {}, "Aadhaar number and VID are not a mobile");
  assert.deepEqual(parseAadhaarText("DOB: 31/02/1980", today), {}, "impossible date");
  assert.deepEqual(parseAadhaarText("DOB: 01/01/2030", today), {}, "date in the future");
  assert.deepEqual(parseAadhaarText("Issue Date: 01/05/2015", today), {}, "issue date is not a birth date");
  assert.deepEqual(parseAadhaarText("Mobile: 1234567890", today), {}, "not an Indian mobile");
});

test("front and back are merged; a full date beats a year", () => {
  assert.deepEqual(mergeFound({ yob: 1960 }, { dob: "1960-04-02", mobile: "9876543210" }), { dob: "1960-04-02", mobile: "9876543210" });
  assert.deepEqual(mergeFound({ dob: "1970-01-02" }, { dob: "1971-01-02" }), { dob: "1970-01-02" });
});
