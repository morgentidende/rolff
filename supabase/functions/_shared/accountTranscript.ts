// Full transcript of every conversation the caller can see (same visibility as export-data /
// get_messages). Used before account deletion. The e-mail body never contains message content;
// the HTML attachment does. Dependencies are injected so tests never send real mail.
import { accountTranscriptMail, type MailAttachment, type MailLang, mailLang } from "./email.ts";

export type TranscriptMessage = { created_at?: string; mine?: boolean; sender_name?: string; body?: string; file_name?: string };
export type TranscriptParticipant = { email?: string; alias?: string };
export type TranscriptConv = { id: string; title: string; participants?: TranscriptParticipant[]; messages: TranscriptMessage[] };

const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));

const fmt = (d: string, lang: MailLang) => {
  const t = Date.parse(d);
  if (!Number.isFinite(t)) return d;
  return new Date(t).toLocaleString(lang === "en" ? "en-GB" : "da-DK", { timeZone: "Europe/Copenhagen", year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
};

const fmtDate = (d: number, lang: MailLang) =>
  new Date(d).toLocaleDateString(lang === "en" ? "en-GB" : "da-DK", { timeZone: "Europe/Copenhagen", year: "numeric", month: "short", day: "numeric" });

function dateRange(messages: TranscriptMessage[], lang: MailLang): string {
  const times = messages.map((m) => Date.parse(String(m.created_at ?? ""))).filter(Number.isFinite).sort((a, b) => a - b);
  if (!times.length) return "";
  const a = fmtDate(times[0], lang), b = fmtDate(times[times.length - 1], lang);
  return a === b ? a : `${a} – ${b}`;
}

function convTitle(c: { others?: TranscriptParticipant[] }, lang: MailLang): string {
  const names = (c.others ?? []).map((o) => (o.alias || o.email || "").trim()).filter(Boolean);
  if (names.length) return names.join(", ");
  return lang === "en" ? "Conversation" : "Samtale";
}

// Inlined from assets/logo/rolff-logo.svg so the attachment works offline and in mail.
const LOGO_SVG = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 640 640" role="img" aria-label="Rolff" width="48" height="48">
  <rect width="640" height="640" rx="142" fill="#00788A"/>
  <path fill="#fff" d="M289 140H350A155 155 0 0 1 350 450H278C262 450 250 456 236 463C206 479 180 493 158 498C146 501 136 494 141 484C153 462 165 440 165 412C165 400 160 390 154 380C142 356 134 328 134 295A155 155 0 0 1 289 140Z"/>
  <rect x="245" y="212" width="74" height="182" rx="34" fill="#00788A"/>
  <path fill="#00788A" d="M300 240C322 220 344 211 368 211H373C396 211 410 226 410 248C410 266 400 280 380 280H352C332 280 319 295 319 318V330H290V250Z"/>
</svg>`;

const css = (printFooter: string) => `<style>
:root{--teal:#00788A;--ink:#1d2a2a;--muted:#5b6b6a;--line:#e2e8e8;--paper:#fff;--wash:#f7f6f3}
*{box-sizing:border-box}
body{margin:0;background:var(--wash);color:var(--ink);font:16px/1.5 system-ui,-apple-system,Segoe UI,Roboto,sans-serif}
.doc{max-width:720px;margin:0 auto;padding:28px 20px 40px;background:var(--paper)}
.brand{display:flex;align-items:center;gap:12px;margin:0 0 20px}
.brand svg{display:block;width:48px;height:48px;flex:none;border-radius:11px}
.wordmark{font-size:22px;font-weight:700;letter-spacing:.3px;color:var(--teal)}
h1{font-size:22px;font-weight:700;line-height:1.3;margin:0 0 10px;color:var(--ink)}
.lead{color:var(--muted);font-size:14px;margin:0 0 4px;line-height:1.45}
.lead + .lead{margin-bottom:0}
.meta-block{margin:0 0 28px;padding-bottom:20px;border-bottom:2px solid var(--teal)}
h2{font-size:18px;font-weight:700;margin:0 0 4px;color:var(--ink)}
.conv{margin:0 0 32px}
.conv-head{break-inside:avoid;page-break-inside:avoid;break-after:avoid;page-break-after:avoid}
.conv-sub{color:var(--muted);font-size:13px;margin:0 0 14px}
.msg{margin:0;padding:10px 0;border-bottom:1px solid var(--line);break-inside:avoid;page-break-inside:avoid}
.msg:last-child{border-bottom:0}
.who{font-weight:650;color:var(--teal)}
.when{color:var(--muted);font-size:13px}
.body{overflow-wrap:anywhere;margin:4px 0 0}
.empty{color:var(--ink);margin:0 0 28px}
.doc-footer{margin:32px 0 0;padding-top:16px;border-top:1px solid var(--line);color:var(--muted);font-size:12px}
p,li{overflow-wrap:anywhere}
@page{size:A4;margin:16mm 14mm 20mm 14mm;@bottom-center{content:${printFooter};font-size:9pt;color:#5b6b6a}}
@media print{
  body{background:#fff}
  .doc{max-width:none;margin:0;padding:0}
  .brand,h1,.meta-block,.conv-head{break-after:avoid;page-break-after:avoid;break-inside:avoid;page-break-inside:avoid}
  .conv-head + .msg{break-before:avoid;page-break-before:avoid}
  .msg{break-inside:avoid;page-break-inside:avoid}
  .doc-footer{display:none}
}
</style>`;

/** Readable HTML file (attachment only). Every user-provided string is escaped. Empty conversations are omitted. */
export function buildTranscriptHtml(convs: TranscriptConv[], p: { generatedAt: string; lang?: MailLang; exportedFor?: string }): string {
  const lang = mailLang(p.lang);
  const da = lang === "da";
  const title = da ? "Udskrift af dine samtaler i Rolff" : "Transcript of your conversations in Rolff";
  const when = fmt(p.generatedAt, lang);
  const withMsgs = convs.filter((c) => c.messages.length);
  const n = withMsgs.length;
  const countLabel = da
    ? (n === 1 ? "1 samtale" : `${n} samtaler`)
    : (n === 1 ? "1 conversation" : `${n} conversations`);
  const printFooter = da
    ? `"Udskrevet fra Rolff · side " counter(page) " af " counter(pages)`
    : `"Printed from Rolff · page " counter(page) " of " counter(pages)`;
  const parts: string[] = [
    `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title>`,
    css(printFooter),
    `</head><body><div class="doc">`,
    `<header class="brand">${LOGO_SVG}<div class="wordmark">Rolff</div></header>`,
    `<h1>${esc(title)}</h1>`,
    `<div class="meta-block"><p class="lead">${esc(when)}</p>`,
  ];
  if (p.exportedFor) {
    parts.push(`<p class="lead">${esc(da ? "Udskrevet for: " : "Printed for: ")}${esc(p.exportedFor)}</p>`);
  }
  if (n > 0) parts.push(`<p class="lead">${esc(countLabel)}</p>`);
  parts.push("</div>");
  if (!n) {
    parts.push(`<p class="empty">${da ? "Du har ingen samtaler med beskeder." : "You have no conversations with messages."}</p>`);
  }
  for (const c of withMsgs) {
    const emails = (c.participants ?? []).map((o) => (o.email || "").trim()).filter(Boolean);
    const range = dateRange(c.messages, lang);
    const sub = [...emails, range].filter(Boolean).join(" · ");
    parts.push(`<section class="conv"><div class="conv-head"><h2>${esc(c.title)}</h2>`);
    if (sub) parts.push(`<p class="conv-sub">${esc(sub)}</p>`);
    parts.push("</div>");
    for (const m of c.messages) {
      const who = m.mine ? (da ? "Dig" : "You") : (m.sender_name || (da ? "Anden" : "Other"));
      const file = m.file_name ? ` [${da ? "Vedhæftet" : "Attachment"}: ${m.file_name}]` : "";
      const body = (m.body ?? "") + file;
      parts.push(`<div class="msg"><div><span class="who">${esc(who)}</span> <span class="when">· ${esc(fmt(String(m.created_at ?? ""), lang))}</span></div><div class="body">${esc(body)}</div></div>`);
    }
    parts.push("</section>");
  }
  parts.push(`<p class="doc-footer">${esc(da ? "Udskrevet fra Rolff" : "Printed from Rolff")}</p>`);
  parts.push("</div></body></html>");
  return parts.join("");
}

const b64 = (s: string) => {
  const u = new TextEncoder().encode(s);
  let out = "";
  for (let i = 0; i < u.length; i += 0x8000) out += String.fromCharCode(...u.subarray(i, i + 0x8000));
  return btoa(out);
};

export type TranscriptDeps = {
  listConversations: () => PromiseLike<{ data: unknown; error: { message: string } | null }>;
  getMessages: (conv: string) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
  mail: (to: string, m: { subject: string; html: string; text: string; attachments?: MailAttachment[] }) => Promise<boolean>;
};

/** Collects visible conversations, builds the attachment and queues the mail. Returns false if anything fails. */
export async function sendAccountTranscript(
  p: { email: string; lang?: MailLang },
  deps: TranscriptDeps,
): Promise<boolean> {
  const lang = mailLang(p.lang);
  const listed = await deps.listConversations();
  if (listed.error) return false;
  const rows = (listed.data ?? []) as { id: string; others?: TranscriptParticipant[] }[];
  const convs: TranscriptConv[] = [];
  let messages = 0;
  for (const c of rows) {
    if (!c?.id) continue;
    const m = await deps.getMessages(c.id);
    if (m.error) return false;
    const msgs = ((m.data ?? []) as TranscriptMessage[]).map((x) => ({
      created_at: x.created_at, mine: x.mine, sender_name: x.sender_name, body: x.body, file_name: x.file_name,
    }));
    messages += msgs.length;
    convs.push({ id: c.id, title: convTitle(c, lang), participants: c.others ?? [], messages: msgs });
  }
  const generatedAt = new Date().toISOString();
  const htmlFile = buildTranscriptHtml(convs, { generatedAt, lang, exportedFor: p.email });
  const withMsgs = convs.filter((c) => c.messages.length).length;
  const mail = accountTranscriptMail({ conversations: withMsgs, messages, lang });
  const day = generatedAt.slice(0, 10);
  const filename = `${lang === "en" ? "rolff-transcript" : "rolff-udskrift"}-${day}.html`;
  const attachment: MailAttachment = { filename, content_type: "text/html", content_b64: b64(htmlFile) };
  return await deps.mail(p.email, { ...mail, attachments: [attachment] });
}
