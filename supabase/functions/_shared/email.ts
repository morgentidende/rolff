import { appUrl } from "./links.ts";
import { renderCopyMail, renderInviteMail } from "./inviteTemplate.ts";
import { buildMime, type Connect, type SmtpConfig, smtpSend } from "./smtp.ts";
// Invitation e-mail templates. Never include message content.
const esc = (s: string) => s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" }[c]!));
export type MailLang = "da" | "en";
/** Only "da" or "en" are accepted; anything else (missing, garbage) falls back to Danish. */
export const mailLang = (v: unknown): MailLang => v === "en" ? "en" : "da";
/** First explicit da/en wins; otherwise Danish. */
export const preferLang = (...cands: unknown[]): MailLang => {
  for (const c of cands) if (c === "en" || c === "da") return c;
  return "da";
};
/** Look up a stored profile language (locale_of / locale_for_email). Errors and missing rows -> da. */
export async function storedLang(
  rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown }>,
  args: { uid?: string; email?: string },
): Promise<MailLang> {
  return (await storedLangIfSet(rpc, args)) ?? "da";
}
/** Stored da/en if one is recorded; null when there is no account or the lookup fails. */
export async function storedLangIfSet(
  rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown }>,
  args: { uid?: string; email?: string },
): Promise<MailLang | null> {
  try {
    const data = args.uid ? (await rpc("locale_of", { p_uid: args.uid })).data
      : args.email ? (await rpc("locale_for_email", { p_email: args.email })).data
      : null;
    return data === "en" || data === "da" ? data : null;
  } catch { return null; }
}
const fmt = (d: string, lang: MailLang = "da") => new Date(d).toLocaleString(lang === "en" ? "en-GB" : "da-DK", { timeZone: "Europe/Copenhagen", day: "numeric", month: "long", hour: "2-digit", minute: "2-digit" });

const logoUrl = () => `${appUrl()}icons/rolff-128.png`;
const SHELL_TXT = {
  da: { tagline: "Rolig, saglig kommunikation i konflikter", banner: "<strong>⚠ Dette er en testversion af Rolff</strong> – brug den ikke til rigtige sager eller følsomme oplysninger." },
  en: { tagline: "Calm, factual communication in conflicts", banner: "<strong>⚠ This is a test version of Rolff</strong> – do not use it for real cases or sensitive information." },
};
function shell(title: string, inner: string, lang: MailLang = "da") {
  const L = SHELL_TXT[lang];
  return `<!doctype html><html lang="${lang}"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><meta name="color-scheme" content="light"><title>${esc(title)}</title></head>
<body style="margin:0;padding:0;background:#f3f1ec;font-family:-apple-system,Segoe UI,Roboto,Helvetica,Arial,sans-serif;color:#2b2f2e">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="background:#f3f1ec;padding:32px 12px"><tr><td align="center">
<table role="presentation" width="100%" cellpadding="0" cellspacing="0" style="max-width:520px;background:#ffffff;border-radius:16px;overflow:hidden;box-shadow:0 1px 3px rgba(0,0,0,.06)">
<tr><td bgcolor="#00788A" style="background:#00788A;padding:20px 28px;color:#ffffff">
<table role="presentation" cellpadding="0" cellspacing="0"><tr>
<td width="48" style="width:48px;padding-right:14px;vertical-align:middle"><img src="${logoUrl()}" width="48" height="48" alt="Rolff logo" style="display:block;width:48px;height:48px;border:0;border-radius:11px;background:#00788A;color:#ffffff;font-size:12px"></td>
<td style="vertical-align:middle;color:#ffffff;font-size:22px;font-weight:700;letter-spacing:.3px">Rolff<div style="font-size:13px;font-weight:400;opacity:.85;margin-top:2px">${L.tagline}</div></td>
</tr></table></td></tr>
<tr><td style="padding:14px 28px;background:#fff4d6;border-bottom:1px solid #f0dfa8;font-size:14px;line-height:1.45;color:#5a4300" role="note">${L.banner}</td></tr>
<tr><td style="padding:28px;font-size:16px;line-height:1.55">${inner}</td></tr>
<tr><td style="padding:16px 28px 24px;font-size:12px;color:#7a807e;border-top:1px solid #eeeae3"><strong>Testversion.</strong> Skriv ikke rigtige eller følsomme oplysninger. Beskeder tjekkes automatisk, før de leveres. Ingen garanti for drift, og data kan blive slettet.<br><em>Test version. Do not enter real or sensitive information. Messages are checked automatically before delivery. No uptime guarantee; data may be deleted.</em></td></tr>
</table></td></tr></table></body></html>`;
}

/** Bilingual test-version footer of the plain-text part (Danish first, then English). */
const TEXT_FOOT = "Rolff (testversion): Skriv ikke rigtige eller følsomme oplysninger. Beskeder tjekkes automatisk, før de leveres. Ingen garanti for drift; data kan blive slettet. / Test version: do not enter real or sensitive information; messages are checked automatically before delivery; no uptime guarantee; data may be deleted.";
const TESTWARN = "!! Dette er en testversion af Rolff – brug den ikke til rigtige sager eller følsomme oplysninger. !!\n\n";
const TESTWARN_EN = "!! This is a test version of Rolff – do not use it for real cases or sensitive information. !!\n\n";

/** Legal/test-version footer: Danish first, then English. No provider or model name. */
const FOOT_HTML = "<strong>Testversion.</strong> Skriv ikke rigtige eller følsomme oplysninger. Beskeder tjekkes automatisk, før de leveres. Ingen garanti for drift, og data kan blive slettet.<br><br><em>Test version. Do not enter real or sensitive information. Messages are checked automatically before delivery. No uptime guarantee; data may be deleted.</em>";
const logo192 = () => `${appUrl()}icons/rolff-192.png`;

/** The real invitation. `inviterEmail` is the inviter's label as shown to others (their e-mail). */
export function inviteMail(p: { inviterEmail: string; link: string; expires: string; inviteeEmail?: string; lang?: MailLang }) {
  const lang = mailLang(p.lang);
  const subject = lang === "en" ? `${p.inviterEmail} has invited you to Rolff` : `${p.inviterEmail} har inviteret dig til Rolff`;
  const { html, text } = renderInviteMail({ lang, inviter: p.inviterEmail, invitee: p.inviteeEmail ?? "", link: p.link, expires: fmt(p.expires, lang), logo: logo192(), subject, footerHtml: FOOT_HTML, footerText: TEXT_FOOT, policyUrl: `${appUrl()}privatliv.html` });
  return { subject, html, text };
}

/** Confirmation copy to the inviter. Never contains the invitation link. */
export function copyMail(p: { inviteeEmail: string; expires: string; lang?: MailLang }) {
  const lang = mailLang(p.lang);
  const subject = lang === "en" ? `Copy: Your invitation to ${p.inviteeEmail} has been sent` : `Kopi: Din invitation til ${p.inviteeEmail} er sendt`;
  const { html, text } = renderCopyMail({ lang, invitee: p.inviteeEmail, expires: fmt(p.expires, lang), appUrl: appUrl(), logo: logo192(), subject, footerHtml: FOOT_HTML, footerText: TEXT_FOOT });
  return { subject, html, text };
}

/** Button + plain text link + who it is for. Used by every invitation mail. */
const inviteBlock = (link: string, invitee: string | undefined, expires: string, lang: MailLang = "da") => lang === "en"
  ? `${button(link, "Open the invitation")}
<p style="margin:18px 0 0;font-size:13px;color:#4d5351">Button not working? Copy this link into your browser:<br><a href="${esc(link)}" style="color:#00788A;word-break:break-all">${esc(link)}</a></p>
<p style="margin:14px 0 0;font-size:13px;color:#4d5351">The invitation was sent to <strong>${esc(invitee ?? "")}</strong>. The link works <strong>once</strong> and expires <strong>${esc(fmt(expires, lang))}</strong> (3 days). If you do not know the sender, you can simply delete this e-mail.</p>`
  : `${button(link, "Åbn invitationen")}
<p style="margin:18px 0 0;font-size:13px;color:#4d5351">Virker knappen ikke? Kopiér dette link ind i din browser:<br><a href="${esc(link)}" style="color:#00788A;word-break:break-all">${esc(link)}</a></p>
<p style="margin:14px 0 0;font-size:13px;color:#4d5351">Invitationen er sendt til <strong>${esc(invitee ?? "")}</strong>. Linket virker <strong>én gang</strong> og udløber <strong>${esc(fmt(expires))}</strong> (3 dage). Kender du ikke afsenderen, kan du bare slette mailen.</p>`;
const roleDa = (r: string) => r === "reader" ? "kun læse" : "læse og skrive";
const roleEn = (r: string) => r === "reader" ? "read only" : "read and write";
const button = (link: string, label: string) => `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td bgcolor="#00788A" style="border-radius:10px;background:#00788A"><a href="${esc(link)}" style="display:inline-block;padding:14px 26px;color:#ffffff;text-decoration:none;font-weight:600;font-size:16px">${esc(label)}</a></td></tr></table>`;

/** To existing members: someone asks to add a participant. No names, no message content. */
export function approvalMail(p: { role: string; appUrl: string; lang?: MailLang }) {
  const lang = mailLang(p.lang);
  if (lang === "en") {
    const subject = "Rolff: Approve or decline a new participant";
    const html = shell(subject, `<p style="margin:0 0 14px">Hi,</p>
<p style="margin:0 0 14px">A member of one of your conversations in Rolff would like to add a new participant who will be able to <strong>${roleEn(p.role)}</strong>.</p>
<p style="margin:0 0 22px">The new participant only gets access once everyone in the conversation has approved. One refusal stops the invitation. The participant sees no messages from before they joined.</p>
${button(p.appUrl, "Open Rolff to respond")}
<p style="margin:22px 0 0;font-size:13px;color:#7a807e">Log in and open the conversation to see who it is about and to approve or decline.</p>`, lang);
    const text = `${TESTWARN_EN}Hi,\n\nA member of one of your conversations in Rolff would like to add a new participant (${roleEn(p.role)}). The participant only gets access once everyone has approved. One refusal stops the invitation.\n\nOpen Rolff to respond: ${p.appUrl}\n\n${TEXT_FOOT}`;
    return { subject, html, text };
  }
  const subject = "Rolff: Godkend eller afvis en ny deltager";
  const html = shell(subject, `<p style="margin:0 0 14px">Hej,</p>
<p style="margin:0 0 14px">Et medlem af en af dine samtaler i Rolff vil gerne tilføje en ny deltager, som skal kunne <strong>${roleDa(p.role)}</strong>.</p>
<p style="margin:0 0 22px">Den nye deltager får først adgang, når alle i samtalen har godkendt. Ét afslag stopper invitationen. Deltageren ser ingen beskeder fra før, hun eller han kom med.</p>
${button(p.appUrl, "Åbn Rolff for at svare")}
<p style="margin:22px 0 0;font-size:13px;color:#7a807e">Log ind og åbn samtalen for at se, hvem det drejer sig om, og for at godkende eller afvise.</p>`, lang);
  const text = `${TESTWARN}Hej,\n\nEt medlem af en af dine samtaler i Rolff vil gerne tilføje en ny deltager (${roleDa(p.role)}). Deltageren får først adgang, når alle har godkendt. Ét afslag stopper invitationen.\n\nÅbn Rolff for at svare: ${p.appUrl}\n\n${TEXT_FOOT}`;
  return { subject, html, text };
}

/** To the extra participant after unanimous approval. */
export function memberInviteMail(p: { inviterEmail: string; link: string; expires: string; role: string; inviteeEmail?: string; lang?: MailLang }) {
  const lang = mailLang(p.lang);
  if (lang === "en") {
    const verb = p.role === "reader" ? "follow" : "take part in";
    const subject = `${p.inviterEmail} has invited you to ${verb} a conversation in Rolff`;
    const html = shell(subject, `<p style="margin:0 0 14px">Hi,</p>
<p style="margin:0 0 14px"><strong>${esc(p.inviterEmail)}</strong> has invited you to <strong>${verb}</strong> a conversation in Rolff (access: ${roleEn(p.role)}). Everyone in the conversation has approved the invitation.</p>
<p style="margin:0 0 22px">You only see messages from after you joined.</p>
${inviteBlock(p.link, p.inviteeEmail, p.expires, lang)}`, lang);
    const text = `${TESTWARN_EN}Hi,\n\n${p.inviterEmail} has invited you to ${verb} a conversation in Rolff (access: ${roleEn(p.role)}).\n\nOpen the invitation: ${p.link}\n\nThe invitation was sent to ${p.inviteeEmail ?? ""}. The link works once and expires ${fmt(p.expires, lang)} (3 days). Only this e-mail address can use it.\n\n${TEXT_FOOT}`;
    return { subject, html, text };
  }
  const verb = p.role === "reader" ? "læse med" : "deltage";
  const subject = `${p.inviterEmail} har inviteret dig til at ${verb} i en samtale i Rolff`;
  const html = shell(subject, `<p style="margin:0 0 14px">Hej,</p>
<p style="margin:0 0 14px"><strong>${esc(p.inviterEmail)}</strong> har inviteret dig til at <strong>${verb}</strong> i en samtale i Rolff (adgang: ${roleDa(p.role)}). Alle i samtalen har godkendt invitationen.</p>
<p style="margin:0 0 22px">Du ser kun beskeder fra efter, du er kommet med.</p>
${inviteBlock(p.link, p.inviteeEmail, p.expires, lang)}`, lang);
  const text = `${TESTWARN}Hej,\n\n${p.inviterEmail} har inviteret dig til at ${verb} i en samtale i Rolff (adgang: ${roleDa(p.role)}).\n\nÅbn invitationen: ${p.link}\n\nInvitationen er sendt til ${p.inviteeEmail ?? ""}. Linket virker én gang og udløber ${fmt(p.expires)} (3 dage). Kun denne e-mailadresse kan bruge det.\n\n${TEXT_FOOT}`;
  return { subject, html, text };
}

/** Feedback/report senders are identified by user id; a name is only shown if one is passed. */
const senderPrefix = (n: string) => n && n !== "–" ? `${esc(n)} · ` : "";
const CATS: Record<string, string> = { feedback: "Feedback", app_problem: "Problemer med Rolff-appen", suggestion: "Feedback", complaint: "Problemer med Rolff-appen", filter: "Filter-feedback", idea: "Forslag", problem: "Klage", other: "Andet" };
/** Feedback to the team. Category is whitelisted; text and sender are escaped. Never conversation content. */
export function feedbackMail(p: { category: string; body: string; senderName: string; senderId: string }) {
  const cat = CATS[p.category] ?? "Andet";
  const subject = `Rolff feedback: ${cat}`;
  const html = shell(subject, `<p style="margin:0 0 6px;font-size:13px;color:#7a807e">Kategori</p><p style="margin:0 0 16px"><strong>${esc(cat)}</strong></p>
<p style="margin:0 0 6px;font-size:13px;color:#7a807e">Fra (bruger-id)</p><p style="margin:0 0 16px">${senderPrefix(p.senderName)}<code>${esc(p.senderId)}</code></p>
<p style="margin:0 0 6px;font-size:13px;color:#7a807e">Feedback</p><div style="margin:0;padding:14px 16px;background:#f6f4ef;border-radius:10px;white-space:pre-wrap;word-break:break-word">${esc(p.body)}</div>`);
  const text = `Rolff feedback\n\nKategori: ${cat}\nFra: ${p.senderName} (${p.senderId})\n\n${p.body}\n`;
  return { subject, html, text };
}

export type MailAttachment = { filename: string; content_type: "application/pdf" | "text/html"; content_b64: string };
export type MailKind = "invite" | "invite_copy" | "member_invite" | "approval" | "resend" | "account" | "export" | "report" | "feedback" | "inactivity" | "retention" | "test" | "other";
export type MailResult = { ok: boolean; provider: "smtp" | "relay" | "none"; code: number | null; reason: string };
export type MailMsg = { subject: string; html: string; text: string; reply_to?: string; attachments?: MailAttachment[] };
/** Env lookup that never throws (tests run with a narrow --allow-env). */
const env = (k: string): string | undefined => { try { return Deno.env.get(k) || undefined; } catch { return undefined; } };
let smtpConnect: Connect | undefined;
/** Tests only: replace the TLS socket with a fake SMTP server. */
export const _setSmtpConnect = (c: Connect | undefined) => { smtpConnect = c; };
/** SMTP settings when configured (SMTP_USER + SMTP_PASS); otherwise the PHP relay is used.
 *  Production: SMTP_USER=rolff-no-reply@nicolaipetersen.dk, so mail goes out as "Rolff" <rolff-no-reply@nicolaipetersen.dk>. */
export function smtpConfig(): SmtpConfig | null {
  const user = env("SMTP_USER"), pass = env("SMTP_PASS");
  if (!user || !pass) return null;
  return { host: env("SMTP_HOST") ?? "smtp.hostinger.com", port: Number(env("SMTP_PORT") ?? 465), user, pass, from: env("MAIL_FROM") ?? user, heloName: (env("MAIL_FROM") ?? user).split("@")[1] };
}
/** Keyed hash of the recipient for mail_log; the address itself is never stored. */
export async function recipientHash(to: string): Promise<string> {
  const key = env("MAIL_LOG_PEPPER") ?? env("MAILER_SECRET") ?? "rolff-mail-log";
  const k = await crypto.subtle.importKey("raw", new TextEncoder().encode(key), { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  const sig = new Uint8Array(await crypto.subtle.sign("HMAC", k, new TextEncoder().encode(to.trim().toLowerCase())));
  return Array.from(sig.subarray(0, 16), (b) => b.toString(16).padStart(2, "0")).join("");
}
/** Best effort: write one row to mail_log (server-only table). Never throws. */
async function logMail(kind: MailKind, to: string, r: MailResult) {
  console.log(`mail kind=${kind} status=${r.ok ? "sent" : "failed"} provider=${r.provider} code=${r.code ?? "-"} reason=${r.reason}`);
  const url = env("SUPABASE_URL"), key = env("SUPABASE_SERVICE_ROLE_KEY") ?? firstSecretKey();
  if (!url || !key) return;
  try {
    const res = await fetch(`${url}/rest/v1/mail_log`, { method: "POST", headers: { apikey: key, authorization: `Bearer ${key}`, "content-type": "application/json", prefer: "return=minimal" },
      body: JSON.stringify({ kind, status: r.ok ? "sent" : "failed", provider: r.provider, response_code: r.code, reason: r.reason.slice(0, 80), recipient_hash: await recipientHash(to) }), signal: AbortSignal.timeout(5000) });
    await res.body?.cancel();
  } catch { /* logging must never break sending */ }
}
const firstSecretKey = () => { try { const o = JSON.parse(env("SUPABASE_SECRET_KEYS") ?? ""); return (o?.default ?? Object.values(o ?? {})[0]) as string | undefined; } catch { return undefined; } };

/** Send one mail and report why it failed. Authenticated SMTP when configured, else the PHP relay. */
export async function sendMailResult(to: string, m: MailMsg, kind: MailKind = "other"): Promise<MailResult> {
  let r: MailResult;
  const smtp = smtpConfig();
  if (smtp) {
    let raw: string | null = null;
    try { raw = buildMime({ from: smtp.from, fromName: "Rolff", to, subject: m.subject, html: m.html, text: m.text, replyTo: m.reply_to, attachments: m.attachments }); } catch { r = { ok: false, provider: "smtp", code: null, reason: "bad_request" }; }
    if (raw !== null) { const x = await smtpSend(smtp, to, raw, smtpConnect, m.attachments?.length ? 45000 : 20000); r = { ok: x.ok, provider: "smtp", code: x.code, reason: x.reason }; }
  } else {
    const url = env("MAILER_URL"), secret = env("MAILER_SECRET");
    if (!url || !secret) r = { ok: false, provider: "none", code: null, reason: "not_configured" };
    else {
      try {
        const res = await fetch(url, { method: "POST", headers: { "content-type": "application/json", "x-rolff-secret": secret }, body: JSON.stringify({ to, ...m }), signal: AbortSignal.timeout(m.attachments?.length ? 30000 : 10000) });
        await res.body?.cancel();
        r = { ok: res.ok, provider: "relay", code: res.status, reason: res.ok ? "ok" : `relay:${res.status}` };
      } catch (e) { r = { ok: false, provider: "relay", code: null, reason: e instanceof DOMException && e.name === "TimeoutError" ? "timeout" : "connect" }; }
    }
  }
  await logMail(kind, to, r!);
  return r!;
}
/** Boolean wrapper kept for existing callers. */
export async function sendMail(to: string, m: MailMsg, kind: MailKind = "other"): Promise<boolean> {
  return (await sendMailResult(to, m, kind)).ok;
}
const EMAIL_RE = /^[^\s@<>",;]+@[^\s@<>",;]+\.[^\s@<>",;]+$/;
/** Inbox for in-app "Rapportér" mails. REPORT_EMAIL_TO wins; FEEDBACK_TO is the fallback. Change the secret to move the inbox (e.g. later info@rolffapp.com). */
export function reportRecipient(): string | null {
  for (const k of ["REPORT_EMAIL_TO", "FEEDBACK_TO"] as const) {
    const to = (env(k) ?? "").trim();
    if (EMAIL_RE.test(to)) return to;
  }
  return null;
}

const btn = (link: string, label: string) => `<table role="presentation" cellpadding="0" cellspacing="0"><tr><td bgcolor="#00788A" style="border-radius:10px;background:#00788A"><a href="${esc(link)}" style="display:inline-block;padding:14px 26px;color:#ffffff;text-decoration:none;font-weight:600;font-size:16px">${esc(label)}</a></td></tr></table>`;
export function inactivityMail(p: { link: string; lang?: MailLang }) {
  const lang = mailLang(p.lang);
  if (lang === "en") {
    const subject = "Your Rolff account will be deleted soon due to inactivity";
    const html = shell(subject, `<p style="margin:0 0 14px">Hi,</p>
<p style="margin:0 0 14px">You have not logged in to Rolff for a while. In 14 days we will automatically delete your account and your own data.</p>
<p style="margin:0 0 22px">If you want to keep the account, just log in. You can also turn off automatic deletion under ⋮ → Privacy.</p>
${btn(p.link, "Log in")}
<p style="margin:22px 0 0;font-size:13px;color:#7a807e">What you have written to others stays with them – even after deletion.</p>`, lang);
    const text = `${TESTWARN_EN}Hi,\n\nYou have not logged in to Rolff for a while. In 14 days we will automatically delete your account and your own data. Log in to keep it: ${p.link}\nYou can turn off automatic deletion under ⋮ → Privacy.\n\nWhat you have written to others stays with them – even after deletion.\n\n${TEXT_FOOT}`;
    return { subject, html, text };
  }
  const subject = "Din Rolff-konto slettes snart på grund af inaktivitet";
  const html = shell(subject, `<p style="margin:0 0 14px">Hej,</p>
<p style="margin:0 0 14px">Du har ikke logget ind i Rolff i et stykke tid. Om 14 dage sletter vi din konto og dine egne data automatisk.</p>
<p style="margin:0 0 22px">Vil du beholde kontoen, skal du bare logge ind. Du kan også slå automatisk sletning fra under ⋮ → Privatliv.</p>
${btn(p.link, "Log ind")}
<p style="margin:22px 0 0;font-size:13px;color:#7a807e">Det, du har skrevet til andre, bliver hos dem – også efter sletning.</p>`, lang);
  const text = `${TESTWARN}Hej,\n\nDu har ikke logget ind i Rolff i et stykke tid. Om 14 dage sletter vi din konto og dine egne data automatisk. Log ind for at beholde den: ${p.link}\nDu kan slå automatisk sletning fra under ⋮ → Privatliv.\n\nDet, du har skrevet til andre, bliver hos dem – også efter sletning.`;
  return { subject, html, text };
}

/** Retention label as the user knows it from the dropdown. */
const retentionLabel = (r: string, lang: MailLang) => r === "5y" ? (lang === "en" ? "5 years" : "5 år") : (lang === "en" ? "1 year" : "1 år");
/**
 * One warning, 3 days before the first of the user's old messages passes the shorter limit they chose.
 * Neutral: no message text, no names, no counts. `link` opens the app at "Privatliv og sletning".
 */
export function retentionWarningMail(p: { link: string; retention: string; lang?: MailLang }) {
  const lang = mailLang(p.lang);
  const label = retentionLabel(p.retention, lang);
  if (lang === "en") {
    const subject = "Rolff: Some of your old messages will be deleted in 3 days";
    const html = shell(subject, `<p style="margin:0 0 14px">Hi,</p>
<p style="margin:0 0 14px">You chose to keep your messages for <strong>${esc(label)}</strong>. In 3 days the first of your oldest messages will disappear for you, and they are deleted from the server once everyone in the conversation has reached their own limit.</p>
<p style="margin:0 0 8px"><strong>What you can do:</strong></p>
<ul style="margin:0 0 20px;padding-left:20px">
<li style="margin:0 0 8px"><strong>Save them:</strong> open the conversation, tap ⋮ → Export conversation and save it as a PDF.</li>
<li><strong>Keep them:</strong> choose a longer time, or “Until I delete them”, under ⋮ → Privacy and deletion → Keep my messages for.</li>
</ul>
${btn(p.link, "Open Privacy and deletion")}
<p style="margin:22px 0 0;font-size:13px;color:#7a807e">This is the only warning for this round. As long as you keep the shorter time, older messages are then deleted continuously. This e-mail contains no messages. What you have sent to others stays with them.</p>`, lang);
    const text = `${TESTWARN_EN}Hi,\n\nYou chose to keep your messages for ${label}. In 3 days the first of your oldest messages will disappear for you, and they are deleted from the server once everyone in the conversation has reached their own limit.\n\nWhat you can do:\n- Save them: open the conversation, tap ⋮ → Export conversation and save it as a PDF.\n- Keep them: choose a longer time, or "Until I delete them", under ⋮ → Privacy and deletion → Keep my messages for.\n\nOpen Privacy and deletion: ${p.link}\n\nThis is the only warning for this round. As long as you keep the shorter time, older messages are then deleted continuously. This e-mail contains no messages. What you have sent to others stays with them.\n\n${TEXT_FOOT}`;
    return { subject, html, text };
  }
  const subject = "Rolff: Nogle af dine gamle beskeder slettes om 3 dage";
  const html = shell(subject, `<p style="margin:0 0 14px">Hej,</p>
<p style="margin:0 0 14px">Du har valgt at beholde dine beskeder i <strong>${esc(label)}</strong>. Om 3 dage forsvinder de første af dine ældste beskeder for dig, og de slettes fra serveren, når alle i samtalen har nået deres egen grænse.</p>
<p style="margin:0 0 8px"><strong>Det kan du gøre:</strong></p>
<ul style="margin:0 0 20px;padding-left:20px">
<li style="margin:0 0 8px"><strong>Gem dem:</strong> åbn samtalen, tryk ⋮ → Eksportér samtale og gem den som PDF.</li>
<li><strong>Behold dem:</strong> vælg en længere tid – eller “Indtil jeg sletter dem” – under ⋮ → Privatliv og sletning → Behold mine beskeder i.</li>
</ul>
${btn(p.link, "Åbn Privatliv og sletning")}
<p style="margin:22px 0 0;font-size:13px;color:#7a807e">Det er den eneste advarsel for denne omgang. Så længe du beholder den korte tid, slettes ældre beskeder derefter løbende. Mailen indeholder ingen beskeder. Det, du har sendt til andre, bliver hos dem.</p>`, lang);
  const text = `${TESTWARN}Hej,\n\nDu har valgt at beholde dine beskeder i ${label}. Om 3 dage forsvinder de første af dine ældste beskeder for dig, og de slettes fra serveren, når alle i samtalen har nået deres egen grænse.\n\nDet kan du gøre:\n- Gem dem: åbn samtalen, tryk ⋮ → Eksportér samtale og gem den som PDF.\n- Behold dem: vælg en længere tid – eller "Indtil jeg sletter dem" – under ⋮ → Privatliv og sletning → Behold mine beskeder i.\n\nÅbn Privatliv og sletning: ${p.link}\n\nDet er den eneste advarsel for denne omgang. Så længe du beholder den korte tid, slettes ældre beskeder derefter løbende. Mailen indeholder ingen beskeder. Det, du har sendt til andre, bliver hos dem.\n\n${TEXT_FOOT}`;
  return { subject, html, text };
}

export const REPORT_LABELS: Record<string, string> = { harassment: "Chikane/trusler", inappropriate: "Upassende indhold", child_safety: "Børns sikkerhed", other: "Andet" };
export type ReportMailMessage = { sender_id?: string; sender_email?: string; body: string; created_at: string };
const reportWhen = (s: string) => { const t = Date.parse(s); return Number.isFinite(t) ? fmt(s) : s; };
const whoLine = (id?: string, email?: string) => [email, id].filter(Boolean).map((x) => String(x)) as string[];
/** Report to the developer inbox. All user-supplied and looked-up fields are escaped. */
export function reportMail(p: { category: string; body: string; reportId: string; reporterId: string; reporterEmail?: string; conversationId: string; messages: ReportMailMessage[] }) {
  const cat = REPORT_LABELS[p.category] ?? "Andet";
  const subject = `Rolff rapport: ${cat}`;
  const reporterPlain = [p.reporterEmail, p.reporterId].filter(Boolean).join(" · ") || "–";
  const seen = new Set<string>();
  const reportedPlain: string[] = [];
  for (const m of p.messages) {
    const key = `${m.sender_id ?? ""}|${m.sender_email ?? ""}`;
    if ((!m.sender_id && !m.sender_email) || seen.has(key)) continue;
    seen.add(key);
    reportedPlain.push(whoLine(m.sender_id, m.sender_email).join(" · "));
  }
  const msgs = p.messages.map((m) => {
    const who = whoLine(m.sender_id, m.sender_email).map(esc).join(" · ") || "–";
    const when = esc(reportWhen(String(m.created_at ?? "")));
    return `<div style="margin:0 0 10px;padding:10px 14px;background:#f6f4ef;border-radius:10px"><div style="font-size:12px;color:#7a807e">${who} · ${when}</div><div style="white-space:pre-wrap;word-break:break-word">${esc(m.body)}</div></div>`;
  }).join("");
  const html = shell(subject, `<p style="margin:0 0 6px;font-size:13px;color:#7a807e">Rapport-id</p><p style="margin:0 0 16px"><code>${esc(p.reportId || "–")}</code></p>
<p style="margin:0 0 6px;font-size:13px;color:#7a807e">Kategori</p><p style="margin:0 0 16px"><strong>${esc(cat)}</strong></p>
<p style="margin:0 0 6px;font-size:13px;color:#7a807e">Rapportør (e-mail · bruger-id)</p><p style="margin:0 0 16px">${reporterPlain.split(" · ").map(esc).join(" · ")}</p>
<p style="margin:0 0 6px;font-size:13px;color:#7a807e">Indberettet bruger (e-mail · bruger-id)</p><p style="margin:0 0 16px">${reportedPlain.length ? reportedPlain.map((x) => esc(x)).join("<br>") : "–"}</p>
<p style="margin:0 0 6px;font-size:13px;color:#7a807e">Samtale-id</p><p style="margin:0 0 16px"><code>${esc(p.conversationId)}</code></p>
<p style="margin:0 0 6px;font-size:13px;color:#7a807e">Beskrivelse</p><div style="margin:0 0 16px;padding:14px 16px;background:#f6f4ef;border-radius:10px;white-space:pre-wrap;word-break:break-word">${esc(p.body || "–")}</div>
<p style="margin:0 0 6px;font-size:13px;color:#7a807e">Vedhæftede beskeder valgt af brugeren (${p.messages.length})</p>${msgs || "<p>–</p>"}`);
  const text = `Rolff rapport\n\nRapport-id: ${p.reportId || "–"}\nKategori: ${cat}\nRapportør: ${reporterPlain}\nIndberettet: ${reportedPlain.length ? reportedPlain.join("; ") : "–"}\nSamtale: ${p.conversationId}\n\n${p.body || "–"}\n\nVedhæftede beskeder (${p.messages.length}):\n` + p.messages.map((m) => `[${reportWhen(String(m.created_at ?? ""))}] ${whoLine(m.sender_id, m.sender_email).join(" · ") || "–"}: ${m.body}`).join("\n") + "\n";
  return { subject, html, text };
}

/** Password reset. Link expiry matches the project's Auth mailer_otp_exp (3600 seconds = 1 hour), verified read-only via the Management API. */
export function recoveryMail(p: { link: string; lang?: MailLang }) {
  const lang = mailLang(p.lang);
  if (lang === "en") {
    const subject = "Reset your Rolff password";
    const html = shell(subject, `<p style="margin:0 0 14px">Hi,</p>
<p style="margin:0 0 22px">Someone (hopefully you) asked to reset the password for your Rolff account. Tap the button to choose a new one. The link works once and expires in 1 hour.</p>
${btn(p.link, "Choose a new password")}
<p style="margin:22px 0 0;font-size:13px;color:#7a807e">If you did not ask for this, you can ignore this e-mail. Your password will not change.</p>`, lang);
    const text = `${TESTWARN_EN}Hi,\n\nSomeone (hopefully you) asked to reset the password for your Rolff account. Choose a new one here (works once, expires in 1 hour):\n${p.link}\n\nIf you did not ask for this, you can ignore this e-mail. Your password will not change.\n\n${TEXT_FOOT}`;
    return { subject, html, text };
  }
  const subject = "Nulstil din adgangskode til Rolff";
  const html = shell(subject, `<p style="margin:0 0 14px">Hej,</p>
<p style="margin:0 0 22px">Nogen (forhåbentlig dig) har bedt om at nulstille adgangskoden til din Rolff-konto. Tryk på knappen for at vælge en ny. Linket virker én gang og udløber om 1 time.</p>
${btn(p.link, "Vælg ny adgangskode")}
<p style="margin:22px 0 0;font-size:13px;color:#7a807e">Har du ikke bedt om det, kan du se bort fra denne mail. Din adgangskode ændres ikke.</p>`, lang);
  const text = `${TESTWARN}Hej,\n\nNogen (forhåbentlig dig) har bedt om at nulstille adgangskoden til din Rolff-konto. Vælg en ny her (virker én gang, udløber om 1 time):\n${p.link}\n\nHar du ikke bedt om det, kan du se bort fra denne mail.`;
  return { subject, html, text };
}
export function emailChangeMail(p: { link: string; current: boolean; newEmail: string; lang?: MailLang }) {
  const lang = mailLang(p.lang);
  if (p.current) {
    if (lang === "en") {
      const subject = "Your e-mail in Rolff is about to be changed";
      const what = `A request was made (with your password) to change the e-mail on your Rolff account to <strong>${esc(p.newEmail)}</strong>. The change happens when the new address is confirmed.`;
      const html = shell(subject, `<p style="margin:0 0 14px">Hi,</p><p style="margin:0 0 14px">${what}</p>
<p style="margin:0;font-size:14px">If this was not you, log in and change your password at once (⋮ → Account), or use "Forgot password".</p>`, lang);
      const text = `${TESTWARN_EN}Hi,\n\n${what.replace(/<[^>]+>/g, "")}\n\nIf this was not you, log in and change your password at once (⋮ → Account), or use "Forgot password".\n\n${TEXT_FOOT}`;
      return { subject, html, text };
    }
    const subject = "Din e-mail i Rolff er ved at blive ændret";
    const what = `Der er bedt om at ændre e-mailen på din Rolff-konto til <strong>${esc(p.newEmail)}</strong> (med din adgangskode). Ændringen sker, når den nye adresse bekræftes.`;
    const html = shell(subject, `<p style="margin:0 0 14px">Hej,</p><p style="margin:0 0 14px">${what}</p>
<p style="margin:0;font-size:14px">Var det ikke dig? Så log ind og skift din adgangskode med det samme (⋮ → Konto), eller brug "Glemt adgangskode".</p>`, lang);
    const text = `${TESTWARN}Hej,\n\n${what.replace(/<[^>]+>/g, "")}\n\nVar det ikke dig? Så log ind og skift din adgangskode med det samme (⋮ → Konto), eller brug "Glemt adgangskode".`;
    return { subject, html, text };
  }
  if (lang === "en") {
    const subject = "Confirm your new e-mail in Rolff";
    const what = "Confirm that this address should be used for your Rolff account. The link works once and expires after one hour.";
    const html = shell(subject, `<p style="margin:0 0 14px">Hi,</p><p style="margin:0 0 22px">${what}</p>${btn(p.link, "Confirm")}
<p style="margin:22px 0 0;font-size:13px;color:#7a807e">If you did not ask for this, ignore the e-mail.</p>`, lang);
    const text = `${TESTWARN_EN}Hi,\n\n${what}\n${p.link}\n\nIf you did not ask for this, ignore the e-mail.\n\n${TEXT_FOOT}`;
    return { subject, html, text };
  }
  const subject = "Bekræft din nye e-mail i Rolff";
  const what = "Bekræft, at denne adresse skal bruges til din Rolff-konto. Linket virker én gang og udløber efter en time.";
  const html = shell(subject, `<p style="margin:0 0 14px">Hej,</p><p style="margin:0 0 22px">${what}</p>${btn(p.link, "Bekræft")}
<p style="margin:22px 0 0;font-size:13px;color:#7a807e">Har du ikke bedt om det, så ignorer mailen.</p>`, lang);
  const text = `${TESTWARN}Hej,\n\n${what}\n${p.link}\n\nHar du ikke bedt om det, så ignorer mailen.`;
  return { subject, html, text };
}

/** Court export: PDF attached. No message content in the mail body. */
export function exportMail(p: { exporterEmail: string; toSelf: boolean; verifyUrl: string; code: string; exportId: string; scope: string; count: number; pages: number; lang?: MailLang }) {
  const lang = mailLang(p.lang);
  if (lang === "en") {
    const subject = p.toSelf ? "Your transcript of the conversation from Rolff" : `${p.exporterEmail} has sent you a transcript of a conversation from Rolff`;
    const intro = p.toSelf ? "Here is the transcript of the conversation you asked for. It is attached as a PDF."
      : `<strong>${esc(p.exporterEmail)}</strong> has asked Rolff to send you a transcript of a conversation. It is attached as a PDF.`;
    const html = shell(subject, `<p style="margin:0 0 14px">Hi,</p><p style="margin:0 0 14px">${intro}</p>
<p style="margin:0 0 14px;font-size:14px">${esc(p.scope)} · ${p.count} messages · ${p.pages} pages<br>Export ID: <code>${esc(p.exportId)}</code></p>
<p style="margin:0 0 8px"><strong>How to check that the transcript is genuine and unchanged</strong></p>
<ol style="margin:0 0 16px;padding-left:20px;font-size:14px"><li>The PDF is digitally signed by Rolff. In a PDF reader you can see the signature (test certificate – see below).</li>
<li>Open the page <a href="${esc(p.verifyUrl)}" style="color:#00788A">Check transcript</a> and choose the PDF file. The file is not sent – only its fingerprint (SHA-256) is calculated on your device and compared with Rolff's register.</li>
<li>You can also enter the code <strong>${esc(p.code)}</strong>, which is printed at the bottom of each page.</li></ol>
${button(p.verifyUrl, "Check transcript")}
<p style="margin:18px 0 0;font-size:13px;color:#7a807e">If a single character in the file is changed, the check will not match. The transcript contains only messages the sender of the transcript themselves has access to. In the test version the signature is made with a self-issued test certificate, which PDF readers show as an "unknown issuer". Rolff cannot assess how a court or authority will use the transcript.</p>`, lang);
    const text = `${TESTWARN_EN}Hi,\n\n${p.toSelf ? "Here is the transcript of the conversation you asked for (PDF attached)." : `${p.exporterEmail} has asked Rolff to send you a transcript of a conversation (PDF attached).`}\n\n${p.scope} · ${p.count} messages · ${p.pages} pages\nExport ID: ${p.exportId}\n\nCheck authenticity: open ${p.verifyUrl} and choose the PDF file (the file is not sent – only the fingerprint is calculated on your device), or enter the code ${p.code}. The PDF is also digitally signed by Rolff (test certificate in the test version).\n\nIf a single character in the file is changed, the check will not match. Rolff cannot assess how a court or authority will use the transcript.\n\n${TEXT_FOOT}`;
    return { subject, html, text };
  }
  const subject = p.toSelf ? "Din udskrift af samtalen fra Rolff" : `${p.exporterEmail} har sendt dig en udskrift af en samtale fra Rolff`;
  const intro = p.toSelf ? "Her er den udskrift af samtalen, du bad om. Den ligger som PDF i denne mail."
    : `<strong>${esc(p.exporterEmail)}</strong> har bedt Rolff sende dig en udskrift af en samtale. Den ligger som PDF i denne mail.`;
  const html = shell(subject, `<p style="margin:0 0 14px">Hej,</p><p style="margin:0 0 14px">${intro}</p>
<p style="margin:0 0 14px;font-size:14px">${esc(p.scope)} · ${p.count} beskeder · ${p.pages} sider<br>Eksport-ID: <code>${esc(p.exportId)}</code></p>
<p style="margin:0 0 8px"><strong>Sådan kontrollerer du, at udskriften er ægte og uændret</strong></p>
<ol style="margin:0 0 16px;padding-left:20px;font-size:14px"><li>PDF'en er digitalt signeret af Rolff. I en PDF-læser kan du se signaturen (testcertifikat – se nedenfor).</li>
<li>Åbn siden <a href="${esc(p.verifyUrl)}" style="color:#00788A">Tjek udskrift</a> og vælg PDF-filen. Filen sendes ikke – kun dens fingeraftryk (SHA-256) beregnes på din enhed og sammenlignes med Rolffs register.</li>
<li>Du kan også indtaste koden <strong>${esc(p.code)}</strong>, som står nederst på hver side.</li></ol>
${button(p.verifyUrl, "Tjek udskrift")}
<p style="margin:18px 0 0;font-size:13px;color:#7a807e">Ændres blot ét tegn i filen, stemmer kontrollen ikke. Udskriften indeholder kun beskeder, som afsenderen af udskriften selv har adgang til. I testversionen er signaturen lavet med et selvudstedt testcertifikat, som PDF-læsere viser som "ukendt udsteder". Rolff kan ikke vurdere, hvordan en domstol eller myndighed vil bruge udskriften.</p>`, lang);
  const text = `${TESTWARN}Hej,\n\n${p.toSelf ? "Her er den udskrift af samtalen, du bad om (PDF vedhæftet)." : `${p.exporterEmail} har bedt Rolff sende dig en udskrift af en samtale (PDF vedhæftet).`}\n\n${p.scope} · ${p.count} beskeder · ${p.pages} sider\nEksport-ID: ${p.exportId}\n\nKontrollér ægthed: åbn ${p.verifyUrl} og vælg PDF-filen (filen sendes ikke – kun fingeraftrykket beregnes på din enhed), eller indtast koden ${p.code}. PDF'en er også digitalt signeret af Rolff (testcertifikat i testversionen).\n\nÆndres blot ét tegn i filen, stemmer kontrollen ikke. Rolff kan ikke vurdere, hvordan en domstol eller myndighed vil bruge udskriften.`;
  return { subject, html, text };
}
/** To the account e-mail when an export was sent to another address. */
export function exportNoticeMail(p: { recipient: string; exportId: string; scope: string; count: number; lang?: MailLang }) {
  const lang = mailLang(p.lang);
  if (lang === "en") {
    const subject = "Rolff: You have sent a transcript of a conversation";
    const html = shell(subject, `<p style="margin:0 0 14px">Hi,</p>
<p style="margin:0 0 14px">A transcript of a conversation has just been sent from your Rolff account to <strong>${esc(p.recipient)}</strong>.</p>
<p style="margin:0 0 14px;font-size:14px">${esc(p.scope)} · ${p.count} messages<br>Export ID: <code>${esc(p.exportId)}</code></p>
<p style="margin:0;font-size:14px">If this was not you, log in and change your password at once (⋮ → Account).</p>`, lang);
    const text = `${TESTWARN_EN}Hi,\n\nA transcript of a conversation has just been sent from your Rolff account to ${p.recipient}.\n${p.scope} · ${p.count} messages\nExport ID: ${p.exportId}\n\nIf this was not you, log in and change your password at once (⋮ → Account).\n\n${TEXT_FOOT}`;
    return { subject, html, text };
  }
  const subject = "Rolff: Du har sendt en udskrift af en samtale";
  const html = shell(subject, `<p style="margin:0 0 14px">Hej,</p>
<p style="margin:0 0 14px">Fra din Rolff-konto er der netop sendt en udskrift af en samtale til <strong>${esc(p.recipient)}</strong>.</p>
<p style="margin:0 0 14px;font-size:14px">${esc(p.scope)} · ${p.count} beskeder<br>Eksport-ID: <code>${esc(p.exportId)}</code></p>
<p style="margin:0;font-size:14px">Var det ikke dig? Log ind og skift din adgangskode med det samme (⋮ → Konto).</p>`, lang);
  const text = `${TESTWARN}Hej,\n\nFra din Rolff-konto er der netop sendt en udskrift af en samtale til ${p.recipient}.\n${p.scope} · ${p.count} beskeder\nEksport-ID: ${p.exportId}\n\nVar det ikke dig? Log ind og skift din adgangskode med det samme (⋮ → Konto).`;
  return { subject, html, text };
}

/** Pre-deletion transcript of all the user's conversations, attached as a file. Body never contains message content. */
export function accountTranscriptMail(p: { conversations: number; messages: number; lang?: MailLang }) {
  const lang = mailLang(p.lang);
  if (lang === "en") {
    const subject = "Your transcript of all your Rolff conversations";
    const html = shell(subject, `<p style="margin:0 0 14px">Hi,</p>
<p style="margin:0 0 14px">Attached is a full transcript of all your conversations as they appeared to you. You asked for this copy before deleting your Rolff account.</p>
<p style="margin:0 0 14px;font-size:14px">${p.conversations} conversations · ${p.messages} messages</p>
<p style="margin:0">Open the attachment to read or save your conversations. Message text is only in the attachment, not in this e-mail.</p>`, lang);
    const text = `${TESTWARN_EN}Hi,\n\nAttached is a full transcript of all your conversations as they appeared to you. You asked for this copy before deleting your Rolff account.\n${p.conversations} conversations · ${p.messages} messages\nOpen the attachment to read or save your conversations. Message text is only in the attachment, not in this e-mail.\n\n${TEXT_FOOT}`;
    return { subject, html, text };
  }
  const subject = "Din udskrift af alle dine samtaler i Rolff";
  const html = shell(subject, `<p style="margin:0 0 14px">Hej,</p>
<p style="margin:0 0 14px">Vedhæftet er en fuld udskrift af alle dine samtaler, som de så ud for dig. Du bad om denne kopi, før din Rolff-konto slettes.</p>
<p style="margin:0 0 14px;font-size:14px">${p.conversations} samtaler · ${p.messages} beskeder</p>
<p style="margin:0">Åbn vedhæftningen for at læse eller gemme dine samtaler. Beskedteksten står kun i vedhæftningen, ikke i denne mail.</p>`, lang);
  const text = `${TESTWARN}Hej,\n\nVedhæftet er en fuld udskrift af alle dine samtaler, som de så ud for dig. Du bad om denne kopi, før din Rolff-konto slettes.\n${p.conversations} samtaler · ${p.messages} beskeder\nÅbn vedhæftningen for at læse eller gemme dine samtaler. Beskedteksten står kun i vedhæftningen, ikke i denne mail.`;
  return { subject, html, text };
}
