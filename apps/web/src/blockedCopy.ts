export type Lang = "da" | "en";

export type HouseKind = "profanity" | "exclamation" | "both";
export type BlockMedia = "message" | "image" | "file";

const PLACEHOLDER = /et ord i beskeden|a word in the message/i;

/** True when a string is the stand-in the model was once told to use instead of a swear word. */
export function isExplanationPlaceholder(s: string): boolean {
  return PLACEHOLDER.test(s.trim());
}

/** Flagged words to show the sender, never the stand-in phrase. */
export function realSpans(spans: string[] | undefined): string[] {
  return (spans ?? []).map((s) => s.trim()).filter((s) => s && !isExplanationPlaceholder(s));
}

const MEDIA: Record<Lang, Record<BlockMedia, { lead: string; it: string }>> = {
  da: {
    message: { lead: "Beskeden blev ikke sendt", it: "den" },
    image: { lead: "Billedet blev ikke sendt", it: "det" },
    file: { lead: "Filen blev ikke sendt", it: "den" },
  },
  en: {
    message: { lead: "The message was not sent", it: "it" },
    image: { lead: "The image was not sent", it: "it" },
    file: { lead: "The file was not sent", it: "it" },
  },
};

/** Short "because …" tails (Danish is written after "fordi den/det "). */
const CAUSE: Record<string, { da: string; en: string }> = {
  profanity: { da: "indeholder et bandeord", en: "contains a swear word" },
  exclamation: { da: "indeholder udråbstegn", en: "contains exclamation marks" },
  both: { da: "indeholder et bandeord og udråbstegn", en: "contains a swear word and exclamation marks" },
  smiley: { da: "indeholder en smiley", en: "contains a smiley" },
  emoji: { da: "indeholder en emoji", en: "contains an emoji" },
  inappropriate_image: { da: "kan opfattes som upassende", en: "may come across as inappropriate" },
  controlling_demand: { da: "kan unødigt provokere til vrede", en: "may provoke anger unnecessarily" },
  personal_attack: { da: "indeholder et personangreb", en: "contains a personal attack" },
  sarcasm_or_irony: { da: "er sarkastisk på en sårende måde", en: "is sarcastic in a hurtful way" },
  humiliation_mockery: { da: "er nedgørende", en: "is degrading" },
  threat_intimidation: { da: "kan opfattes som en trussel", en: "may come across as a threat" },
  emotional_blackmail: { da: "lægger pres", en: "puts on pressure" },
  false_politeness: { da: "er falsk høflig", en: "is falsely polite" },
  slur_discrimination: { da: "er diskriminerende", en: "is discriminatory" },
  other_harmful: { da: "kan opfattes som sårende eller aggressiv", en: "may come across as hurtful or aggressive" },
};

function causeKey(house: HouseKind | undefined, reason: string | undefined, explanation: string | undefined): string {
  if (house === "profanity" || house === "exclamation" || house === "both") return house;
  if (reason === "smiley" || reason === "emoji") return reason;
  const exp = explanation ?? "";
  if (isExplanationPlaceholder(exp) || /\bbandeord\b|\bswear words?\b/i.test(exp)) {
    if (/\btrussel|\bthreat/i.test(exp) && !/\bbandeord\b|\bswear words?\b/i.test(exp)) return "threat_intimidation";
    return "profanity";
  }
  if (reason && (reason in CAUSE || reason === "uncertain")) return reason;
  return "other_harmful";
}

function becauseClause(lang: Lang, it: string, key: string): string {
  if (key === "uncertain") {
    return lang === "da"
      ? `fordi Rolff er i tvivl om, hvordan ${it} vil blive opfattet`
      : "because Rolff is unsure how it will come across";
  }
  const cause = (CAUSE[key] ?? CAUSE.other_harmful)[lang];
  return lang === "da" ? `fordi ${it} ${cause}` : `because it ${cause}`;
}

function quoted(words: string[]): string {
  return words.map((w) => `“${w}”`).join(", ");
}

/** One plain sentence for the orange "not sent" box (da+en). Never shows the placeholder. */
export function blockedNoticeText(opts: {
  lang: Lang;
  media: BlockMedia;
  house?: HouseKind;
  reason?: string;
  spans?: string[];
  suggestion?: string;
  explanation?: string;
  /** Include "Prøv fx: …" when there is a suggestion (use on flat attachment notices). */
  includeTry?: boolean;
}): string {
  const lang = opts.lang;
  const { lead, it } = MEDIA[lang][opts.media];
  const key = causeKey(opts.house, opts.reason, opts.explanation);
  const spans = realSpans(opts.spans);
  const suggestion = (opts.suggestion ?? "").trim();
  let text = lang === "da" ? `${lead}, ${becauseClause(lang, it, key)}` : `${lead} ${becauseClause(lang, it, key)}`;
  if (spans.length) text += `: ${quoted(spans)}`;
  text += ".";
  if (opts.includeTry && suggestion) {
    text += lang === "da" ? ` Prøv fx: “${suggestion}”.` : ` Try for example: “${suggestion}”.`;
  }
  return text;
}

/** Image vs PDF/other for an attachment the user just chose. */
export function attachmentMedia(file: { type?: string } | null | undefined): BlockMedia {
  return file?.type?.startsWith("image/") ? "image" : "file";
}

/** What a server "rule" reply says was found: kind "emoji" | "emoticon" | "word" plus the exact text. Anything else -> null (caps, repeat). */
export function smileyBlock(d: { rule?: unknown; kind?: unknown; found?: unknown; word?: unknown } | null | undefined): { reason: "smiley" | "emoji"; spans: string[] } | null {
  if (!d || d.rule !== "emoji") return null;
  const found = typeof d.found === "string" && d.found.trim() ? d.found.trim().slice(0, 40) : typeof d.word === "string" && d.word.trim() ? d.word.trim().slice(0, 40) : "";
  const emoji = d.kind === "emoji" || (d.kind === undefined && !found);
  return { reason: emoji ? "emoji" : "smiley", spans: found ? [found] : [] };
}
