/** Temporary on-card diagnostic for the Android contact picker. Nothing is sent anywhere. Easy to remove. */

export type ContactPickEvent = { t: number; ev: string; detail?: string };

export type ContactPickReport = {
  startedAt: string;
  hasContacts: boolean;
  hasSelect: boolean;
  properties: string;
  raw: string;
  emails: string[];
  fieldValue: string;
  events: ContactPickEvent[];
  error: string;
};

const events: ContactPickEvent[] = [];
let started = 0;
let report: ContactPickReport | null = null;
const subs = new Set<() => void>();
let listening = false;
const off: Array<() => void> = [];


export function userActivationLabel(): string {
  try {
    const ua = (navigator as Navigator & { userActivation?: { isActive?: boolean; hasBeenActive?: boolean } }).userActivation;
    if (!ua) return "n/a";
    return `isActive=${!!ua.isActive} hasBeenActive=${!!ua.hasBeenActive}`;
  } catch { return "n/a"; }
}
export function maskEmail(value: string): string {
  const m = value.trim().match(/^(.{1,2})([^@]*)(@.+)$/);
  if (!m) return value;
  return `${m[1]}***${m[3]}`;
}

export function maskUnknown(raw: unknown): unknown {
  if (typeof raw === "string") {
    if (/[^\s@]+@[^\s@]+/.test(raw)) {
      return raw.replace(/[^\s@<>",;:]+@[^\s@<>",;:]+/g, maskEmail);
    }
    return raw;
  }
  if (Array.isArray(raw)) return raw.map(maskUnknown);
  if (raw && typeof raw === "object") {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(raw as Record<string, unknown>)) out[k] = maskUnknown(v);
    return out;
  }
  return raw;
}

function notify(): void {
  subs.forEach((fn) => fn());
}

export function recordPickEvent(ev: string, detail?: string): void {
  if (!started && ev !== "capabilities") return;
  events.push({ t: started ? Date.now() - started : 0, ev, detail });
  if (report) {
    report = { ...report, events: events.slice() };
    notify();
  }
}

export function getContactPickReport(): ContactPickReport | null {
  return report;
}

export function subscribeContactPickReport(fn: () => void): () => void {
  subs.add(fn);
  return () => { subs.delete(fn); };
}

export function showContactPickDebug(): boolean {
  try { return /(?:^|[?&])debug=contacts(?:&|$)/.test(location.search) || /(?:^#|&)debug=contacts(?:&|$)/.test(location.hash); }
  catch { return false; }
}

function snapshotCapabilities(): Pick<ContactPickReport, "hasContacts" | "hasSelect"> {
  const c = typeof navigator !== "undefined" ? (navigator as Navigator & { contacts?: { select?: Function } }).contacts : undefined;
  return { hasContacts: !!c, hasSelect: typeof c?.select === "function" };
}

export function seedContactPickCapabilities(): void {
  const cap = snapshotCapabilities();
  report = {
    startedAt: "",
    ...cap,
    properties: "",
    raw: "",
    emails: [],
    fieldValue: "",
    events: events.slice(),
    error: "",
  };
  notify();
}

function listen(target: Window | Document, ev: string, fn: () => void): void {
  target.addEventListener(ev, fn);
  off.push(() => target.removeEventListener(ev, fn));
}

export function startContactPickDiag(): void {
  started = Date.now();
  events.length = 0;
  const cap = snapshotCapabilities();
  report = {
    startedAt: new Date(started).toISOString(),
    ...cap,
    properties: "",
    raw: "",
    emails: [],
    fieldValue: "",
    events: [],
    error: "",
  };
  recordPickEvent("pick-start", `contacts=${cap.hasContacts} select=${cap.hasSelect} ${userActivationLabel()}`);
  if (!listening && typeof window !== "undefined") {
    listening = true;
    listen(document, "visibilitychange", () => recordPickEvent("visibilitychange", document.visibilityState));
    listen(window, "blur", () => recordPickEvent("blur"));
    listen(window, "focus", () => recordPickEvent("focus"));
    listen(window, "popstate", () => recordPickEvent("popstate"));
    listen(window, "resize", () => recordPickEvent("resize", `${window.innerWidth}x${window.innerHeight}`));
    const vv = window.visualViewport;
    if (vv) {
      const onVv = () => recordPickEvent("visualViewport", `${Math.round(vv.width)}x${Math.round(vv.height)}`);
      vv.addEventListener("resize", onVv);
      off.push(() => vv.removeEventListener("resize", onVv));
    }
  }
  notify();
}

export function noteContactPickProperties(value: unknown): void {
  if (!report) return;
  try { report = { ...report, properties: JSON.stringify(maskUnknown(value)) }; }
  catch { report = { ...report, properties: String(value) }; }
  recordPickEvent("getProperties", report.properties);
}

export function noteContactPickRaw(raw: unknown, emails: string[], error = ""): void {
  let rawText = "";
  try { rawText = JSON.stringify(maskUnknown(raw)); } catch { rawText = String(raw); }
  recordPickEvent("select-resolved", rawText);
  if (report) report = { ...report, raw: rawText, emails: emails.map(maskEmail), error, events: events.slice() };
  notify();
}

export function noteContactPickField(value: string): void {
  if (!report) return;
  report = { ...report, fieldValue: value, events: events.slice() };
  recordPickEvent("field-value", value ? maskEmail(value) : "(empty)");
}

export function noteContactPickUnmount(): void {
  recordPickEvent("unmount");
}

export function formatContactPickReport(r: ContactPickReport, lang: "da" | "en" = "da"): string {
  const lines = [
    lang === "da" ? "Fejlinfo (kun på denne enhed, sendes ikke)" : "Debug info (on this device only, not sent)",
    `navigator.contacts: ${r.hasContacts ? "yes" : "no"}`,
    `contacts.select: ${r.hasSelect ? "yes" : "no"}`,
    r.properties ? `getProperties(): ${r.properties}` : "",
    r.raw ? `select(): ${r.raw}` : "",
    r.emails.length ? `emails: ${r.emails.join(", ")}` : "",
    `field: ${r.fieldValue ? maskEmail(r.fieldValue) : "(empty)"}`,
    r.error ? `error: ${r.error}` : "",
    r.events.length ? "events:" : "",
    ...r.events.map((e) => `  +${e.t}ms ${e.ev}${e.detail ? ` ${e.detail}` : ""}`),
  ];
  return lines.filter((x, i) => x !== "" || i < 3).join("\n");
}

/** True when select() came back empty almost immediately after the page was hidden — the Chrome system-picker cancellation bug, not a normal user cancel. */
export function isImmediateEmptyPick(maxMs = 2000): boolean {
  const r = getContactPickReport();
  if (!r) return false;
  const resolved = [...r.events].reverse().find((e) => e.ev === "select-resolved");
  if (!resolved || resolved.t > maxMs) return false;
  if (r.emails.length > 0) return false;
  const empty = r.raw === "[]" || r.raw === "" || r.error === "cancelled" || r.error === "empty_or_non_array" || (r.raw.startsWith("[") && !r.raw.includes("@"));
  if (!empty) return false;
  return r.events.some((e) => e.ev === "visibilitychange" && e.detail === "hidden" && e.t <= resolved.t);
}
