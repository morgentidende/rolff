// Smileys in every form: emoji, text faces, smiley words (da+en). Synthetic text only; providers are mocked (no network, no model calls).
import { assert, assertEquals } from "jsr:@std/assert@1";
import { checkRules, findEmoji, findEmoticon, findSmiley, findSmileyWord, ruleResponse } from "../../supabase/functions/_shared/rules.ts";
import { moderate, REASON_CODES, SYSTEM_PROMPT, systemPromptForLang, validateResult, type ModerationProvider } from "../../supabase/functions/_shared/moderation.ts";
import { filePromptForLang } from "../../supabase/functions/_shared/attachments.ts";

const mock = (out: unknown): ModerationProvider & { calls: number } => {
  const p = { name: "fake", model: "fake", calls: 0, moderate: () => { p.calls++; return Promise.resolve(JSON.stringify(out)); } };
  return p;
};
const ALLOW = { decision: "allow", reason_code: "none", spans: [], suggestion: "", explanation: "" };

const hit = (msg: string, text: string, kind?: string) => {
  const h = findSmiley(msg);
  if (!h || h.text !== text || (kind && h.kind !== kind)) throw new Error(`${JSON.stringify(msg)} => ${JSON.stringify(h)}, expected ${JSON.stringify(text)} ${kind ?? ""}`);
};
const clean = (msg: string) => {
  const h = findSmiley(msg);
  if (h) throw new Error(`${JSON.stringify(msg)} unexpectedly matched ${JSON.stringify(h)}`);
};

// ---------- layer 1: text faces ----------
Deno.test("emoticons: repeated mouths and eyes, and the common faces", () => {
  for (const [m, t] of [
    [":-)", ":-)"], [":)))))", ":)))))"], [":-(((", ":-((("], [";-)", ";-)"], [":D", ":D"], [":DDD", ":DDD"], [":d", ":d"], [":P", ":P"], [":'(", ":'("],
    ["xD", "xD"], ["xDD", "xDD"], ["XDDDD", "XDDDD"], ["<3", "<3"], ["<33", "<33"], ["<3333", "<3333"], ["</3", "</3"], ["^^", "^^"], ["^_^", "^_^"], ["^.^", "^.^"],
    [":o", ":o"], ["=)", "=)"], [":@", ":@"], [":x", ":x"], [":S", ":S"], [":$", ":$"], [":c", ":c"], [">.<", ">.<"], ["(:", "(:"], ["(;", "(;"], ["(=", "(="], [":3", ":3"],
    ["\\o/", "\\o/"], ["*_*", "*_*"], ["@_@", "@_@"], ["=_=", "=_="], ["ಠ_ಠ", "ಠ_ಠ"], ["(ツ)", "(ツ)"], ["¯\\_(ツ)_/¯", "¯\\_(ツ)_/¯"],
  ] as [string, string][]) hit(m, t, "emoticon");
});

Deno.test("emoticons: spaced out to dodge the filter", () => {
  hit("Fint : )", ": )", "emoticon");
  hit("Fint :- )", ":- )", "emoticon");
  hit("Fint ;  )", ";  )", "emoticon");
  hit("ærgerligt : (", ": (", "emoticon");
  hit("ærgerligt :-  (\nVi ses", ":-  (", "emoticon");
});

Deno.test("emoticons: invisible characters and full-width forms do not hide a face", () => {
  hit("hej :\u200B)", ":)", "emoticon");
  hit("hej :\u00AD-)", ":-)", "emoticon");
  hit("hej ：）", ":)", "emoticon");
  hit("hej ；－）", ";-)", "emoticon");
});

Deno.test("emoticons: in a sentence, at the end, on its own line", () => {
  hit("Det var en dejlig dag :-)", ":-)");
  hit("Det var en dejlig dag :-) Vi ses!", ":-)");
  hit("Tak\n:)\nHilsen Anna", ":)");
  hit("Se dokumentet (vedhæftet) :)", ":)");
});

Deno.test("emoticons: normal text is not a face (false positives)", () => {
  for (const m of [
    "Mødet er kl. 10:30", "Kl. 10:30:15", "Stillingen blev 2:1", "Forholdet er 3:2", "Se https://example.com/a:b og http://x.dk", "ftp://x.dk/y", "mailto:a@example.invalid", "C:/Users/dokument",
    "1) først 2) så 3) til sidst", "a) første b) anden", "enten A) 14 eller B) 15", "B) Vilkår\nC) Betaling", "8) Gå i skole", "(i alt 8) kr", "(se punkt B) nedenfor",
    "Navn: (ukendt)", "Pris: (ca. 200 kr)", "Karakter: D", "Svar: Ja", "Bemærk:Dette", "Re: Aftale", "Vigtigt:", "Tid :", "Hej :", "(osv.): tekst", "(se bilag): i morgen", "mødet (kl. 10): ok", "f(x):",
    "y =x", "x = 3", "sæt tiden til 3:2", "pris <30 kr", "under <3.5 procent", "test:c", "en note: )", "A > B", "5 < 7", "x_x", "tab -- 2^3", "e-mail: a@b.dk", "Har du  to  mellemrum?",
    "Jeg kommer. Ok?", "Hvad så (ja/nej)?", "xdata", "Maxdal", "UXD", "Dixi", "Det koster 3,5 kr.", "Telefon: +45 12 34 56 78", "Se side 3) nederst",
  ]) clean(m);
});

// ---------- layer 2: smiley words ----------
Deno.test("smiley words: the words themselves, da + en, any case and ending", () => {
  hit("glad smiley", "smiley", "word");
  hit("sur smiley", "smiley", "word");
  hit("Send en SMILEY!", "SMILEY", "word");
  hit("Jeg sender smileys", "smileys", "word");
  hit("en smileyer her", "smileyer", "word");
  hit("smiley-ansigt", "smiley", "word");
  hit("smilie", "smilie", "word");
  hit("emoji", "emoji", "word");
  hit("hjerte-emoji", "emoji", "word");
  hit("thumbs up emoji", "emoji", "word");
  hit("Emojis er ikke tilladt", "Emojis", "word");
  hit("emoticon", "emoticon", "word");
  hit("emotikoner", "emotikoner", "word");
  hit("uwu", "uwu", "word");
  hit("face with tears of joy", "face with tears of joy", "word");
  hit("ansigt med glædestårer", "ansigt med glædestårer", "word");
  hit("slightly smiling face", "slightly smiling face", "word");
  hit(":slightly_smiling_face:", "slightly_smiling_face", "word");
});

Deno.test("smiley words: spread letters and invisible characters", () => {
  hit("s m i l e y", "s m i l e y", "word");
  hit("e.m.o.j.i", "e.m.o.j.i", "word");
  hit("S-M-I-L-E-Y", "S-M-I-L-E-Y", "word");
  hit("smi\u200Bley", "smiley", "word");
  hit("emo\u00ADji", "emoji", "word");
});

Deno.test("smiley words: stage directions and shortcodes", () => {
  hit("*griner*", "*griner*", "word");
  hit("Nå ja *smiler* ses i morgen", "*smiler*", "word");
  hit("**blinker**", "**blinker**", "word");
  hit("*Tommelfinger op*", "*Tommelfinger op*", "word");
  hit("*ruller med øjnene*", "*ruller med øjnene*", "word");
  hit("*rolls eyes*", "*rolls eyes*", "word");
  hit("fint :joy:", ":joy:", "word");
  hit("ok :+1:", ":+1:", "word");
  hit(":heart:", ":heart:", "word");
  hit(":slightly_frowning_face:", ":slightly_frowning_face:", "word");
  hit("*kram*", "*kram*", "word");
  hit(":custom_face:", ":custom_face:", "word");
});

Deno.test("smiley words: a face written out in words", () => {
  hit("kolon parentes", "kolon parentes", "word");
  hit("kolon og parentes", "kolon og parentes", "word");
  hit("semikolon bindestreg parentes", "semikolon bindestreg parentes", "word");
  hit("colon dash bracket", "colon dash bracket", "word");
  hit("colon parenthesis", "colon parenthesis", "word");
  hit("kolon bindestreg stort d", "kolon bindestreg stort d", "word");
  hit("colon capital D", "colon capital D", "word");
});

Deno.test("smiley words: ordinary language and deliberately allowed words are NOT blocked", () => {
  for (const m of [
    "Hun griner af hans vittighed", "Jeg smiler til ham hver dag", "Bilen blinker til venstre", "Jeg sender hjertelig hilsen", "Hun har et smilende ansigt",
    "I saw a sad face", "He was grinning at me", "Kolon er en del af tarmen", "Koloskopi er booket", "Semikolon bruges i sætninger", "Colon cancer screening",
    "Haha det var sjovt", "LOL", "lol ok", "lmao", "hehe", "Tommelfinger op til planen", "Thumbs up from me", "Vi ses til smil og kaffe", "Smil til kameraet",
    "Det var *vigtigt*", "Det var *meget* vigtigt", "Pris *inkl. moms*", "_griner_", "Se :00 og :30", "kl. 8:30: møde", "Hun er uden smil",
    "Mojito til festen", "Miley Cyrus synger", "ses miley", "e m oj i", "s mile y", "colon: se tarmen", "kolon d", "kolon p",
  ]) clean(m);
});

// ---------- all forms, order and shape ----------
Deno.test("findSmiley: emoji first, then text face, then smiley words", () => {
  assertEquals(findSmiley("Fint 🙂 :-) smiley"), { kind: "emoji", text: "🙂" });
  assertEquals(findSmiley("Fint :-) smiley"), { kind: "emoticon", text: ":-)" });
  assertEquals(findSmiley("Fint glad smiley"), { kind: "word", text: "smiley" });
  assertEquals(findSmiley("Kan du hente kl. 16:30 i stedet?"), null);
  assertEquals(findEmoji("ok 👍"), "👍");
  assertEquals(findEmoji("ok"), null);
  assertEquals(findSmileyWord(""), null);
  assertEquals(findEmoticon(""), null);
});

Deno.test("checkRules: smileys come after blocked words and before caps/repeat, with the exact text", () => {
  assertEquals(checkRules("PIS :-)", ["pis"], []), { rule: "blocked_word", word: "PIS" });
  assertEquals(checkRules("Fint 🙂", [], []), { rule: "emoji", word: "🙂" });
  assertEquals(checkRules("Fint :-)", [], []), { rule: "emoticon", word: ":-)" });
  assertEquals(checkRules("glad smiley", [], []), { rule: "smiley_word", word: "smiley" });
  assertEquals(checkRules("DET ER BARE SÅ DUMT SMILEY", [], []), { rule: "smiley_word", word: "SMILEY" });
  assertEquals(checkRules("Jeg kommer kl. 16.", [], ["Jeg kommer kl. 16."]), { rule: "repeat" });
  assertEquals(checkRules("Jeg kommer kl. 16.", [], []), null);
});

Deno.test("ruleResponse: smileys keep the legacy rule emoji (+ word) so an older cached app still shows a sensible notice, and add kind + found", () => {
  assertEquals(ruleResponse({ rule: "emoticon", word: ":-)" }), { status: "rule", rule: "emoji", word: ":-)", kind: "emoticon", found: ":-)" });
  assertEquals(ruleResponse({ rule: "smiley_word", word: "glad smiley" }), { status: "rule", rule: "emoji", word: "glad smiley", kind: "word", found: "glad smiley" });
  assertEquals(ruleResponse({ rule: "emoji", word: "🙂" }), { status: "rule", rule: "emoji", kind: "emoji", found: "🙂" });
  assertEquals(ruleResponse({ rule: "emoji", word: "\uFE0F" }), { status: "rule", rule: "emoji", kind: "emoji" });
  assertEquals(ruleResponse({ rule: "caps" }), { status: "rule", rule: "caps" });
  assertEquals(ruleResponse({ rule: "repeat" }), { status: "rule", rule: "repeat" });
});

// ---------- layer 3: model rule + safety net inside moderate() ----------
Deno.test("moderate(): a smiley is blocked before any model call, fail-strict, with the exact text as span", async () => {
  for (const [msg, span] of [["Det er fint :-)", ":-)"], ["glad smiley", "smiley"], ["ok 👍", "👍"]] as [string, string][]) {
    const p = mock(ALLOW);
    const r = await moderate(p, msg, []);
    assertEquals(p.calls, 0);
    assertEquals(r.decision, "block");
    assertEquals(r.reason_code, "smiley");
    assertEquals(r.spans, [span]);
    assertEquals(r.suggestion, "");
    assertEquals(r.source, "prefilter");
  }
});

Deno.test("moderate(): ordinary text still goes to the model (double check stays off)", async () => {
  const p = mock(ALLOW);
  const r = await moderate(p, "Kan du hente kl. 16:30 i stedet?", []);
  assertEquals(p.calls, 1);
  assertEquals(r.decision, "allow");
});

Deno.test("reason code smiley is a valid model verdict and cannot be used to allow", () => {
  assert((REASON_CODES as readonly string[]).includes("smiley"));
  const msg = "Det er fint *griner* ses";
  const r = validateResult({ decision: "block", reason_code: "smiley", spans: ["*griner*"], suggestion: "", explanation: "" }, msg);
  assertEquals(r.decision, "block");
  assertEquals(r.reason_code, "smiley");
  assertEquals(r.spans, ["*griner*"]);
});

Deno.test("prompt: the smiley rule is in the text prompt, the file prompt and both languages, and keeps ordinary words allowed", () => {
  for (const prompt of [SYSTEM_PROMPT, systemPromptForLang("da"), systemPromptForLang("en"), filePromptForLang("da"), filePromptForLang("en")]) {
    assert(prompt.includes('BLOCK with reason_code "smiley"'));
    assert(prompt.includes('"glad smiley"') && prompt.includes('"*griner*"') && prompt.includes('":-)"'));
    assert(prompt.includes('Do NOT block ordinary words used as normal language'));
    assert(prompt.includes("smiley|") || prompt.includes("|smiley"));
  }
  assert(filePromptForLang("da").includes("The smiley rule applies to the visible text and the caption"));
});
