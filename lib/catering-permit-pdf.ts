// Client-side PDF generation: pdf-lib runs in the browser, no Node.js APIs needed.
// The blank DEH packet is fetched from /assets/catering-packet-2025-08-25.pdf
// (Santa Clara County DEH Caterer Permit Application Packet, Rev 08-24/08-25).
//
// The packet is a flat PDF (no form fields), so we stamp text on top of it.
// Every coordinate below was MEASURED from the blank packet's own vector
// geometry (underlines, table rules and checkbox squares), not eyeballed:
//   • text baselines sit 2pt above the printed underline (or inside the cell)
//   • text starts just after its printed label and is fitted to the space
//     before the next label (shrinks, then truncates) so it never overlaps
//   • checkmarks are drawn as an "X" centred on the measured checkbox centre
// Coordinates are PDF points with the origin at the bottom-left of a
// 612×792 (US Letter) page. If DEH publishes a new revision of the packet,
// these numbers must be re-measured — see scripts/measure-permit-pdf.py.
import type { PDFDocument, PDFFont, PDFPage, RGB } from "pdf-lib";
import type { CateringPermitData, MenuItem } from "./catering-permit";

// Type-only import: erased at compile time, so Turbopack never bundles pdf-lib.
type PdfLibModule = typeof import("pdf-lib");

// ─── Culinary Block constants (the rental kitchen / approved facility) ───────
const CB = {
  name: "Culinary Block",
  street: "1901 Las Plumas Ave",
  city: "San Jose",
  state: "CA",
  zip: "95133",
  email: "culinaryblockcatering@gmail.com",
  phone: "4156994397",
} as const;

const PACKET_URL = "/assets/catering-packet-2025-08-25.pdf";

// Page indices in the packet (0-based).
const P = {
  permitApp: 1, // "Permit Application & Certification Statement"
  rentalKitchen: 4, // "Rental Kitchen Agreement Form"
  wopsA: 5, // WOPS cover + Section A (business plan)
  wopsMenu: 6, // Section B.1–B.4 (menu tables)
  worksheets: [7, 8, 9, 10, 11], // B.5 step worksheets 3a, 3b, 3c, 3d, 4
  wopsC: 12, // Section 7–10, C, D, first 3 initials
  wopsSign: 13, // remaining 6 initials + signature
} as const;

// ─── pdf-lib loader ──────────────────────────────────────────────────────────
// pdf-lib's browser build is served from our own origin (public/vendor, copied
// from node_modules/pdf-lib/dist) so the download doesn't depend on a CDN that
// school/corporate networks or ad blockers may block. unpkg is only a fallback.
const PDF_LIB_SOURCES = [
  "/vendor/pdf-lib-1.17.1.min.js",
  "https://unpkg.com/pdf-lib@1.17.1/dist/pdf-lib.min.js",
];

function loadScript(src: string): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const script = document.createElement("script");
    script.src = src;
    script.async = true;
    script.onload = () => resolve();
    script.onerror = () => {
      script.remove();
      reject(new Error(`Failed to load ${src}`));
    };
    document.head.appendChild(script);
  });
}

async function loadPdfLib(): Promise<PdfLibModule> {
  if (typeof window === "undefined") {
    throw new Error("PDF generation is browser-only");
  }

  const globalAny = window as unknown as { PDFLib?: PdfLibModule };

  for (const src of PDF_LIB_SOURCES) {
    if (globalAny.PDFLib) break;
    try {
      await loadScript(src);
    } catch {
      // try the next source
    }
  }

  if (!globalAny.PDFLib) {
    throw new Error("Could not load the PDF library. Check your internet connection and try again.");
  }
  return globalAny.PDFLib;
}

// ─── Text helpers (pure, exported for testing) ───────────────────────────────

/** Symbols the AI likes to use that the standard PDF fonts cannot encode. */
const CHAR_REPLACEMENTS: Record<string, string> = {
  "≥": ">=",
  "≤": "<=",
  "→": "->",
  "←": "<-",
  "⇒": "=>",
  "≈": "~",
  "℉": "°F",
  "℃": "°C",
  "Đ": "D",
  "đ": "d",
  "Ł": "L",
  "ł": "l",
  "Ø": "O",
  " ": " ",
  " ": " ",
  " ": " ",
  "\t": " ",
};

/**
 * Make text encodable by a standard (WinAnsi) PDF font. Without this, a single
 * "≥" or a Vietnamese name such as "Nguyễn" makes pdf-lib throw and the whole
 * download fails. Accents are stripped only when the font lacks the accented
 * character; anything still unencodable (e.g. Chinese) is dropped and reported.
 */
export function toPdfSafeText(
  text: string,
  supported: Set<number>
): { text: string; dropped: boolean } {
  let out = "";
  let dropped = false;
  for (const ch of text) {
    const code = ch.codePointAt(0) ?? 0;
    if (ch === "\n") {
      out += ch;
      continue;
    }
    if (supported.has(code)) {
      out += ch;
      continue;
    }
    const replacement = CHAR_REPLACEMENTS[ch];
    if (replacement !== undefined) {
      out += replacement;
      continue;
    }
    const base = ch.normalize("NFD").replace(/[̀-̛ͯ]/g, "");
    if (base && [...base].every((c) => supported.has(c.codePointAt(0) ?? 0))) {
      out += base;
      continue;
    }
    dropped = true;
  }
  return { text: out, dropped };
}

/** Collapse whitespace (keeping explicit newlines when asked). */
function clean(text: string | undefined | null, keepNewlines = false): string {
  if (!text) return "";
  const t = String(text).replace(/\r\n?/g, "\n");
  if (keepNewlines) {
    return t
      .split("\n")
      .map((l) => l.replace(/\s+/g, " ").trim())
      .filter(Boolean)
      .join("\n");
  }
  return t.replace(/\s+/g, " ").trim();
}

export type ProcedureStep =
  | "storage"
  | "preparation"
  | "cooking"
  | "cooling"
  | "reheating"
  | "delivery";

const STEP_ORDER: ProcedureStep[] = [
  "storage",
  "preparation",
  "cooking",
  "cooling",
  "reheating",
  "delivery",
];

/**
 * Split AI-written procedure text into the worksheet's 6 steps.
 * A step label only counts when it starts a line/sentence (optionally
 * numbered, e.g. "3. Cooking:" or "Step 3 - Cooking:") AND is followed by a
 * colon or dash. This stops "Cooking: Cook rice…" from eating the word "Cook".
 */
export function parseProcedureSteps(text: string): Record<ProcedureStep, string> {
  const steps: Record<ProcedureStep, string> = {
    storage: "",
    preparation: "",
    cooking: "",
    cooling: "",
    reheating: "",
    delivery: "",
  };
  const source = (text || "").replace(/\r\n?/g, "\n");
  if (!source.trim()) return steps;

  const labelPattern =
    /(^|\n|[.;!]\s+|\s{2,})[\s*•-]*(?:\(?\d+[.)]\s*|step\s*\d+\s*[-–—:.)]?\s*)?\**(storage|storing|store|preparation|preparing|prep|cooking|cook|cooling|cool|reheating|reheat|delivery|delivering|deliver|transportation|transport)\**\s*(?:\([^)\n]*\))?\s*\**\s*[:\-–—]\**\s*/gi;

  const matches: { key: ProcedureStep; start: number; end: number }[] = [];
  let m: RegExpExecArray | null;
  while ((m = labelPattern.exec(source)) !== null) {
    const word = m[2].toLowerCase();
    let key: ProcedureStep;
    if (word.startsWith("stor")) key = "storage";
    else if (word.startsWith("prep")) key = "preparation";
    else if (word.startsWith("cook")) key = "cooking";
    else if (word.startsWith("cool")) key = "cooling";
    else if (word.startsWith("reheat")) key = "reheating";
    else key = "delivery";
    // m[1] is the boundary (newline / ". "), which belongs to the previous step.
    matches.push({ key, start: m.index + m[1].length, end: m.index + m[0].length });
    if (m[0].length === 0) labelPattern.lastIndex++;
  }

  if (matches.length === 0) {
    // No recognizable labels — keep everything together in Preparation
    // (the largest box near the top) rather than losing it.
    steps.preparation = clean(source);
    return steps;
  }

  const before = clean(source.slice(0, matches[0].start));
  for (let i = 0; i < matches.length; i++) {
    const end = i + 1 < matches.length ? matches[i + 1].start : source.length;
    const content = clean(source.slice(matches[i].end, end));
    if (content) {
      const key = matches[i].key;
      steps[key] = steps[key] ? `${steps[key]} ${content}` : content;
    }
  }
  if (before) steps.storage = clean(`${before} ${steps.storage}`);
  return steps;
}

export type DayKey = "mon" | "tue" | "wed" | "thu" | "fri" | "sat" | "sun";
const DAY_KEYS: DayKey[] = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"];

/**
 * Understand "Monday", "Mon-Fri", "weekdays", "weekends", "daily", etc.
 */
export function parseOperatingDays(days: string[] | undefined): Set<DayKey> {
  const result = new Set<DayKey>();
  const dayRe = "(mon|tue|wed|thu|fri|sat|sun)[a-z]*\\.?";
  for (const raw of days ?? []) {
    const s = raw.toLowerCase();
    if (/(every\s*day|everyday|daily|7 days|seven days|all week)/.test(s)) {
      DAY_KEYS.forEach((d) => result.add(d));
      continue;
    }
    if (/weekday/.test(s)) (["mon", "tue", "wed", "thu", "fri"] as DayKey[]).forEach((d) => result.add(d));
    if (/weekend/.test(s)) (["sat", "sun"] as DayKey[]).forEach((d) => result.add(d));

    let rest = s;
    const rangeRe = new RegExp(`${dayRe}\\s*(?:-|–|—|to|through|thru)\\s*${dayRe}`, "g");
    let r: RegExpExecArray | null;
    while ((r = rangeRe.exec(s)) !== null) {
      let i = DAY_KEYS.indexOf(r[1] as DayKey);
      const j = DAY_KEYS.indexOf(r[2] as DayKey);
      for (let guard = 0; guard < 7; guard++) {
        result.add(DAY_KEYS[i]);
        if (i === j) break;
        i = (i + 1) % 7;
      }
      rest = rest.replace(r[0], " ");
    }
    const singleRe = new RegExp(`\\b${dayRe}`, "g");
    while ((r = singleRe.exec(rest)) !== null) result.add(r[1] as DayKey);
  }
  return result;
}

/** Split "(408) 555-9876" into area code + local number for "( ___ ) ____" fields. */
export function splitUsPhone(phone: string): { area: string; local: string } | null {
  const digits = (phone || "").replace(/\D/g, "");
  const ten = digits.length === 11 && digits.startsWith("1") ? digits.slice(1) : digits;
  if (ten.length !== 10) return null;
  return { area: ten.slice(0, 3), local: `${ten.slice(3, 6)}-${ten.slice(6)}` };
}

/** Pull a trailing "Apt 2B" / "Unit 5" / "#12" off a street address. */
export function splitUnit(street: string): { street: string; unit: string } {
  const m = (street || "").match(/^(.*?)(?:,\s*|\s+)(?:apt\.?|apartment|unit|suite|ste\.?|#)\s*#?\s*([\w-]+)\s*$/i);
  if (!m) return { street: clean(street), unit: "" };
  return { street: clean(m[1]), unit: m[2] };
}

/** Parse "1901 Las Plumas Ave, San Jose, CA 95133" into parts (falls back to Culinary Block). */
function splitAddress(address: string) {
  const parts = (address || "").split(",").map((p) => p.trim()).filter(Boolean);
  const stateZip = parts[2]?.match(/^([A-Za-z]{2})\s*(\d{5})?/);
  return {
    street: parts[0] || CB.street,
    city: parts[1] || CB.city,
    state: stateZip?.[1]?.toUpperCase() || CB.state,
    zip: stateZip?.[2] || address.match(/\b(\d{5})\b/)?.[1] || CB.zip,
  };
}

function getInitials(name: string): string {
  return name
    .trim()
    .split(/\s+/)
    .map((w) => w[0]?.toUpperCase() ?? "")
    .join("");
}

function todayFormatted(): string {
  return new Date().toLocaleDateString("en-US", {
    month: "2-digit",
    day: "2-digit",
    year: "numeric",
  });
}

// ─── Drawing context ─────────────────────────────────────────────────────────
interface TextOpts {
  /** Max width the text may occupy before the next printed label. */
  w: number;
  size?: number;
  minSize?: number;
  /** Centre the text within [x, x + w]. */
  center?: boolean;
}

interface BoxOpts {
  x: number;
  /** y of the box's top edge (text starts just below it). */
  top: number;
  /** y of the box's bottom edge. */
  bottom: number;
  w: number;
  size?: number;
  minSize?: number;
}

function makeDrawer(font: PDFFont, color: RGB, unsupported: Set<string>, fieldName: { current: string }) {
  const supported = new Set(font.getCharacterSet());

  const safe = (raw: string, keepNewlines = false) => {
    const { text, dropped } = toPdfSafeText(clean(raw, keepNewlines), supported);
    if (dropped) unsupported.add(fieldName.current);
    return keepNewlines ? clean(text, true) : clean(text);
  };

  const width = (t: string, size: number) => font.widthOfTextAtSize(t, size);

  /** Shrink to fit, then truncate with an ellipsis as a last resort. */
  const fit = (t: string, maxW: number, size: number, minSize: number) => {
    if (width(t, size) <= maxW) return { t, size };
    const shrunk = Math.max(minSize, Math.floor(((size * maxW) / width(t, size)) * 4) / 4);
    if (width(t, shrunk) <= maxW) return { t, size: shrunk };
    let cut = t;
    while (cut.length > 1 && width(`${cut}…`, minSize) > maxW) cut = cut.slice(0, -1);
    return { t: `${cut.trimEnd()}…`, size: minSize };
  };

  const text = (page: PDFPage, raw: string | number | undefined | null, x: number, y: number, o: TextOpts) => {
    if (raw === undefined || raw === null || raw === "") return;
    const s = safe(String(raw));
    if (!s) return;
    const { t, size } = fit(s, o.w, o.size ?? 10, o.minSize ?? 6.5);
    const dx = o.center ? Math.max(0, (o.w - width(t, size)) / 2) : 0;
    page.drawText(t, { x: x + dx, y, size, font, color });
  };

  /** Draw an X centred on a checkbox whose centre is (cx, cy). */
  const check = (page: PDFPage, cx: number, cy: number, on: boolean, half = 3.2) => {
    if (!on) return;
    const thickness = 1.3;
    page.drawLine({ start: { x: cx - half, y: cy - half }, end: { x: cx + half, y: cy + half }, thickness, color });
    page.drawLine({ start: { x: cx - half, y: cy + half }, end: { x: cx + half, y: cy - half }, thickness, color });
  };

  const wrap = (t: string, maxW: number, size: number): string[] => {
    const lines: string[] = [];
    for (const para of t.split("\n")) {
      let line = "";
      for (const word of para.split(" ")) {
        if (!word) continue;
        const candidate = line ? `${line} ${word}` : word;
        if (width(candidate, size) <= maxW) {
          line = candidate;
          continue;
        }
        if (line) lines.push(line);
        // Break words that are longer than a whole line (URLs, etc.)
        let w = word;
        while (width(w, size) > maxW && w.length > 1) {
          let i = w.length - 1;
          while (i > 1 && width(w.slice(0, i), size) > maxW) i--;
          lines.push(w.slice(0, i));
          w = w.slice(i);
        }
        line = w;
      }
      if (line) lines.push(line);
    }
    return lines;
  };

  /**
   * Fill a multi-line box: largest font size that fits wins; if even the
   * minimum size overflows, the last visible line ends with an ellipsis.
   * Returns true when everything fit.
   */
  const paragraph = (page: PDFPage, raw: string, b: BoxOpts): boolean => {
    const s = safe(raw, true);
    if (!s) return true;
    const maxSize = b.size ?? 9;
    const minSize = b.minSize ?? 6.5;
    const pad = 3;
    const height = b.top - b.bottom - pad * 2;
    for (let size = maxSize; size >= minSize; size -= 0.5) {
      const leading = size * 1.22;
      const lines = wrap(s, b.w, size);
      const needed = size + (lines.length - 1) * leading;
      if (needed <= height || size - 0.5 < minSize) {
        const fitsAll = needed <= height;
        const maxLines = Math.max(1, Math.floor((height - size) / leading) + 1);
        const shown = fitsAll ? lines : lines.slice(0, maxLines);
        if (!fitsAll && shown.length) {
          let last = shown[shown.length - 1];
          while (last.length > 1 && width(`${last}…`, size) > b.w) last = last.slice(0, -1);
          shown[shown.length - 1] = `${last.trimEnd()}…`;
        }
        let y = b.top - pad - size;
        for (const line of shown) {
          page.drawText(line, { x: b.x, y, size, font, color });
          y -= leading;
        }
        return fitsAll;
      }
    }
    return true;
  };

  return { text, check, paragraph };
}

// ─── Worksheet geometry (B.5) ────────────────────────────────────────────────
// Right-hand content column of each step box: x 221.3 → 576.2.
type StepBoxes = Record<ProcedureStep, { top: number; bottom: number }>;
const WORKSHEET_3x: { menuItemBaseline: number; steps: StepBoxes } = {
  menuItemBaseline: 707.6,
  steps: {
    storage: { top: 692.4, bottom: 620.2 },
    preparation: { top: 620.2, bottom: 508.6 },
    cooking: { top: 508.6, bottom: 415.8 },
    cooling: { top: 415.8, bottom: 302.9 },
    reheating: { top: 302.9, bottom: 149.4 },
    delivery: { top: 149.4, bottom: 73.1 },
  },
};
const WORKSHEET_4: { menuItemBaseline: number; steps: StepBoxes } = {
  menuItemBaseline: 754.3,
  steps: {
    storage: { top: 739.3, bottom: 664.2 },
    preparation: { top: 664.2, bottom: 577.3 },
    cooking: { top: 577.3, bottom: 450.4 },
    cooling: { top: 450.4, bottom: 355.4 },
    reheating: { top: 355.4, bottom: 231.8 },
    delivery: { top: 231.8, bottom: 155.3 },
  },
};

// ─── Main ────────────────────────────────────────────────────────────────────
export interface GeneratePermitPdfOptions {
  /** Called with field names whose text had characters the PDF font can't print. */
  onUnsupportedText?: (fields: string[]) => void;
}

export async function generatePermitPdf(
  data: CateringPermitData,
  options: GeneratePermitPdfOptions = {}
): Promise<Uint8Array> {
  const PDFLib = await loadPdfLib();
  const { PDFDocument, StandardFonts, rgb } = PDFLib;

  const res = await fetch(PACKET_URL);
  if (!res.ok) throw new Error("Could not load blank permit PDF");
  const pdfBytes = new Uint8Array(await res.arrayBuffer());

  const doc: PDFDocument = await PDFDocument.load(pdfBytes);
  const pages = doc.getPages(); // grab references before any pages are inserted
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const color = rgb(0.08, 0.12, 0.45); // dark blue "pen"

  const unsupported = new Set<string>();
  const field = { current: "" };
  const d = makeDrawer(font, color, unsupported, field);
  // Tag each draw call with a human-readable field name for warnings.
  const text = (name: string, ...args: Parameters<typeof d.text>) => {
    field.current = name;
    d.text(...args);
  };
  const paragraph = (name: string, ...args: Parameters<typeof d.paragraph>) => {
    field.current = name;
    return d.paragraph(...args);
  };
  const { check } = d;

  const ownerOrAgent = clean(data.signature_name) || clean(data.owner_name);
  const initials = getInitials(ownerOrAgent);
  const today = todayFormatted();
  const owner = splitUnit(data.owner_address);
  const ownerState = clean(data.owner_state) || (clean(data.owner_city) ? "CA" : "");
  const pff = splitAddress(data.pff_address);
  const pffName = clean(data.pff_name) || CB.name;
  const days = parseOperatingDays(data.operating_days);
  const times = clean(data.operating_times);
  const ownerPhone = splitUsPhone(data.owner_phone);

  // ══════════════════════════════════════════════════════════════════════════
  // Page 2 — Permit Application & Certification Statement
  // ══════════════════════════════════════════════════════════════════════════
  {
    const pg = pages[P.permitApp];
    // Owner Information (underlines at y=692.8 / 667.4 / 651.8 / 621.1)
    text("Owner name", pg, data.owner_name, 88, 695.6, { w: 498 });
    text("Owner address", pg, owner.street, 67, 670.2, { w: 169 });
    text("Owner address", pg, owner.unit, 274, 670.2, { w: 34 });
    text("Owner city", pg, data.owner_city, 339, 670.2, { w: 131 });
    text("Owner state", pg, ownerState, 495, 670.2, { w: 29 });
    text("Owner zip", pg, data.owner_zip, 551, 670.2, { w: 37 });
    text("Owner phone", pg, data.owner_phone, 58, 654.6, { w: 124 });
    text("Owner email", pg, data.owner_email, 273, 654.6, { w: 315 });

    // "Has/Does the owner had/have a permit…?"  No □ (367.5) / Yes □ (395.0)
    if (data.has_previous_permit) {
      check(pg, 395.0, 641.6, true);
      const fa = clean(data.previous_facility_id).replace(/^FA0*/i, "");
      text("Previous facility ID", pg, fa, 94, 623.9, { w: 97 });
      text("Previous facility name", pg, data.previous_facility_name, 262, 623.9, { w: 326 });
    } else {
      check(pg, 367.5, 641.6, true);
    }

    // Facility Information (the caterer's facility = the rental kitchen)
    text("Business name", pg, data.catering_dba, 113, 583.3, { w: 475 });
    text("Facility address", pg, pff.street, 67, 567.5, { w: 169 });
    text("Facility city", pg, pff.city, 339, 567.5, { w: 131 });
    // "ST: CA" is pre-printed on this line.
    text("Facility zip", pg, pff.zip, 551, 567.5, { w: 37 });
    text("Facility phone", pg, data.owner_phone, 58, 552, { w: 124 });
    text("Facility email", pg, data.owner_email, 273, 552, { w: 315 });

    // Billing correspondence → Owner
    check(pg, 27.9, 480.6, true);

    // Certification block. The signature line is left blank on purpose:
    // DEH needs the applicant's actual signature, not a typed name.
    text("Date", pg, today, 425, 319.1, { w: 162 });
    text("Print name", pg, ownerOrAgent, 71, 301.6, { w: 309 });
    text("Phone", pg, data.owner_phone, 432, 301.6, { w: 156 });
  }

  // ══════════════════════════════════════════════════════════════════════════
  // Page 5 — Rental Kitchen Agreement Form
  // ══════════════════════════════════════════════════════════════════════════
  {
    const pg = pages[P.rentalKitchen];
    // Applicant information (rule lines at 660.1 / 643.7 / 626.6)
    text("Owner name", pg, data.owner_name, 99, 664.4, { w: 169 });
    text("Business name", pg, data.catering_dba, 352, 664.4, { w: 240 });
    text("Owner address", pg, data.owner_address, 107, 647.8, { w: 161 });
    text("Owner city", pg, data.owner_city, 295, 647.8, { w: 139 });
    text("Owner state", pg, ownerState, 466, 647.8, { w: 28 });
    text("Owner zip", pg, data.owner_zip, 517, 647.8, { w: 75 });
    text("Owner email", pg, data.owner_email, 102, 631.1, { w: 166 });
    if (ownerPhone) {
      text("Owner phone", pg, ownerPhone.area, 323.5, 631.1, { w: 18.5, center: true, size: 9 });
      text("Owner phone", pg, ownerPhone.local, 350, 631.1, { w: 86 });
    } else {
      text("Owner phone", pg, data.owner_phone, 350, 631.1, { w: 86 });
    }

    // Rental kitchen
    text("Rental kitchen name", pg, pffName, 153, 599.9, { w: 166 });
    text("Rental kitchen address", pg, `${pff.street}, ${pff.city}, ${pff.state} ${pff.zip}`, 366, 599.9, { w: 225 });

    // Days of use: checkbox row (centres measured) + a time cell below each day.
    const dayCols: Record<DayKey, { box: number; cellX: number; cellW: number }> = {
      mon: { box: 72.8, cellX: 39, cellW: 80 },
      tue: { box: 158.2, cellX: 125, cellW: 80 },
      wed: { box: 244.0, cellX: 211, cellW: 75 },
      thu: { box: 324.2, cellX: 292, cellW: 75 },
      fri: { box: 406.5, cellX: 373, cellW: 66 },
      sat: { box: 478.8, cellX: 445, cellW: 66 },
      sun: { box: 551.0, cellX: 517, cellW: 75 },
    };
    for (const day of DAY_KEYS) {
      const c = dayCols[day];
      check(pg, c.box, 571.0, days.has(day));
      if (days.has(day)) text("Operating times", pg, times, c.cellX, 555.4, { w: c.cellW, size: 7.5, minSize: 5.5 });
    }

    // Six initials (lines x 37.4–67.2)
    if (data.agreement_initialed && initials) {
      for (const y of [531.7, 520.1, 507.8, 495.5, 483.4, 471.4]) {
        text("Initials", pg, initials, 37.4, y + 1.8, { w: 29.8, size: 9, center: true });
      }
    }

    // Print name / (signature left blank) / date — line at 388.4
    text("Print name", pg, ownerOrAgent, 40, 390.6, { w: 195 });
    text("Date", pg, today, 458, 390.6, { w: 134 });

    // Approved rental facility information (Culinary Block's section).
    check(pg, 127.1, 344.1, true); // Commercial Kitchen
    text("Facility name", pg, pffName, 100, 301.2, { w: 120 });
    text("Facility address", pg, pff.street, 108, 285, { w: 160 });
    text("Facility city", pg, pff.city, 294, 285, { w: 78 });
    text("Facility state", pg, pff.state, 404, 285, { w: 28 });
    text("Facility zip", pg, pff.zip, 455, 285, { w: 137 });
    text("Facility email", pg, CB.email, 102, 268.3, { w: 166 });
    const cbPhone = splitUsPhone(CB.phone);
    if (cbPhone) {
      text("Facility phone", pg, cbPhone.area, 324, 268.3, { w: 18.5, center: true, size: 9 });
      text("Facility phone", pg, cbPhone.local, 350.5, 268.3, { w: 86 });
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  // Page 6 — WOPS cover box + Section A: Catering Business Plan
  // ══════════════════════════════════════════════════════════════════════════
  {
    const pg = pages[P.wopsA];
    text("Business name", pg, data.catering_dba, 128, 560.1, { w: 447 });
    text("Owner name", pg, data.owner_name, 106, 542.7, { w: 316 });
    text("Owner phone", pg, data.owner_phone, 476, 542.7, { w: 100 });
    text("Owner email", pg, data.owner_email, 104, 525.2, { w: 471 });
    text("Rental kitchen name", pg, pffName, 141, 507.8, { w: 434 });
    text("Rental kitchen address", pg, pff.street, 151, 490.4, { w: 424 });
    text("Rental kitchen city", pg, pff.city, 64, 472.8, { w: 223 });
    text("Rental kitchen state", pg, pff.state, 336, 472.8, { w: 86 });
    text("Rental kitchen zip", pg, pff.zip, 461, 472.8, { w: 114 });

    // Q1 target customers
    const custOther: string[] = [];
    let corp = false, indiv = false, priv = false;
    for (const c of data.customer_types ?? []) {
      const s = c.toLowerCase();
      if (/corporat|business|office|compan/.test(s)) corp = true;
      else if (/individual|personal|family meal|meal prep/.test(s)) indiv = true;
      else if (/private|party|parties|wedding|birthday|event|gathering/.test(s)) priv = true;
      else custOther.push(c);
    }
    check(pg, 59.6, 387.9, corp);
    check(pg, 185.6, 387.9, indiv);
    check(pg, 293.6, 387.9, priv);
    check(pg, 59.6, 370.4, custOther.length > 0);
    text("Customer types", pg, custOther.join(", "), 103, 367.6, { w: 472 });

    // Q2 order methods
    const ordOther: string[] = [];
    let phone = false, internet = false, walkIn = false;
    for (const o of data.order_methods ?? []) {
      const s = o.toLowerCase();
      if (/phone|call|text|sms/.test(s)) phone = true;
      else if (/internet|web|online|email|e-mail|app|instagram|social/.test(s)) internet = true;
      else if (/walk/.test(s)) walkIn = true;
      else ordOther.push(o);
    }
    check(pg, 59.6, 335.6, phone);
    check(pg, 185.6, 335.6, internet);
    check(pg, 293.6, 335.6, walkIn);
    check(pg, 59.6, 318.0, ordOther.length > 0);
    text("Order methods", pg, ordOther.join(", "), 103, 315.2, { w: 472 });

    // Q3 days + times (each day has its own line for the times)
    const q3: Record<DayKey, { cx: number; cy: number; x: number; y: number; w: number }> = {
      mon: { cx: 59.8, cy: 282.8, x: 86, y: 280.2, w: 93 },
      tue: { cx: 235.5, cy: 282.8, x: 259, y: 280.2, w: 99 },
      wed: { cx: 397.5, cy: 282.8, x: 422, y: 280.2, w: 110 },
      thu: { cx: 59.8, cy: 257.2, x: 102, y: 255.6, w: 78 },
      fri: { cx: 235.5, cy: 257.2, x: 259, y: 255.6, w: 99 },
      sat: { cx: 397.5, cy: 257.2, x: 429, y: 255.6, w: 106 },
      sun: { cx: 59.8, cy: 231.8, x: 89, y: 230.2, w: 94 },
    };
    for (const day of DAY_KEYS) {
      const q = q3[day];
      check(pg, q.cx, q.cy, days.has(day));
      if (days.has(day)) text("Operating times", pg, times, q.x, q.y, { w: q.w, size: 9 });
    }

    // Q4 employees (blank rather than a made-up number when unknown)
    if (data.employee_count > 0) {
      text("Employee count", pg, String(data.employee_count), 261.7, 178.2, { w: 100, center: true });
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  // Page 7 — Section B.1 menu table + B.2–B.4 category grids
  // ══════════════════════════════════════════════════════════════════════════
  const menu: MenuItem[] = (data.menu_items ?? []).filter((i) => clean(i.food));
  {
    const pg = pages[P.wopsMenu];
    // B.1: 17 blank rows under the "i.e. Apple Chicken Salad" example row.
    const rowBottoms = [663.4, 651.4, 639.4, 627.4, 615.4, 603.4, 591.4, 579.4, 567.5, 555.5, 543.5, 531.5, 519.5, 507.5, 495.6, 483.6, 471.5];
    menu.slice(0, rowBottoms.length).forEach((item, i) => {
      const y = rowBottoms[i] + 3.4;
      text(`Menu item "${item.food}"`, pg, item.food, 40, y, { w: 119, size: 8.5, minSize: 6 });
      text(`Ingredients for "${item.food}"`, pg, item.ingredients, 166, y, { w: 407, size: 8, minSize: 5.5 });
    });

    // B.2–B.4: 4-column grids, filled left→right then top→bottom.
    const cols = [36.7, 171.1, 305.4, 440.0];
    const grids: Record<"no-cook" | "cook-to-serve" | "complex", number[]> = {
      "no-cook": [417.2, 404.3, 391.2, 378.4, 365.4, 352.3, 339.4],
      "cook-to-serve": [291.2, 278.3, 265.3, 252.4, 239.4, 226.3, 213.4, 200.3],
      complex: [152.3, 139.3, 126.4, 113.4, 100.3, 87.4, 74.4, 61.3],
    };
    for (const cat of Object.keys(grids) as (keyof typeof grids)[]) {
      const rows = grids[cat];
      menu
        .filter((i) => i.category === cat)
        .slice(0, rows.length * cols.length)
        .forEach((item, i) => {
          const row = Math.floor(i / cols.length);
          const col = i % cols.length;
          text(`Menu item "${item.food}"`, pg, item.food, cols[col] + 3, rows[row] + 3.6, { w: 128, size: 8.5, minSize: 6 });
        });
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  // Pages 8–12 — B.5 step worksheets, one per menu item (+ extra pages)
  // ══════════════════════════════════════════════════════════════════════════
  {
    const withProcedures = menu.filter((i) => clean(i.procedures).length > 0);
    const builtIn = P.worksheets.map((idx) => ({
      page: pages[idx],
      geo: idx === 11 ? WORKSHEET_4 : WORKSHEET_3x,
    }));

    // More items than worksheets: copy worksheet "3d" and insert the copies
    // right after the last worksheet (DEH: "attach pages as needed").
    const extraCount = Math.max(0, withProcedures.length - builtIn.length);
    const targets = [...builtIn];
    if (extraCount > 0) {
      const templateIdx = P.worksheets[3];
      const copies = await doc.copyPages(doc, Array(extraCount).fill(templateIdx));
      copies.forEach((copy, k) => {
        doc.insertPage(P.worksheets[4] + 1 + k, copy);
        targets.push({ page: copy, geo: WORKSHEET_3x });
      });
    }

    withProcedures.forEach((item, i) => {
      const { page, geo } = targets[i];
      text(`Menu item "${item.food}"`, page, item.food, 102, geo.menuItemBaseline, { w: 470, size: 11 });
      const steps = parseProcedureSteps(item.procedures);
      for (const key of STEP_ORDER) {
        const box = geo.steps[key];
        paragraph(`Procedures for "${item.food}"`, page, steps[key], {
          x: 226,
          top: box.top,
          bottom: box.bottom,
          w: 346,
          size: 9,
          minSize: 6.5,
        });
      }
    });
  }

  // ══════════════════════════════════════════════════════════════════════════
  // Page 12 (bottom) — Q6 ingredient sources
  // ══════════════════════════════════════════════════════════════════════════
  {
    const pg = pages[P.worksheets[4]];
    const flags = { depot: false, costco: false, cash: false, smart: false, local: false, online: false, farmers: false };
    const localNames: string[] = [];
    const other: string[] = [];
    for (const src of data.ingredient_sources ?? []) {
      const s = src.toLowerCase();
      if (/restaurant depot/.test(s)) flags.depot = true;
      else if (/costco/.test(s)) flags.costco = true;
      else if (/cash\s*(and|&|n)\s*carry/.test(s)) flags.cash = true;
      else if (/smart\s*(and|&)\s*final/.test(s)) flags.smart = true;
      else if (/farmer/.test(s)) flags.farmers = true;
      else if (/online|amazon|webstaurant|internet/.test(s)) flags.online = true;
      else if (/local|grocery|market|mart\b|supermarket|99 ranch|mitsuwa|safeway|lucky|nijiya|h mart|marukai/.test(s)) {
        flags.local = true;
        const name = clean(src.replace(/\(?\s*local( grocery( store)?)?\s*\)?/i, "").replace(/^(local )?grocery( store)?:?\s*/i, ""));
        if (name) localNames.push(name);
      } else other.push(src);
    }
    check(pg, 59.6, 113.6, flags.depot);
    check(pg, 257.6, 113.6, flags.costco);
    check(pg, 437.6, 113.6, flags.cash);
    check(pg, 59.6, 96.1, flags.smart);
    check(pg, 257.6, 96.1, flags.local);
    text("Ingredient sources", pg, localNames.join(", "), 399, 93.2, { w: 173, size: 9 });
    check(pg, 59.6, 78.6, flags.online);
    check(pg, 257.6, 78.6, flags.farmers);
    check(pg, 59.6, 61.1, other.length > 0);
    text("Ingredient sources", pg, other.join(", "), 135, 58.2, { w: 435, size: 9 });
  }

  // ══════════════════════════════════════════════════════════════════════════
  // Page 13 — Q10 storage locations, C (cleaning), D (delivery), 3 initials
  // ══════════════════════════════════════════════════════════════════════════
  {
    const pg = pages[P.wopsC];
    // Q10 table, "Location in the kitchen" column (x 240.4–563.9)
    text("Storage location", pg, data.storage_cooking_equipment, 245, 598.6, { w: 315, size: 9 });
    text("Storage location", pg, data.storage_dry_ingredients, 245, 580.6, { w: 315, size: 9 });
    text("Storage location", pg, data.storage_dairy_meat_veg, 245, 562.5, { w: 315, size: 9 });

    // C.1 cleaning method
    check(pg, 59.6, 498.5, data.sanitize_method === "manual");
    check(pg, 388.2, 498.5, data.sanitize_method === "chemical-dw");
    check(pg, 59.6, 481.1, data.sanitize_method === "high-temp-dw");

    // C.2 sanitizer
    check(pg, 59.6, 405.6, data.sanitizer_chlorine);
    check(pg, 59.6, 388.0, data.sanitizer_quat);
    check(pg, 59.6, 370.6, data.sanitizer_iodine);

    // D.1 — how PHF are delivered + equipment (box 300.0 → 233.5)
    const transport: string[] = [];
    if (data.transport_cambro) transport.push("Cambro insulated carriers");
    if (data.transport_refrigerated_truck) transport.push("refrigerated truck");
    if (data.transport_coolers) transport.push("coolers with ice packs");
    if (clean(data.transport_other)) transport.push(clean(data.transport_other));
    const d1: string[] = [];
    if (transport.length) d1.push(`Transport equipment: ${transport.join(", ")}.`);
    if (clean(data.temp_equipment)) d1.push(`Hot/cold holding equipment: ${clean(data.temp_equipment)}.`);
    if (data.tphc && clean(data.tphc_equipment)) d1.push(`Time as a public health control (TPHC): ${clean(data.tphc_equipment)}.`);
    paragraph("Delivery description", pg, d1.join("\n"), { x: 57, top: 300.0, bottom: 233.5, w: 506, size: 9.5, minSize: 7 });

    // D.2 delivery method
    check(pg, 234.1, 221.8, data.delivery_method === "pick-up");
    check(pg, 307.8, 221.8, data.delivery_method === "delivery");
    check(pg, 384.6, 221.8, data.delivery_method === "on-site");

    if (data.agreement_initialed && initials) {
      for (const y of [170.2, 141.2, 100.7]) {
        text("Initials", pg, initials, 40.6, y + 1.8, { w: 33.2, size: 9, center: true });
      }
    }
  }

  // ══════════════════════════════════════════════════════════════════════════
  // Page 14 — remaining 6 initials + signature block
  // ══════════════════════════════════════════════════════════════════════════
  {
    const pg = pages[P.wopsSign];
    if (data.agreement_initialed && initials) {
      for (const y of [752.9, 724.0, 694.9, 677.3, 648.2, 625.3]) {
        text("Initials", pg, initials, 40.6, y + 1.8, { w: 33.2, size: 9, center: true });
      }
    }
    // Signature line (x 36–216) left blank for the applicant's signature.
    text("Print name", pg, ownerOrAgent, 236, 490.8, { w: 177 });
    text("Date", pg, today, 434, 490.8, { w: 141 });
  }

  if (unsupported.size > 0) options.onUnsupportedText?.([...unsupported]);

  const saved = await doc.save();
  return new Uint8Array(saved);
}
