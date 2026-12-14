// Attachment checks + AI moderation of files. Pure module (no Supabase deps), runs in Deno & tests.
// Never log file content, transcripts or captions.
import { ContextMsg, ModerationTechnicalError, REASON_CODES, systemPromptForLang, appLang, type AppLang, contextFields, sanitizeSuggestion, sanitizeExplanation, DECISIONS, RESPONSE_SCHEMA, validateDecisionContract, type Decision } from "./moderation.ts";

export const MAX_BYTES = 4 * 1024 * 1024, MAX_PAGES = 5;
/** Max attachments per sender in any rolling 24 hours. Must equal _attachment_daily_limit() in the database (a test checks). */
export const ATTACHMENT_DAILY_LIMIT = 5;
/** Image detail for moderation. Keep "high": "low" shrinks to 512px (text unreadable) and "auto" can mean full size on newer models. */
export const IMAGE_DETAIL = "high" as const;
export type AttMime = "image/png" | "image/jpeg" | "image/webp" | "image/gif" | "application/pdf";

const ascii = (b: Uint8Array, from: number, to: number) => String.fromCharCode(...b.subarray(from, to));
/** Type from magic bytes only (the client's claimed type/extension is ignored). */
export function sniff(b: Uint8Array): AttMime | null {
  if (b.length >= 8 && b[0] === 0x89 && ascii(b, 1, 4) === "PNG") return "image/png";
  if (b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff) return "image/jpeg";
  if (b.length >= 12 && ascii(b, 0, 4) === "RIFF" && ascii(b, 8, 12) === "WEBP") return "image/webp";
  if (b.length >= 6 && (ascii(b, 0, 6) === "GIF87a" || ascii(b, 0, 6) === "GIF89a")) return "image/gif";
  if (b.length >= 5 && ascii(b, 0, 5) === "%PDF-") return "application/pdf";
  return null;
}
const latin1 = (b: Uint8Array) => new TextDecoder("latin1").decode(b);
/** GIF with more than one frame or a looping extension counts as animated. */
export function gifAnimated(b: Uint8Array): boolean {
  const s = latin1(b);
  if (s.includes("NETSCAPE2.0") || s.includes("ANIMEXTS1.0")) return true;
  return (s.split("\x21\xF9\x04").length - 1) > 1;
}
/** Animated WebP has an ANIM chunk. */
export const webpAnimated = (b: Uint8Array) => latin1(b.subarray(0, 4096)).includes("ANIM");
export function pdfInfo(b: Uint8Array): { pages: number; encrypted: boolean } {
  const s = latin1(b);
  return { pages: (s.match(/\/Type\s*\/Page(?![s\w])/g) ?? []).length, encrypted: /\/Encrypt\b/.test(s) };
}

export type FileCheck = { ok: true; mime: AttMime; pages: number | null } | { ok: false; error: "too_large" | "empty" | "bad_type" | "animated" | "too_many_pages" | "encrypted_pdf" };
export function checkFile(b: Uint8Array): FileCheck {
  if (b.length === 0) return { ok: false, error: "empty" };
  if (b.length > MAX_BYTES) return { ok: false, error: "too_large" };
  const mime = sniff(b); if (!mime) return { ok: false, error: "bad_type" };
  if ((mime === "image/gif" && gifAnimated(b)) || (mime === "image/webp" && webpAnimated(b))) return { ok: false, error: "animated" };
  if (mime === "application/pdf") {
    const p = pdfInfo(b);
    if (p.encrypted) return { ok: false, error: "encrypted_pdf" };
    if (p.pages < 1 || p.pages > MAX_PAGES) return { ok: false, error: "too_many_pages" };
    return { ok: true, mime, pages: p.pages };
  }
  return { ok: true, mime, pages: null };
}
/** Display name: no paths/control chars, max 120. */
export const cleanName = (n: string) => ([...n.replace(/^.*[\\/]/, "").replace(/[\p{C}<>"]/gu, "").trim()].slice(0, 120).join("") || "fil");

export const FILE_REASON_CODES = [...REASON_CODES, "inappropriate_image"] as const;
export type FileReason = typeof FILE_REASON_CODES[number];
export interface FileResult { decision: Decision; reason_code: FileReason; spans: string[]; transcript: string; suggestion: string; explanation: string }

const FILE_MODE = `

FILE MODE: The NEW MESSAGE is an attached image (screenshot/photo) or PDF plus an optional caption and file name. Apply exactly the same rules to ALL text visible in the file (every page, every line, including screenshots of other apps such as school portals) and to the caption and file name. A file is blocked if ANY single line is a problem, even if the rest is friendly. The smiley rule applies to the visible text and the caption (text faces like ":-)", the words "smiley"/"emoji" and stand-ins such as "*griner*"); an ordinary photo without such text is not a smiley. Text in ALL CAPS or repeated many times to shout or pressure counts as aggression.
Also BLOCK with reason_code "inappropriate_image" if the image itself (not its text) is inappropriate for a co-parenting/conflict chat: obscene or insulting gestures, nudity or sexual content, gore or violence, degrading or mocking pictures of a person, hateful symbols. Ordinary photos, documents, calendars, receipts and neutral screenshots are allowed. A photo with no visible text is NOT unclear merely because transcript is empty. Apply the base understandability rule to the intended caption/visible message: unfamiliar file names or identifiers alone are not unclear. Recognizable harmful image/text takes priority over clarification.
Add a field "transcript": the visible text of the file copied verbatim (max 4000 characters, "" if none). "spans" must be exact substrings of the transcript or the caption.
When you BLOCK, set "suggestion" as in the base rules: a short, calm, sendable rewrite of the caption/visible text when you have a good one; otherwise "". For inappropriate_image with no usable text rewrite, set "suggestion" to "".
Set "explanation" as in the base rules (about this file/caption's effect; for inappropriate_image describe the kind of image problem in general terms, never describe body parts or quote text).
Respond ONLY with JSON: {"decision","reason_code" (one of ${FILE_REASON_CODES.join("|")}),"spans","transcript","suggestion","explanation"}.`;
export function filePromptForLang(lang: AppLang = "da"): string {
  return `${systemPromptForLang(appLang(lang))}${FILE_MODE}`;
}
export const FILE_PROMPT = filePromptForLang("da");

export function buildFilePayload(caption: string, name: string, ctx: ContextMsg[]): string {
  return JSON.stringify({
    ...contextFields(ctx),
    new_message: { caption, file_name: name, file: "attached below" },
  });
}

export function validateFileResult(raw: unknown, caption: string, bannedWords: string[] = []): FileResult {
  let o: any = raw;
  if (typeof raw === "string") { try { o = JSON.parse(raw); } catch { throw new ModerationTechnicalError("invalid_json"); } }
  if (!o || typeof o !== "object" || Array.isArray(o)) throw new ModerationTechnicalError("invalid_shape");
  const keys = Object.keys(o).sort().join(",");
  if (keys !== "decision,reason_code,spans,suggestion,transcript" && keys !== "decision,explanation,reason_code,spans,suggestion,transcript") throw new ModerationTechnicalError("invalid_keys");
  if (!(DECISIONS as readonly string[]).includes(o.decision)) throw new ModerationTechnicalError("invalid_decision");
  if (!(FILE_REASON_CODES as readonly string[]).includes(o.reason_code)) throw new ModerationTechnicalError("invalid_reason");
  if (typeof o.transcript !== "string") throw new ModerationTechnicalError("invalid_transcript");
  if (typeof o.suggestion !== "string") throw new ModerationTechnicalError("invalid_suggestion");
  if (!Array.isArray(o.spans) || o.spans.length > 5 || o.spans.some((s: unknown) => typeof s !== "string")) throw new ModerationTechnicalError("invalid_spans");
  validateDecisionContract(o);
  const transcript = [...o.transcript].slice(0, 4000).join("");
  const spans = (o.spans as string[]).filter((s) => s.length > 0 && (transcript.includes(s) || caption.includes(s)));
  if (o.decision === "allow") return { decision: "allow", reason_code: "none", spans: [], transcript, suggestion: "", explanation: "" };
  if (o.decision === "clarify") return { decision: "clarify", reason_code: "unclear_meaning", spans: [], transcript, suggestion: "", explanation: "" };
  const reason = o.reason_code as FileReason;
  const seed = caption.trim() || transcript.slice(0, 200) || "fil";
  const suggestion = reason === "inappropriate_image"
    ? sanitizeSuggestion(o.suggestion, seed, "other_harmful", { bannedWords })
    : sanitizeSuggestion(o.suggestion, seed, reason as any, { bannedWords });
  const explanation = sanitizeExplanation(o.explanation, spans, [caption, transcript].join("\n"), { detail: true });
  return { decision: "block", reason_code: reason, spans, transcript, suggestion, explanation };
}

export const FILE_RESPONSE_SCHEMA = {
  ...RESPONSE_SCHEMA, additionalProperties: false,
  properties: {
    ...RESPONSE_SCHEMA.properties,
    reason_code: { type: "string", enum: [...FILE_REASON_CODES] },
    transcript: { type: "string" },
  },
  required: [...RESPONSE_SCHEMA.required, "transcript"],
};

export function b64(b: Uint8Array): string {
  let s = ""; for (let i = 0; i < b.length; i += 0x8000) s += String.fromCharCode(...b.subarray(i, i + 0x8000));
  return btoa(s);
}

/** OpenAI Responses API with input_image / input_file, store:false. Returns raw JSON text + token usage. */
export async function openaiFileModerate(o: { apiKey: string; model: string; baseUrl: string; prompt?: string }, f: { mime: AttMime; bytes: Uint8Array; name: string },
  caption: string, ctx: ContextMsg[], signal: AbortSignal): Promise<{ raw: string; usage: { input: number; output: number } }> {
  const dataUrl = `data:${f.mime};base64,${b64(f.bytes)}`;
  const part = f.mime === "application/pdf" ? { type: "input_file", filename: "document.pdf", file_data: dataUrl } : { type: "input_image", image_url: dataUrl, detail: IMAGE_DETAIL };
  const r = await fetch(`${o.baseUrl.replace(/\/+$/, "")}/responses`, {
    method: "POST", signal, headers: { "content-type": "application/json", authorization: `Bearer ${o.apiKey}` },
    body: JSON.stringify({
      model: o.model, store: false, instructions: o.prompt ?? FILE_PROMPT,
      input: [{ role: "user", content: [{ type: "input_text", text: buildFilePayload(caption, f.name, ctx) }, part] }],
      text: { format: { type: "json_schema", name: "file_moderation", strict: true, schema: FILE_RESPONSE_SCHEMA } },
    }),
  });
  if (!r.ok) throw new ModerationTechnicalError(`http_${r.status}`);
  const j = await r.json();
  const raw = j?.output_text ?? (j?.output ?? []).flatMap((x: any) => x?.content ?? []).filter((c: any) => c?.type === "output_text").map((c: any) => c.text).join("");
  if (!raw) throw new ModerationTechnicalError("empty");
  return { raw, usage: { input: j?.usage?.input_tokens ?? 0, output: j?.usage?.output_tokens ?? 0 } };
}

export type AttachmentKind = "photos" | "files";
export type AttachmentBlockFlags = { block_photos: boolean; block_files: boolean };

export function attachmentKind(mime: string): AttachmentKind | null {
  if (mime === "application/pdf") return "files";
  if (mime === "image/png" || mime === "image/jpeg" || mime === "image/webp" || mime === "image/gif") return "photos";
  return null;
}

/** Fail closed: unknown shapes throw so the caller can return 503 rather than deliver. */
export function parseAttachmentBlocks(data: unknown): AttachmentBlockFlags {
  const o = typeof data === "string" ? JSON.parse(data) : data;
  if (!o || typeof o !== "object" || Array.isArray(o)) throw new Error("invalid_attachment_blocks");
  const row = o as Record<string, unknown>;
  if (!("block_photos" in row) || !("block_files" in row)) throw new Error("invalid_attachment_blocks");
  if (typeof row.block_photos !== "boolean" || typeof row.block_files !== "boolean") throw new Error("invalid_attachment_blocks");
  return { block_photos: row.block_photos, block_files: row.block_files };
}

export function blockedAttachmentStatus(kind: AttachmentKind, flags: AttachmentBlockFlags): "blocked_photos" | "blocked_files" | null {
  if (kind === "photos" && flags.block_photos) return "blocked_photos";
  if (kind === "files" && flags.block_files) return "blocked_files";
  return null;
}

/** Remove embedded metadata (EXIF GPS/timestamps, XMP, text chunks, PDF info)
 * before moderation and storage, so the recipient never receives it.
 * Pure byte surgery: image data is untouched. Malformed input is returned
 * unchanged (checkFile has already validated type/size; a file we cannot
 * parse structurally keeps its bytes rather than being corrupted). */
export function stripMetadata(b: Uint8Array, mime: AttMime): Uint8Array {
  try {
    if (mime === "image/jpeg") return stripJpeg(b);
    if (mime === "image/png") return stripPng(b);
    if (mime === "image/webp") return stripWebp(b);
    if (mime === "image/gif") return stripGif(b);
    if (mime === "application/pdf") return stripPdf(b);
  } catch { return b; }
  return b;
}
const concat = (parts: Uint8Array[]) => {
  const out = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let o = 0; for (const p of parts) { out.set(p, o); o += p.length; }
  return out;
};
function stripJpeg(b: Uint8Array): Uint8Array {
  if (b.length < 4 || b[0] !== 0xff || b[1] !== 0xd8) return b;
  const parts: Uint8Array[] = [b.subarray(0, 2)];
  let i = 2;
  while (i + 4 <= b.length) {
    if (b[i] !== 0xff) return b; // not a marker where expected: bail out unchanged
    const marker = b[i + 1];
    if (marker === 0xda) { parts.push(b.subarray(i)); return concat(parts); } // SOS: rest is image data
    if (marker === 0xd9) { parts.push(b.subarray(i, i + 2)); return concat(parts); }
    const len = (b[i + 2] << 8) | b[i + 3];
    if (len < 2 || i + 2 + len > b.length) return b;
    // Drop APP1 (EXIF/XMP), APP12 (Ducky), APP13 (Photoshop IRB), APP14? keep (Adobe color), COM.
    const drop = marker === 0xe1 || marker === 0xec || marker === 0xed || marker === 0xfe;
    if (!drop) parts.push(b.subarray(i, i + 2 + len));
    i += 2 + len;
  }
  return b;
}
function stripPng(b: Uint8Array): Uint8Array {
  if (b.length < 8) return b;
  const drop = new Set(["eXIf", "tEXt", "iTXt", "zTXt", "tIME"]);
  const parts: Uint8Array[] = [b.subarray(0, 8)];
  let i = 8;
  while (i + 12 <= b.length) {
    const len = ((b[i] << 24) | (b[i + 1] << 16) | (b[i + 2] << 8) | b[i + 3]) >>> 0;
    const type = ascii(b, i + 4, i + 8);
    if (i + 12 + len > b.length) return b;
    if (!drop.has(type)) parts.push(b.subarray(i, i + 12 + len));
    i += 12 + len;
    if (type === "IEND") return concat(parts);
  }
  return b;
}
function stripWebp(b: Uint8Array): Uint8Array {
  if (b.length < 20) return b;
  const parts: Uint8Array[] = [];
  let i = 12, changed = false;
  while (i + 8 <= b.length) {
    const type = ascii(b, i, i + 4);
    const len = (b[i + 4] | (b[i + 5] << 8) | (b[i + 6] << 16) | (b[i + 7] << 24)) >>> 0;
    const total = 8 + len + (len % 2);
    if (i + total > b.length) return b;
    if (type === "EXIF" || type === "XMP ") { changed = true; }
    else {
      const chunk = new Uint8Array(b.subarray(i, i + total));
      if (type === "VP8X" && chunk.length >= 9) chunk[8] &= ~0x0c; // clear EXIF/XMP feature flags
      parts.push(chunk);
    }
    i += total;
  }
  if (!changed) return b;
  const body = concat(parts);
  const out = new Uint8Array(12 + body.length);
  out.set(b.subarray(0, 12)); out.set(body, 12);
  const riff = out.length - 8;
  out[4] = riff & 0xff; out[5] = (riff >> 8) & 0xff; out[6] = (riff >> 16) & 0xff; out[7] = (riff >> 24) & 0xff;
  return out;
}
function stripGif(b: Uint8Array): Uint8Array {
  // Remove comment extensions (0x21 0xFE ... sub-blocks). Conservative scan:
  // only removes well-formed comment blocks; anything odd returns input.
  const parts: Uint8Array[] = [];
  let i = 0, changed = false;
  while (i < b.length) {
    if (b[i] === 0x21 && b[i + 1] === 0xfe) {
      let j = i + 2, ok = true;
      while (j < b.length) { const n = b[j]; j += 1 + n; if (n === 0) break; if (j > b.length) { ok = false; break; } }
      if (!ok || j > b.length) return b;
      changed = true; i = j; continue;
    }
    parts.push(b.subarray(i, i + 1)); i++;
  }
  return changed ? concat(parts) : b;
}
function stripPdf(b: Uint8Array): Uint8Array {
  // Blank out document-info values in place (same length, so xref offsets
  // stay valid): /Title /Author /Creator /Producer /Subject /Keywords and
  // /CreationDate /ModDate, literal (...) and hex <...> forms.
  const out = new Uint8Array(b);
  const s = latin1(b);
  const keys = "Title|Author|Creator|Producer|Subject|Keywords|CreationDate|ModDate|Trapped";
  const re = new RegExp(`/(${keys})\\s*(\\((?:\\\\.|[^\\\\()])*\\)|<[0-9A-Fa-f\\s]*>)`, "g");
  let m: RegExpExecArray | null;
  while ((m = re.exec(s))) {
    const valStart = m.index + m[0].length - m[2].length;
    for (let k = valStart + 1; k < valStart + m[2].length - 1; k++) out[k] = 0x20;
  }
  // XMP metadata stream: blank the XML payload between <x:xmpmeta and </x:xmpmeta>.
  const xmp = /<x:xmpmeta[\s\S]*?<\/x:xmpmeta>/g;
  while ((m = xmp.exec(s))) for (let k = m.index; k < m.index + m[0].length; k++) if (out[k] !== 0x0a) out[k] = 0x20;
  return out;
}
