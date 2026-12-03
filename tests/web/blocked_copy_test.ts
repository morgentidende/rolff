import { assertEquals } from "jsr:@std/assert@1";
import { attachmentMedia, blockedNoticeText, isExplanationPlaceholder, realSpans, smileyBlock } from "../../apps/web/src/blockedCopy.ts";

Deno.test("placeholder detection and real spans drop the stand-in", () => {
  assertEquals(isExplanationPlaceholder("et ord i beskeden"), true);
  assertEquals(isExplanationPlaceholder("a word in the message"), true);
  assertEquals(isExplanationPlaceholder('Udtrykket "et ord i beskeden" er et bandeord'), true);
  assertEquals(isExplanationPlaceholder("Lortebøger"), false);
  assertEquals(realSpans(["et ord i beskeden", "Lortebøger", "  ", "a word in the message"]), ["Lortebøger"]);
});

Deno.test("blocked image with leaked placeholder becomes a simple bandeord sentence", () => {
  const t = blockedNoticeText({
    lang: "da",
    media: "image",
    reason: "other_harmful",
    spans: ["Lortebøger"],
    suggestion: "Dårlige bøger",
    explanation: 'Udtrykket "et ord i beskeden" er et bandeord og kan virke groft for modtageren.',
    includeTry: true,
  });
  assertEquals(t, "Billedet blev ikke sendt, fordi det indeholder et bandeord: “Lortebøger”. Prøv fx: “Dårlige bøger”.");
});

Deno.test("blocked text house-rule and other reasons stay short in da and en", () => {
  assertEquals(
    blockedNoticeText({ lang: "da", media: "message", house: "profanity", reason: "other_harmful", spans: ["lort"], suggestion: "Sikke noget at fyre af" }),
    "Beskeden blev ikke sendt, fordi den indeholder et bandeord: “lort”.",
  );
  assertEquals(
    blockedNoticeText({ lang: "en", media: "message", house: "profanity", reason: "other_harmful", spans: ["shit"], suggestion: "What a day", includeTry: true }),
    "The message was not sent because it contains a swear word: “shit”. Try for example: “What a day”.",
  );
  assertEquals(
    blockedNoticeText({ lang: "da", media: "message", house: "exclamation", spans: ["!"] }),
    "Beskeden blev ikke sendt, fordi den indeholder udråbstegn: “!”.",
  );
  assertEquals(
    blockedNoticeText({ lang: "da", media: "message", reason: "personal_attack" }),
    "Beskeden blev ikke sendt, fordi den indeholder et personangreb.",
  );
  assertEquals(
    blockedNoticeText({ lang: "da", media: "message", reason: "uncertain", spans: ["skodbøger"] }),
    "Beskeden blev ikke sendt, fordi Rolff er i tvivl om, hvordan den vil blive opfattet: “skodbøger”.",
  );
  assertEquals(
    blockedNoticeText({ lang: "en", media: "file", reason: "controlling_demand", includeTry: true }),
    "The file was not sent because it may provoke anger unnecessarily.",
  );
});

Deno.test("attachmentMedia treats images as image and pdf as file", () => {
  assertEquals(attachmentMedia({ type: "image/png" }), "image");
  assertEquals(attachmentMedia({ type: "application/pdf" }), "file");
  assertEquals(attachmentMedia(null), "file");
});

Deno.test("smiley block: one sentence that shows the exact smiley, da and en, for message, image and file", () => {
  assertEquals(blockedNoticeText({ lang: "da", media: "message", reason: "smiley", spans: [":-)"] }), "Beskeden blev ikke sendt, fordi den indeholder en smiley: “:-)”.");
  assertEquals(blockedNoticeText({ lang: "en", media: "message", reason: "smiley", spans: [":-)"] }), "The message was not sent because it contains a smiley: “:-)”.");
  assertEquals(blockedNoticeText({ lang: "da", media: "message", reason: "smiley", spans: ["glad smiley"] }), "Beskeden blev ikke sendt, fordi den indeholder en smiley: “glad smiley”.");
  assertEquals(blockedNoticeText({ lang: "da", media: "message", reason: "emoji", spans: ["🙂"] }), "Beskeden blev ikke sendt, fordi den indeholder en emoji: “🙂”.");
  assertEquals(blockedNoticeText({ lang: "en", media: "message", reason: "emoji", spans: ["🙂"] }), "The message was not sent because it contains an emoji: “🙂”.");
  assertEquals(blockedNoticeText({ lang: "da", media: "image", reason: "smiley", spans: [":D"] }), "Billedet blev ikke sendt, fordi det indeholder en smiley: “:D”.");
  assertEquals(blockedNoticeText({ lang: "en", media: "file", reason: "smiley", spans: [] }), "The file was not sent because it contains a smiley.");
  // A model verdict "smiley" with an explanation never shows the explanation, only the same short sentence.
  assertEquals(blockedNoticeText({ lang: "da", media: "message", reason: "smiley", spans: ["*griner*"], explanation: "Teksten ligner en smiley." }), "Beskeden blev ikke sendt, fordi den indeholder en smiley: “*griner*”.");
});

Deno.test("smileyBlock reads the server rule reply (new and older shapes) and ignores caps/repeat", () => {
  assertEquals(smileyBlock({ rule: "emoji", kind: "emoticon", found: ":-)", word: ":-)" }), { reason: "smiley", spans: [":-)"] });
  assertEquals(smileyBlock({ rule: "emoji", kind: "word", found: "smiley", word: "smiley" }), { reason: "smiley", spans: ["smiley"] });
  assertEquals(smileyBlock({ rule: "emoji", kind: "emoji", found: "🙂" }), { reason: "emoji", spans: ["🙂"] });
  assertEquals(smileyBlock({ rule: "emoji", word: ":(" }), { reason: "smiley", spans: [":("] });
  assertEquals(smileyBlock({ rule: "emoji" }), { reason: "emoji", spans: [] });
  assertEquals(smileyBlock({ rule: "caps" }), null);
  assertEquals(smileyBlock({ rule: "repeat" }), null);
  assertEquals(smileyBlock(null), null);
});
