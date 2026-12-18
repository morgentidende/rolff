// Conversation export helpers (client-side only; message text never touches a server log).

/** Neutralises spreadsheet formula injection and quotes per RFC 4180 (used by "Download mine data"). */
export function csvCell(v: string): string {
  let s = String(v ?? "");
  if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
  return `"${s.replace(/"/g, '""')}"`;
}

/** Indices of messages whose text contains the query (case-insensitive). */
export function findHits(texts: string[], q: string): number[] {
  const n = q.trim().toLocaleLowerCase(); if (!n) return [];
  return texts.flatMap((t, i) => (t.toLocaleLowerCase().includes(n) ? [i] : []));
}


// ---------- "Download mine data" (art. 15): ONE readable PDF, built on the device ----------
// Until 2026-12 this was a ZIP of CSV files. On a phone that failed in practice: the ZIP had to be
// unpacked first, and the CSVs opened in Sheets with a mangled first header (BOM shown as "ï»¿")
// and raw column names — unreadable for a non-technical user. Now the export is a single PDF with
// headings and plain lines, generated here with no dependency (base-14 Helvetica, WinAnsi so
// æ/ø/å and “ – — survive; anything outside WinAnsi becomes "?").

const CP1252_HIGH: Record<number, number> = { 0x20ac: 0x80, 0x201a: 0x82, 0x0192: 0x83, 0x201e: 0x84, 0x2026: 0x85, 0x2020: 0x86, 0x2021: 0x87, 0x02c6: 0x88, 0x2030: 0x89, 0x0160: 0x8a, 0x2039: 0x8b, 0x0152: 0x8c, 0x017d: 0x8e, 0x2018: 0x91, 0x2019: 0x92, 0x201c: 0x93, 0x201d: 0x94, 0x2022: 0x95, 0x2013: 0x96, 0x2014: 0x97, 0x02dc: 0x98, 0x2122: 0x99, 0x0161: 0x9a, 0x203a: 0x9b, 0x0153: 0x9c, 0x017e: 0x9e, 0x0178: 0x9f };
function winAnsiBytes(s: string): number[] {
  const out: number[] = [];
  for (const ch of s) {
    const cp = ch.codePointAt(0)!;
    if (cp < 0x80) out.push(cp);
    else if (cp >= 0xa0 && cp <= 0xff) out.push(cp);
    else if (CP1252_HIGH[cp] !== undefined) out.push(CP1252_HIGH[cp]);
    else if (cp === 0x0a) out.push(0x0a);
    else out.push(0x3f); // "?" — better than a broken glyph
  }
  return out;
}
const pdfText = (s: string): string => winAnsiBytes(s).map((b) => b === 0x5c ? "\\\\" : b === 0x28 ? "\\(" : b === 0x29 ? "\\)" : String.fromCharCode(b)).join("");

type PdfLine = { text: string; size: number; bold: boolean; gap: number };
const wrapLine = (text: string, size: number): string[] => {
  const max = Math.max(20, Math.floor(499 / (size * 0.5)));
  const out: string[] = [];
  for (const raw of text.split("\n")) {
    let line = "";
    for (const word of raw.split(/\s+/)) {
      let w = word;
      while (w.length > max) { if (line) { out.push(line); line = ""; } out.push(w.slice(0, max)); w = w.slice(max); }
      if (!line) line = w;
      else if (line.length + 1 + w.length <= max) line += " " + w;
      else { out.push(line); line = w; }
    }
    out.push(line);
  }
  return out;
};
/** Renders already-wrapped lines into a complete, valid PDF (A4, footer "Side X af Y" / "Page X of Y"). */
export function buildPdf(lines: PdfLine[], da: boolean): Uint8Array {
  const PAGE_H = 842, TOP = 794, BOTTOM = 56;
  const pages: PdfLine[][] = [[]];
  let y = TOP;
  for (const l of lines) {
    const h = l.size * 1.35 + l.gap;
    if (y - h < BOTTOM && pages[pages.length - 1].length) { pages.push([]); y = TOP; }
    pages[pages.length - 1].push(l); y -= h;
  }
  const bodies: number[][] = pages.map((page, pi) => {
    let s = "";
    let cy = TOP;
    for (const l of page) {
      cy -= l.gap + l.size;
      s += `BT /${l.bold ? "F2" : "F1"} ${l.size} Tf 48 ${cy.toFixed(1)} Td (${pdfText(l.text)}) Tj ET\n`;
      cy -= l.size * 0.35;
    }
    s += `BT /F1 8 Tf 48 30 Td (${pdfText(da ? `Rolff – dine data · Side ${pi + 1} af ${pages.length}` : `Rolff – your data · Page ${pi + 1} of ${pages.length}`)}) Tj ET\n`;
    return winAnsiBytes(s);
  });
  // Objects: 1 catalog, 2 pages, 3/4 fonts, then page+content pairs.
  const objs: string[] = [];
  const pageIds = bodies.map((_, i) => 5 + i * 2);
  objs[1] = `<< /Type /Catalog /Pages 2 0 R >>`;
  objs[2] = `<< /Type /Pages /Kids [${pageIds.map((id) => `${id} 0 R`).join(" ")}] /Count ${bodies.length} >>`;
  objs[3] = `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica /Encoding /WinAnsiEncoding >>`;
  objs[4] = `<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica-Bold /Encoding /WinAnsiEncoding >>`;
  bodies.forEach((body, i) => {
    objs[pageIds[i]] = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 595 842] /Resources << /Font << /F1 3 0 R /F2 4 0 R >> >> /Contents ${pageIds[i] + 1} 0 R >>`;
    objs[pageIds[i] + 1] = null as unknown as string; // stream, handled below
  });
  const bytes: number[] = [];
  const push = (arr: number[] | string) => { if (typeof arr === "string") for (const c of arr) bytes.push(c.charCodeAt(0) & 0xff); else bytes.push(...arr); };
  push("%PDF-1.4\n");
  const offsets: number[] = [];
  for (let id = 1; id < objs.length; id++) {
    offsets[id] = bytes.length;
    push(`${id} 0 obj\n`);
    const pi = pageIds.indexOf(id - 1);
    if (id > 4 && id % 2 === 0 && pi >= 0) { // content stream
      push(`<< /Length ${bodies[pi].length} >>\nstream\n`); push(bodies[pi]); push("\nendstream");
    } else push(objs[id]);
    push("\nendobj\n");
  }
  const xref = bytes.length;
  push(`xref\n0 ${objs.length}\n0000000000 65535 f \n`);
  for (let id = 1; id < objs.length; id++) push(`${String(offsets[id]).padStart(10, "0")} 00000 n \n`);
  push(`trailer\n<< /Size ${objs.length} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF`);
  return new Uint8Array(bytes);
}

const KEY_LABELS: Record<string, [string, string]> = {
  user_id: ["Bruger-id", "User id"], email: ["E-mail", "Email"], created_at: ["Oprettet", "Created"], display_name: ["Vist navn", "Display name"],
  public_name: ["Offentligt navn", "Public name"], locale: ["Sprog", "Language"], theme: ["Tema", "Theme"], ai_consent_at: ["Samtykke til AI-tjek givet", "AI check consent given"],
  age_confirmed_at: ["Alder bekræftet", "Age confirmed"], conversation_id: ["Samtale-id", "Conversation id"], alias: ["Kaldenavn", "Nickname"],
  contact_user_id: ["Kontakt (bruger-id)", "Contact (user id)"], word: ["Ord/udtryk", "Word/phrase"], invitee_email: ["Inviteret e-mail", "Invited email"],
  role: ["Rolle", "Role"], expires_at: ["Udløber", "Expires"], accepted_at: ["Accepteret", "Accepted"], revoked_at: ["Tilbagekaldt", "Revoked"],
  category: ["Kategori", "Category"], body: ["Tekst", "Text"], timezone: ["Tidszone", "Time zone"], enabled: ["Slået til", "Enabled"],
  weekday: ["Ugedag (1 = mandag)", "Weekday (1 = Monday)"], start_minute: ["Start (minutter efter midnat)", "Start (minutes after midnight)"],
  end_minute: ["Slut (minutter efter midnat)", "End (minutes after midnight)"], plan: ["Plan", "Plan"],
};
const fmtVal = (v: unknown): string => {
  if (v === null || v === undefined) return "–";
  if (typeof v === "object") return JSON.stringify(v);
  const s = String(v);
  const m = s.match(/^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})/);
  return m ? `${m[3]}.${m[2]}.${m[1]} kl. ${m[4]}.${m[5]}` : s;
};
const boolVal = (v: unknown, da: boolean): string => typeof v === "boolean" ? (da ? (v ? "ja" : "nej") : (v ? "yes" : "no")) : fmtVal(v);

/** The whole export as readable PDF lines: account, settings, conversations and every promised list. */
export function myDataLines(d: any, da: boolean): PdfLine[] {
  const L: PdfLine[] = [];
  const title = (t: string) => L.push({ text: t, size: 17, bold: true, gap: 0 });
  const h = (t: string) => L.push({ text: t, size: 13, bold: true, gap: 14 });
  const p = (t: string, size = 10) => { for (const w of wrapLine(t, size)) L.push({ text: w, size, bold: false, gap: 0 }); };
  const kv = (obj: Record<string, unknown> | null | undefined) => {
    if (!obj) { p(da ? "Ingen." : "None."); return; }
    for (const [k, v] of Object.entries(obj)) p(`${(KEY_LABELS[k]?.[da ? 0 : 1]) ?? k}: ${boolVal(v, da)}`);
  };
  const list = (rows: any[] | undefined) => {
    if (!rows?.length) { p(da ? "Ingen." : "None."); return; }
    rows.forEach((r, i) => { if (i) L.push({ text: "", size: 6, bold: false, gap: 4 }); kv(r); });
  };
  title(da ? "Rolff – dine data" : "Rolff – your data");
  p(da ? `Genereret: ${fmtVal(d.generated_at)}` : `Generated: ${fmtVal(d.generated_at)}`);
  p(da ? "Indeholder kun data om dig og de beskeder, du selv kan se i appen." : "Contains only data about you and the messages you can see yourself in the app.");
  h(da ? "Konto" : "Account"); kv({ ...(d.account ?? {}), ...(d.profile ?? {}) });
  h(da ? "Indstillinger" : "Settings"); kv(d.privacy_settings); kv(d.receive_settings);
  h(da ? "Modtagetider" : "Receive times"); list([...(d.receive_windows ?? []), ...(d.conversation_receive_windows ?? [])]);
  if (d.conversation_receive_settings?.length) list(d.conversation_receive_settings);
  h(da ? "Samtaler" : "Conversations");
  const convs = d.conversations ?? [];
  if (!convs.length) p(da ? "Ingen." : "None.");
  for (const c of convs) {
    const who = (c.participants_as_shown_to_you ?? []).map((o: any) => o.alias || o.email).join(", ");
    L.push({ text: "", size: 6, bold: false, gap: 6 });
    p(`${da ? "Samtale med" : "Conversation with"}: ${who || (da ? "(kun dig)" : "(only you)")}`, 11);
    for (const m of c.messages ?? []) p(`${fmtVal(m.created_at)} · ${m.from === "me" || m.sent_by_me ? (da ? "Dig" : "You") : m.from}: ${m.text ?? ""}`);
    if (!(c.messages ?? []).length) p(da ? "Ingen beskeder." : "No messages.");
  }
  h(da ? "Medlemskaber" : "Memberships"); list(d.memberships);
  h(da ? "Dine private kaldenavne" : "Your private nicknames"); list(d.own_private_aliases);
  h(da ? "Blokerede ord og emner" : "Blocked words and topics"); list([...(d.own_blocked_words ?? []), ...(d.own_blocked_topics ?? [])]);
  h(da ? "Blokeringer af vedhæftninger" : "Attachment blocks"); list(d.own_attachment_blocks);
  h(da ? "Blokerede samtaler" : "Blocked conversations"); list(d.own_conversation_blocks);
  h(da ? "Invitationer, du har sendt" : "Invitations you sent"); list(d.invitations_created);
  h(da ? "Samtykker" : "Consents"); list(d.consents_given);
  h("Feedback"); list(d.feedback);
  h(da ? "Rapporter (metadata)" : "Reports (metadata)"); list([...(d.reports_metadata ?? []), ...(d.message_reports ?? [])]);
  h(da ? "Moderation (metadata)" : "Moderation (metadata)"); list(d.moderation_attempts_metadata);
  return L;
}
export function myDataPdf(d: any, da: boolean): Uint8Array { return buildPdf(myDataLines(d, da), da); }

