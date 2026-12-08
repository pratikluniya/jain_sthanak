// Reading a missing date of birth or mobile number from an uploaded Aadhaar card (decided 23 Nov 2026).
//  - The card is read on our own server with Tesseract (open-source text recognition); it is never sent elsewhere.
//  - Only what the app is missing is looked for, and nothing is saved by itself: a volunteer sees
//    "found on Aadhaar" on the family page and taps Use (or No).
//  - A card with only the year of birth gives an age (this year minus the year of birth).
//  - The Aadhaar number (8 Dec 2026): read only when the member has none saved, checked with Aadhaar's own
//    check digit, kept encrypted (never as plain text) and offered with Use / No like the rest.
import { execFile } from "node:child_process";
import { mkdtemp, readdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import { promisify } from "node:util";

const run = promisify(execFile);

export interface AadhaarFound {
  dob?: string; // YYYY-MM-DD
  yob?: number; // year of birth when the card has no full date
  mobile?: string; // 10 digits
  aadhaar?: string; // 12 digits, only while reading: stored encrypted (aadhaarEnc)
}

/** What the app stores after reading: what was found, when, and which suggestions a volunteer turned down. */
export interface AadhaarRead extends AadhaarFound {
  readAt: string;
  failed?: boolean;
  dismissed?: ("dob" | "age" | "mobile" | "aadhaar")[];
  v?: number; // 2 = also looked for the Aadhaar number
  aadhaarEnc?: string; // the number found, encrypted
  aadhaarLast4?: string;
}

const pad = (n: number) => String(n).padStart(2, "0");

function validDate(d: number, m: number, y: number, today: Date): string | undefined {
  if (y < 1900 || m < 1 || m > 12 || d < 1 || d > 31) return undefined;
  const dt = new Date(Date.UTC(y, m - 1, d));
  if (dt.getUTCMonth() !== m - 1 || dt > today) return undefined;
  return `${y}-${pad(m)}-${pad(d)}`;
}

/**
 * Finds the date of birth (or year of birth) and a labelled mobile number in the text of an Aadhaar card.
 * Cards print "जन्म तारीख/DOB: 12/03/1985" or "Year of Birth : 1985"; the e-Aadhaar letter may print "Mobile: 98xxxxxxxx".
 * A mobile number is taken only next to the word Mobile, so the Aadhaar number or VID is never mistaken for one.
 */
export function parseAadhaarText(raw: string, today: Date = new Date()): AadhaarFound {
  const text = raw.replace(/[|]/g, " ").replace(/[ \t]+/g, " ");
  const found: AadhaarFound = {};

  const dobLabel = /(?:D\s*O\s*B|Date\s*of\s*Birth|जन्म\s*तारीख|जन्म\s*दिनांक)\s*[:：.\-]?\s*(\d{1,2})\s*[\/\-.]\s*(\d{1,2})\s*[\/\-.]\s*(\d{4})/i.exec(text);
  if (dobLabel) found.dob = validDate(+dobLabel[1], +dobLabel[2], +dobLabel[3], today);
  if (!found.dob) {
    // a date on its own line near the top of the card (labels are often misread)
    const anyDate = /(?:^|\s)(\d{2})\/(\d{2})\/(\d{4})(?:\s|$)/.exec(text);
    if (anyDate && !/(?:issue|download|print|जारी)/i.test(text.slice(Math.max(0, anyDate.index - 30), anyDate.index))) {
      found.dob = validDate(+anyDate[1], +anyDate[2], +anyDate[3], today);
    }
  }
  if (!found.dob) {
    const yob = /(?:Year\s*of\s*Birth|YOB|जन्म\s*वर्ष)\s*[:：.\-]?\s*(\d{4})/i.exec(text);
    if (yob && +yob[1] >= 1900 && +yob[1] <= today.getFullYear()) found.yob = +yob[1];
  }

  if (!found.dob) delete found.dob;
  const aadhaar = findAadhaarNumber(text);
  if (aadhaar) found.aadhaar = aadhaar;
  const mob = /(?:Mobile|Mob\.?|मोबाईल|मोबाइल)\s*(?:No\.?|Number)?\s*[:：.\-]?\s*((?:\d\s*){10})(?!\d)/i.exec(text);
  if (mob) {
    const d = mob[1].replace(/\s/g, "");
    if (/^[6-9]\d{9}$/.test(d)) found.mobile = d;
  }
  return found;
}

// Verhoeff check digit, used by every Aadhaar number (UIDAI)
const VD = [[0,1,2,3,4,5,6,7,8,9],[1,2,3,4,0,6,7,8,9,5],[2,3,4,0,1,7,8,9,5,6],[3,4,0,1,2,8,9,5,6,7],[4,0,1,2,3,9,5,6,7,8],[5,9,8,7,6,0,4,3,2,1],[6,5,9,8,7,1,0,4,3,2],[7,6,5,9,8,2,1,0,4,3],[8,7,6,5,9,3,2,1,0,4],[9,8,7,6,5,4,3,2,1,0]];
const VP = [[0,1,2,3,4,5,6,7,8,9],[1,5,7,6,2,8,3,0,9,4],[5,8,0,3,7,9,6,1,4,2],[8,9,1,6,0,4,3,5,2,7],[9,4,5,3,1,2,6,8,7,0],[4,2,8,6,5,7,3,9,0,1],[2,7,9,3,8,0,6,4,1,5],[7,0,4,6,9,1,3,2,5,8]];
export function verhoeffOk(num: string): boolean {
  let c = 0;
  const d = num.split("").reverse().map(Number);
  for (let i = 0; i < d.length; i++) c = VD[c][VP[i % 8][d[i]]];
  return c === 0;
}

/**
 * The 12-digit Aadhaar number printed as "1234 5678 9012". A 16-digit VID ("VID : 9123 4567 8901 2345") is not taken,
 * and the number must start with 2-9 and pass the check digit, so a misread digit is almost always caught.
 */
export function findAadhaarNumber(text: string): string | undefined {
  const t = text.replace(/[०-९]/g, (x) => String("०१२३४५६७८९".indexOf(x)));
  const re = /(?<![\d])(\d{4})[ \t]?(\d{4})[ \t]?(\d{4})(?![ \t]?\d)/g;
  for (const m of t.matchAll(re)) {
    const before = t.slice(Math.max(0, m.index! - 12), m.index);
    if (/VID\s*[:：]?\s*$/i.test(before)) continue;
    const n = m[1] + m[2] + m[3];
    if (/^[2-9]\d{11}$/.test(n) && verhoeffOk(n)) return n;
  }
  return undefined;
}

/** Text of one card picture (or the pages of a PDF), read on this server. Empty when Tesseract is not installed. */
export async function cardText(data: Buffer, contentType: string): Promise<string> {
  const dir = await mkdtemp(path.join(tmpdir(), "aadhaar-"));
  try {
    const images: string[] = [];
    if (contentType === "application/pdf") {
      await writeFile(path.join(dir, "card.pdf"), data);
      await run("pdftoppm", ["-r", "200", "-png", "-l", "3", path.join(dir, "card.pdf"), path.join(dir, "page")], { timeout: 60_000 });
      for (const f of (await readdir(dir)).sort()) if (f.startsWith("page") && f.endsWith(".png")) images.push(path.join(dir, f));
    } else {
      const p = path.join(dir, "card.img");
      await writeFile(p, data);
      images.push(p);
    }
    let text = "";
    for (const img of images) {
      const { stdout } = await run("tesseract", [img, "stdout", "-l", "eng", "--psm", "3"], { timeout: 60_000, maxBuffer: 4 * 1024 * 1024 });
      text += `${stdout}\n`;
    }
    return text;
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
}

/** Merge what the front and back give (the front wins). */
export function mergeFound(...parts: AadhaarFound[]): AadhaarFound {
  const out: AadhaarFound = {};
  for (const p of parts) {
    if (!out.dob && p.dob) out.dob = p.dob;
    if (!out.yob && p.yob) out.yob = p.yob;
    if (!out.mobile && p.mobile) out.mobile = p.mobile;
    if (!out.aadhaar && p.aadhaar) out.aadhaar = p.aadhaar;
  }
  if (out.dob) delete out.yob;
  return out;
}
