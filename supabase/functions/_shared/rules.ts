// Rule-based pre-checks that run in send-message BEFORE any LLM call. Pure module (no deps).
//
// Blocked-word matching (documented choice):
// - Case-insensitive and diacritic-insensitive (é→e, å→a, ü→u; æ/ø are kept as letters).
// - Whole-word match on word boundaries: "pis" matches "pis" and "PIS!" but NOT "pispot".
// - Multi-word expressions match as a contiguous word sequence ("pis hoved" ≠ "pishoved").
// - Opt-in stem match: a trailing "*" ("pis*") also matches words starting with the stem ("pispot").
export type RuleCode = "blocked_word" | "emoji" | "emoticon" | "smiley_word" | "caps" | "repeat";
export interface RuleHit { rule: RuleCode; word?: string }

export const fold = (s: string) => s.normalize("NFKD").replace(/\p{M}+/gu, "").toLowerCase();

interface Tok { n: string; start: number; end: number }
function tokens(s: string): Tok[] {
  const out: Tok[] = [];
  for (const m of s.matchAll(/[\p{L}\p{N}]+/gu)) out.push({ n: fold(m[0]), start: m.index!, end: m.index! + m[0].length });
  return out;
}

/** Returns the exact text from the message that matched a blocked entry, or null. */
export function findBlockedWord(msg: string, blocked: string[]): string | null {
  const toks = tokens(msg);
  for (const raw of blocked) {
    const stem = raw.trim().endsWith("*");
    const parts = tokens(raw.replace(/\*+\s*$/, "")).map((t) => t.n);
    if (parts.length === 0) continue;
    for (let i = 0; i + parts.length <= toks.length; i++) {
      let ok = true;
      for (let j = 0; j < parts.length; j++) {
        const t = toks[i + j].n, last = j === parts.length - 1;
        if (!(t === parts[j] || (stem && last && t.startsWith(parts[j])))) { ok = false; break; }
      }
      if (ok) return msg.slice(toks[i].start, toks[i + parts.length - 1].end);
    }
  }
  return null;
}

const NOT_EMOJI = new Set(["©", "®", "™", "#", "*", "0", "1", "2", "3", "4", "5", "6", "7", "8", "9"]);
/** First emoji character in the message (the exact character), or null. */
export function findEmoji(msg: string): string | null {
  for (const ch of msg) {
    if (NOT_EMOJI.has(ch)) continue;
    if (/\p{Extended_Pictographic}|\p{Regional_Indicator}|\u{FE0F}|\u{20E3}/u.test(ch)) return ch;
  }
  return null;
}
export const hasEmoji = (msg: string) => findEmoji(msg) !== null;

/** "Shouting": at least 8 cased letters and ≥70 % of them uppercase. Short acronyms (OK, PDF) pass. */
export function isShouting(msg: string): boolean {
  const letters = [...msg].filter((c) => c.toLowerCase() !== c.toUpperCase());
  if (letters.length < 8) return false;
  const up = letters.filter((c) => c === c.toUpperCase() && c !== c.toLowerCase()).length;
  return up / letters.length >= 0.7;
}

const canon = (s: string) => tokens(s).map((t) => t.n).join(" ");
/** Same text (ignoring case, accents, punctuation, spacing) as one of the sender's recent messages. */
export function isRepeat(msg: string, recentOwn: string[]): boolean {
  const c = canon(msg);
  return c.length > 0 && recentOwn.some((o) => canon(o) === c);
}

/** Boundary: start/end, whitespace, or punctuation — not a letter or digit. */
function isBoundary(msg: string, index: number, side: "before" | "after"): boolean {
  const ch = side === "before" ? (index <= 0 ? "" : msg[index - 1]) : (index >= msg.length ? "" : msg[index]);
  if (!ch) return true;
  return !/[\p{L}\p{N}]/u.test(ch);
}

const KAOMJI = [
  "¯\\_(ツ)_/¯", "¯\\(ツ)/¯", "\\_(ツ)_/",
  "(^__^)", "(^_^)", "(^o^)", "(^O^)", "(^-^)", "(^_−)", "(^_-)",
  "(>_<)", "(._.)", "(-_-)", "(-.-)", "(*_*)",
  "(o_O)", "(O_o)", "(O_O)", "(o_o)", "(0_0)",
  "(T_T)", "(T.T)", "(;_;)", "(;-;)", "(ToT)",
  "TT_TT", "T_T", "T.T", "T-T", ";_;",
  "o_O", "O_o", "O_O", "o_o", "0_0", "o.O", "O.o",
  "^__^", "^_^", "^-^", "^o^", "^^",
  "-_-", "-.-",
  ">_<",
  ">:-(", ">:(", ">:-)", ">:)",
  ">.<", "<.<", ">.>", "^.^", "*_*", "@_@", "=_=", "^_~", "~_^", "TvT", "T^T", "\\o/",
  "(\u00AC_\u00AC)", "\u00AC_\u00AC", "(\u2022\u203F\u2022)", "(\u25D5\u203F\u25D5)", "(\u00B0\u25A1\u00B0)", "\u253B\u2501\u253B",
];

/** Characters that only occur in Japanese/Indian style text faces, e.g. ಠ_ಠ, ʕ•ᴥ•ʔ, (╯°□°）╯︵ ┻━┻, ¯\\_(ツ)_/¯. */
const FACE_CHARS = /[\u0CA0\u0CA5\u0298\u0296\u0295\u0294\u25D5\u25D4\u203F\u1D17\u1D25\u256F\u2570\u253B\u30C4]/u;

const NOSES = new Set(["-", "~", "^", "o", "O", "\u2010", "\u2011", "\u2013"]);
const SINGLE_MOUTHS = new Set(["P", "p", "/", "\\", "|", "O", "o", "*", "3", "v", "V", ">", "<", "]", "["]);
/** Only after ":" or ";" (not "=", so "y =x" in a formula stays fine). */
const COLON_MOUTHS = new Set(["@", "x", "X", "s", "S", "$", "c", "C", "b", "d"]);

function isTimeOrRatio(msg: string, colon: number): boolean {
  return /\d$/u.test(msg.slice(0, colon)) && /^\d/u.test(msg.slice(colon + 1));
}

/** :/ in a URL or path (http://, C:/Users, file://). */
function isUrlOrPath(msg: string, colon: number): boolean {
  const after = msg.slice(colon + 1);
  if (after.startsWith("//")) return true;
  // C:/Users — not a lone ":/" at the end of a sentence.
  if (after.startsWith("/") && /^[A-Za-z0-9._~-]/.test(after.slice(1))) return true;
  const before = msg.slice(0, colon).toLowerCase();
  return /(?:^|[^a-z0-9])(?:https?|ftp|file|mailto|ws|wss)$/.test(before);
}

/** "8) Gå i skole" / "enten A) 14 eller B) 15" is a list marker, "(i alt 8)" closes a parenthesis: neither is sunglasses. */
function isListOrParen(msg: string, start: number, end: number): boolean {
  const token = msg.slice(start, end);
  if (!/^[8B]-?\)$/.test(token)) return false;
  if (/^[ \t]+[\p{L}\p{N}]/u.test(msg.slice(end))) return true;
  const before = msg.slice(0, start);
  return (before.match(/\(/g)?.length ?? 0) > (before.match(/\)/g)?.length ?? 0);
}

function takeMouths(msg: string, start: number, repeatable: string): number {
  if (start >= msg.length) return -1;
  const raw = msg[start];
  const mouth = raw === "\uFF09" ? ")" : raw === "\uFF08" ? "(" : raw;
  if (mouth !== repeatable) return -1;
  let n = start + 1;
  while (n < msg.length) {
    const c = msg[n] === "\uFF09" ? ")" : msg[n] === "\uFF08" ? "(" : msg[n];
    if (c !== mouth) break;
    n++;
  }
  return n;
}

function mouthEnd(msg: string, eyes: number, mouthStart: number): number {
  if (mouthStart >= msg.length) return -1;
  const raw = msg[mouthStart];
  const mouth = raw === "\uFF09" ? ")" : raw === "\uFF08" ? "(" : raw;
  if (mouth === ")" || mouth === "(" || mouth === "D") return takeMouths(msg, mouthStart, mouth);
  if (SINGLE_MOUTHS.has(mouth)) {
    if ((mouth === "/" || mouth === "\\") && isUrlOrPath(msg, eyes)) return -1;
    return mouthStart + 1;
  }
  if (COLON_MOUTHS.has(mouth) && (msg[eyes] === ":" || msg[eyes] === ";" || msg[eyes] === "\uFF1A" || msg[eyes] === "\uFF1B")) return mouthStart + 1;
  return -1;
}

function matchWestern(msg: string, i: number): number {
  const eyes = msg[i];
  if (eyes !== ":" && eyes !== ";" && eyes !== "=" && eyes !== "\uFF1A" && eyes !== "\uFF1B") return -1;
  if (isTimeOrRatio(msg, i)) return -1;
  let k = i + 1;
  if (msg[k] === "'") k++;
  const afterNose = NOSES.has(msg[k] ?? "") ? k + 1 : k;
  const longer = mouthEnd(msg, i, afterNose);
  if (longer > afterNose && isBoundary(msg, longer, "after")) return longer;
  if (afterNose !== k) {
    const shorter = mouthEnd(msg, i, k);
    if (shorter > k && isBoundary(msg, shorter, "after")) return shorter;
  }
  return -1;
}

/** ": )" / ":- )" / ": (" with a space typed between the eyes and the mouth to dodge the filter. ": D"/": P" are NOT matched ("Karakter: D"). */
function matchSpaced(msg: string, i: number): number {
  const eyes = msg[i];
  if (eyes !== ":" && eyes !== ";" && eyes !== "=") return -1;
  if (isTimeOrRatio(msg, i)) return -1;
  let k = i + 1;
  if (NOSES.has(msg[k] ?? "")) k++;
  const sp = k;
  while (msg[k] === " " || msg[k] === "\t") k++;
  if (k === sp || k - sp > 2) return -1;
  const mouth = msg[k];
  if (mouth !== ")" && mouth !== "(") return -1;
  const end = takeMouths(msg, k, mouth);
  if (end < 0 || !isBoundary(msg, end, "after")) return -1;
  // "Navn: (ukendt)" / "Pris: (ca. 200)" keep an opening parenthesis: a spaced sad face must end the sentence.
  if (mouth === "(" && !/^\s*$|^[\s]*[.!?,]|^[ \t]*\n/.test(msg.slice(end))) return -1;
  return end;
}

function matchSunglasses(msg: string, i: number): number {
  if (msg[i] !== "8" && msg[i] !== "B") return -1;
  let k = i + 1;
  if (NOSES.has(msg[k] ?? "")) k++;
  if (msg[k] !== ")" && msg[k] !== "D") return -1;
  const end = k + 1;
  if (isListOrParen(msg, i, end)) return -1;
  return end;
}

function matchXD(msg: string, i: number): number {
  if (msg[i] !== "x" && msg[i] !== "X") return -1;
  if (msg[i + 1] !== "D" && msg[i + 1] !== "d") return -1;
  let k = i + 2;
  while (msg[k] === "D" || msg[k] === "d") k++;
  return k;
}

function matchHeart(msg: string, i: number): number {
  if (msg[i] !== "<") return -1;
  let k = i + 1;
  if (msg[k] === "/") k++;
  if (msg[k] !== "3") return -1;
  while (msg[k] === "3") k++;
  return /^\d|^\.\d/.test(msg.slice(k)) ? -1 : k;
}

function matchReversed(msg: string, i: number): number {
  const open = msg[i] === "(" || msg[i] === "\uFF08";
  const close = msg[i] === ")" || msg[i] === "\uFF09";
  if (!open && !close) return -1;
  const kind = open ? "(" : ")";
  let k = i + 1;
  while (k < msg.length) {
    const c = msg[k] === "\uFF09" ? ")" : msg[k] === "\uFF08" ? "(" : msg[k];
    if (c !== kind) break;
    k++;
  }
  if (NOSES.has(msg[k] ?? "")) k++;
  const eyes = msg[k];
  if (open ? eyes !== ":" && eyes !== "\uFF1A" && eyes !== ";" && eyes !== "=" : eyes !== ":" && eyes !== "\uFF1A") return -1;
  // "(osv.): tekst" and "(se bilag): tekst" are ordinary prose; a reversed sad face must end the sentence.
  if (close && /^\s*\S/.test(msg.slice(k + 1)) && !/^\s*[.!?,]/.test(msg.slice(k + 1)) && !/^[ \t]*\n/.test(msg.slice(k + 1))) return -1;
  return k + 1;
}

/** Same text with invisible characters removed and full-width ASCII folded, so ":\u200B)" and "：）" cannot slip through. */
function squash(msg: string): string {
  return msg.replace(/[\p{Cf}\u00AD]/gu, "").replace(/[\uFF01-\uFF5E]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xFEE0));
}

/**
 * First text emoticon in the message (the exact characters), or null.
 * Deterministic, no model. Known faces are blocked; times, scores, URLs,
 * list markers and ordinary punctuation in sentences are left alone.
 */
export function findEmoticon(raw: string): string | null {
  if (!raw) return null;
  const msg = squash(raw);
  let start = -1, end = -1;
  const consider = (s: number, e: number) => {
    if (s < 0 || e <= s) return;
    if (!isBoundary(msg, s, "before") || !isBoundary(msg, e, "after")) return;
    if (start < 0 || s < start || (s === start && e > end)) { start = s; end = e; }
  };
  for (const face of KAOMJI) {
    let from = 0;
    while (from <= msg.length - face.length) {
      const at = msg.indexOf(face, from);
      if (at < 0) break;
      consider(at, at + face.length);
      from = at + 1;
    }
  }
  const odd = msg.search(FACE_CHARS);
  if (odd >= 0 && (start < 0 || odd < start)) {
    // The whole whitespace-delimited token around the odd character, e.g. "ಠ_ಠ" or "(ツ)", without trailing sentence punctuation.
    let a = odd, b = odd + 1;
    while (a > 0 && !/\s/u.test(msg[a - 1]) && odd - a < 12) a--;
    while (b < msg.length && !/\s/u.test(msg[b]) && b - odd < 12) b++;
    start = a; end = b;
    while (end > odd + 1 && /[.,;!?]/.test(msg[end - 1])) end--;
  }
  for (let i = 0; i < msg.length; i++) {
    if (!isBoundary(msg, i, "before")) continue;
    for (const e of [matchHeart(msg, i), matchSunglasses(msg, i), matchXD(msg, i), matchReversed(msg, i), matchWestern(msg, i), matchSpaced(msg, i)]) {
      if (e > i) consider(i, e);
    }
  }
  return start >= 0 ? msg.slice(start, end) : null;
}

export const hasEmoticon = (msg: string) => findEmoticon(msg) !== null;

// ---------------------------------------------------------------------------
// Smiley WORDS (da + en): the sender writes the smiley as words instead of drawing it.
//
// Blocked (token-based, case/diacritic-insensitive, so "SMILEY!" and "Smiley-ansigt" hit):
//  1. The words themselves, with stem match: smiley*, smilie*, emoji*, emoticon*, emotikon*, kaomoji.
//     "glad smiley", "sur smiley", "hjerte-emoji", "thumbs up emoji" are all caught by these words.
//     Talking ABOUT smileys is blocked too (fail strict): the rule is "no smileys in any form".
//  2. Emoji names that no one writes in ordinary prose: "face with tears of joy", "slightly smiling face", "uwu" ...
//  3. A reaction written as a stage direction, only inside asterisks/colons: "*smiler*", "*griner*", ":heart:", ":joy:".
//  4. Typing the face out in words: "kolon parentes", "colon dash bracket", "kolon bindestreg stort d".
//  5. Letters spread out to dodge the list: "s m i l e y", "e.m.o.j.i".
//
// Deliberately NOT blocked: ordinary words in ordinary sentences ("hun griner af det", "jeg smiler til ham",
// "blinker til venstre", "kolon" alone, "hjerte"/"hjertelig hilsen"), laughter words (haha, lol, lmao) and
// "tommelfinger op". The model prompt handles new stand-ins (see SYSTEM_PROMPT).
// ---------------------------------------------------------------------------

/** Entries ending in "*" are stems. Everything is matched as whole tokens after fold(). */
const SMILEY_WORDS = [
  "smiley*", "smilie*", "smilly*", "emoji*", "emotikon*", "emoticon*", "kaomoji", "uwu",
  // Emoji names that no one writes in ordinary prose. Plain "smilende ansigt" / "smiling face" / "sad face" are
  // ordinary sentences ("hun havde et smilende ansigt") and are left to the model instead.
  "ansigt med glædestårer", "face with tears of joy", "slightly smiling face", "smiling face with", "grinning face with", "upside down face",
];

/** Reaction words that count as a smiley when written as a stage direction: *smiler*, *griner*, ... */
const STAGE_WORDS = new Set([
  "smiler", "smil", "smile", "smiles", "smiling", "griner", "grin", "grins", "grinning", "blinker", "blink", "wink", "winks", "winking",
  "ler", "laughs", "laughing", "græder", "cries", "crying", "sukker", "sighs", "kram", "kramme", "hug", "hugs", "kys", "kiss", "kisses",
  "blusher", "blushes", "rødmer", "hjerte", "heart", "hearts", "tommelfinger op", "thumbs up", "tommel op", "klapper", "applause", "clap",
  "himler med øjnene", "ruller med øjnene", "rolls eyes", "eye roll", "shrug", "trækker på skuldrene", "facepalm", "face palm",
].map((w) => fold(w)));
/** :shortcode: style emoji names (Slack/Discord). */
const SHORTCODES = new Set([
  "smile", "smiley", "smiley_face", "grin", "grinning", "joy", "laughing", "wink", "heart", "hearts", "heart_eyes", "sob", "cry", "angry", "rage",
  "thumbsup", "thumbsdown", "+1", "-1", "pray", "clap", "fire", "tada", "sunglasses", "blush", "kissing_heart", "rofl", "sweat_smile", "thinking",
  "upside_down_face", "slightly_smiling_face", "slightly_frowning_face", "smirk", "neutral_face", "unamused", "roll_eyes", "face_palm", "facepalm", "shrug",
]);
/** Typed-out faces: kolon + (filler) + parentes ... */
const COLON_WORDS = new Set(["kolon", "semikolon", "colon", "semicolon"]);
const COLON_FILLERS = new Set(["og", "and", "bindestreg", "streg", "dash", "hyphen", "minus", "stor", "stort", "capital", "big", "lille", "small", "med", "with", "a", "en", "et", "naese", "nose", "naeseh"]);
const COLON_MOUTH_WORDS = new Set(["parentes", "parantes", "parentesen", "paranthesis", "parenthesis", "parentheses", "bracket", "brackets", "d", "p"]);
const COLON_NEEDS_FILLER = new Set(["d", "p"]);

/** First smiley-word hit in the message (the exact words as written), or null. */
export function findSmileyWord(raw: string): string | null {
  if (!raw) return null;
  const msg = squash(raw);
  const toks = tokens(msg);
  // 1+2: word and phrase list.
  const list = findBlockedWord(msg, SMILEY_WORDS);
  if (list) return list;
  // 3a: *smiler*, *griner*, *tommelfinger op*  (underscores are NOT used: _word_ is ordinary emphasis).
  for (const m of msg.matchAll(/\*{1,2}([^*\n]{2,30}?)\*{1,2}/gu)) {
    const inner = tokens(m[1]).map((t) => t.n).join(" ");
    if (STAGE_WORDS.has(inner)) return m[0];
  }
  // 3b: :joy: :heart: :+1:
  for (const m of msg.matchAll(/(^|[^\p{L}\p{N}])(:[a-z][a-z0-9_]{1,24}:|:\+1:|:-1:)(?![\p{L}\p{N}])/giu)) {
    const code = m[2].slice(1, -1).toLowerCase();
    if (SHORTCODES.has(code) || /_face$|_eyes$/.test(code)) return m[2];
  }
  // 4: "kolon parentes", "colon dash bracket", "kolon bindestreg stort d"
  for (let i = 0; i < toks.length; i++) {
    if (!COLON_WORDS.has(toks[i].n)) continue;
    let j = i + 1, fillers = 0;
    while (j < toks.length && COLON_FILLERS.has(toks[j].n) && fillers < 3) { j++; fillers++; }
    const last = toks[j];
    if (!last || !COLON_MOUTH_WORDS.has(last.n)) continue;
    // Bare "d"/"p" only count after a filler like "stort": "kolon d" alone is too thin.
    if (COLON_NEEDS_FILLER.has(last.n) && fillers === 0) continue;
    return msg.slice(toks[i].start, last.end);
  }
  // 5: s m i l e y / e.m.o.j.i  (single letters in a row)
  for (let i = 0; i < toks.length; i++) {
    for (const target of ["smiley", "emoji"]) {
      let acc = "", j = i;
      while (j < toks.length && toks[j].n.length === 1 && acc.length < target.length) { acc += toks[j].n; j++; }
      if (acc === target) return msg.slice(toks[i].start, toks[j - 1].end);
    }
  }
  return null;
}

export type SmileyKind = "emoji" | "emoticon" | "word";
export interface SmileyHit { kind: SmileyKind; text: string }

/** Any smiley in any form: emoji character, text emoticon (":-)") or smiley words ("glad smiley"). Order: emoji, emoticon, word. */
export function findSmiley(msg: string): SmileyHit | null {
  const emoji = findEmoji(msg);
  if (emoji) return { kind: "emoji", text: emoji };
  const emo = findEmoticon(msg);
  if (emo) return { kind: "emoticon", text: emo };
  const word = findSmileyWord(msg);
  if (word) return { kind: "word", text: word };
  return null;
}

export function checkRules(msg: string, othersBlocked: string[], recentOwn: string[]): RuleHit | null {
  const w = findBlockedWord(msg, othersBlocked);
  if (w) return { rule: "blocked_word", word: w };
  const sm = findSmiley(msg);
  if (sm) return { rule: sm.kind === "emoji" ? "emoji" : sm.kind === "emoticon" ? "emoticon" : "smiley_word", word: sm.text };
  if (isShouting(msg)) return { rule: "caps" };
  if (isRepeat(msg, recentOwn)) return { rule: "repeat" };
  return null;
}

/** JSON body for a rule hit that is not a blocked word (shared by send-message and send-attachment).
 *  Smiley hits keep the legacy rule "emoji" (+ "word" for emoticons/words) so a cached older app still shows a sensible notice;
 *  newer apps read "kind" and "found" and show one sentence with the exact text. */
export function ruleResponse(hit: RuleHit): Record<string, unknown> {
  if (hit.rule === "emoji" || hit.rule === "emoticon" || hit.rule === "smiley_word") {
    const kind: SmileyKind = hit.rule === "emoji" ? "emoji" : hit.rule === "emoticon" ? "emoticon" : "word";
    const found = hit.word && !/^[\u{FE0F}\u{20E3}]$/u.test(hit.word) ? hit.word : "";
    return { status: "rule", rule: "emoji", ...(kind !== "emoji" && hit.word ? { word: hit.word } : {}), kind, ...(found ? { found } : {}) };
  }
  return { status: "rule", rule: hit.rule, ...(hit.word ? { word: hit.word } : {}) };
}
