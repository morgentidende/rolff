import { assertEquals } from "jsr:@std/assert@1";
import { attachmentMedia, blockedNoticeText, isExplanationPlaceholder, realSpans } from "../../apps/web/src/blockedCopy.ts";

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
