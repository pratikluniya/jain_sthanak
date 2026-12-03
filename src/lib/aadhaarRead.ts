// Reading a missing date of birth or mobile number from an uploaded Aadhaar card (decided 23 Nov 2026).
//  - The card is read on our own server with Tesseract (open-source text recognition); it is never sent elsewhere.
//  - Only what the app is missing is looked for, and nothing is saved by itself: a volunteer sees
//    "found on Aadhaar" on the family page and taps Use (or No).
//  - A card with only the year of birth gives an age (this year minus the year of birth).
//  - The Aadhaar number on the card is not read or kept by this.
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
}

/** What the app stores after reading: what was found, when, and which suggestions a volunteer turned down. */
export interface AadhaarRead extends AadhaarFound {
  readAt: string;
  failed?: boolean;
  dismissed?: ("dob" | "age" | "mobile")[];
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
  const mob = /(?:Mobile|Mob\.?|मोबाईल|मोबाइल)\s*(?:No\.?|Number)?\s*[:：.\-]?\s*((?:\d\s*){10})(?!\d)/i.exec(text);
  if (mob) {
    const d = mob[1].replace(/\s/g, "");
    if (/^[6-9]\d{9}$/.test(d)) found.mobile = d;
  }
  return found;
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
  }
  if (out.dob) delete out.yob;
  return out;
}
