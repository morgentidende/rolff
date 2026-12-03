import { assertEquals } from "jsr:@std/assert@1";
import { passwordPairState, passwordsMatch, pwText, toggleLabel } from "../../apps/web/src/pw.ts";
Deno.test("ens kodeord godkendes", () => assertEquals(passwordsMatch("hemmelig1", "hemmelig1"), true));
Deno.test("uens kodeord afvises", () => assertEquals(passwordsMatch("hemmelig1", "hemmelig2"), false));
Deno.test("tomme felter afvises", () => assertEquals(passwordsMatch("", ""), false));
Deno.test("forskel i store/små bogstaver afvises", () => assertEquals(passwordsMatch("Abc12345", "abc12345"), false));
Deno.test("øje-knappens label DA/EN", () => {
  assertEquals(toggleLabel("da", false), "Vis kodeord"); assertEquals(toggleLabel("da", true), "Skjul kodeord");
  assertEquals(toggleLabel("en", false), "Show password"); assertEquals(toggleLabel("en", true), "Hide password");
});
Deno.test("gentag-label og ens/uens-tekst på begge sprog", () => {
  assertEquals(pwText.da.repeat, "Gentag adgangskode");
  assertEquals(pwText.en.repeat, "Repeat password");
  assertEquals(pwText.da.match, "Koderne er ens");
  assertEquals(pwText.en.match, "Passwords match");
  assertEquals(pwText.da.mismatch, "Koderne er ikke ens");
  assertEquals(pwText.en.mismatch, "Passwords do not match");
});
Deno.test("live status: tom indtil gentag-feltet har tekst, uafhængig af visning", () => {
  assertEquals(passwordPairState("hemmelig1", ""), "empty");
  assertEquals(passwordPairState("hemmelig1", "hemmelig1"), "match");
  assertEquals(passwordPairState("hemmelig1", "hemmelig2"), "mismatch");
  assertEquals(passwordPairState("", "x"), "mismatch");
});

import {
  evaluatePasswordRules,
  isCommonPassword,
  passwordMeetsRules,
  passwordRuleText,
  passwordUsesEmail,
  PASSWORD_MIN_LENGTH,
} from "../../apps/web/src/pw.ts";

const states = (pw: string, email = "") =>
  Object.fromEntries(evaluatePasswordRules(pw, email).map((r) => [r.id, r.met]));

Deno.test("tomt felt: alle krav er umødte", () => {
  const s = states("");
  assertEquals(Object.values(s).every((m) => m === false), true);
  assertEquals(passwordMeetsRules(""), false);
});

Deno.test("gyldigt kodeord opfylder alle krav", () => {
  assertEquals(passwordMeetsRules("Solskov#42", "katrine@example.invalid"), true);
  const s = states("Solskov#42", "katrine@example.invalid");
  assertEquals(s, { length: true, upper: true, lower: true, digit: true, special: true, notEmail: true, notCommon: true });
});

Deno.test("delvist kodeord: længde og specialtegn kan mangle, mens bogstaver og tal er med", () => {
  const s = states("Abc1");
  assertEquals(s.length, false);
  assertEquals(s.upper, true);
  assertEquals(s.lower, true);
  assertEquals(s.digit, true);
  assertEquals(s.special, false);
  assertEquals(passwordMeetsRules("Abc1"), false);
});

Deno.test("danske bogstaver tæller som store og små", () => {
  const s = states("Æblekage1!");
  assertEquals(s.upper, true);
  assertEquals(s.lower, true);
  assertEquals(s.special, true);
  assertEquals(passwordMeetsRules("Æblekage1!"), true);
});

Deno.test("mindst 8 tegn", () => {
  assertEquals(PASSWORD_MIN_LENGTH, 8);
  assertEquals(states("Abcde1!").length, false);
  assertEquals(states("Abcdef1!").length, true);
});

Deno.test("kodeord må ikke være eller indeholde e-mailen", () => {
  assertEquals(passwordUsesEmail("katrine@example.invalid", "Katrine@example.invalid"), true);
  assertEquals(passwordUsesEmail("Katrine1!", "katrine@example.invalid"), true);
  assertEquals(passwordUsesEmail("Solskov#42", "katrine@example.invalid"), false);
  assertEquals(passwordUsesEmail("ny1A!bbb", "ny@example.invalid"), false, "local part under 3 characters is ignored");
  assertEquals(states("Katrine1!", "katrine@example.invalid").notEmail, false);
});

Deno.test("almindelige kodeord som 123456 afvises", () => {
  assertEquals(isCommonPassword("123456"), true);
  assertEquals(isCommonPassword("Password"), true);
  assertEquals(isCommonPassword("HEMMELIG1"), true);
  assertEquals(isCommonPassword("Solskov#42"), false);
  assertEquals(states("123456").notCommon, false);
  assertEquals(passwordMeetsRules("123456"), false);
});

Deno.test("tjekliste-tekst er på dansk og engelsk", () => {
  assertEquals(passwordRuleText.da.length, "Mindst 8 tegn");
  assertEquals(passwordRuleText.da.special, "Mindst ét specialtegn (fx ! ? #)");
  assertEquals(passwordRuleText.en.length, "At least 8 characters");
  assertEquals(passwordRuleText.en.special, "At least one special character (e.g. ! ? #)");
});
