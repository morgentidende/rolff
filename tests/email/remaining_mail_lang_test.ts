// Password reset, e-mail change, inactivity warning and export receipt follow da/en (default da).
// Templates only; no mail is sent and no provider is called.
import { assert, assertEquals } from "jsr:@std/assert@1";
Deno.env.set("APP_URL", "https://example.test/");
import {
  accountTranscriptMail, emailChangeMail, exportMail, exportNoticeMail, inactivityMail, mailLang, preferLang, recoveryMail, storedLang, storedLangIfSet,
} from "../../supabase/functions/_shared/email.ts";

Deno.test("preferLang: first explicit da|en wins, else da", () => {
  assertEquals(preferLang("en", "da"), "en");
  assertEquals(preferLang(undefined, "en"), "en");
  assertEquals(preferLang("fr", null, "da"), "da");
  assertEquals(preferLang(), "da");
  assertEquals(mailLang("en"), "en");
});

Deno.test("storedLang: uses locale_of / locale_for_email and falls back to da", async () => {
  const rpc = async (name: string, args: Record<string, unknown>) => {
    if (name === "locale_of" && args.p_uid === "u-en") return { data: "en" };
    if (name === "locale_for_email" && args.p_email === "a@x.test") return { data: "en" };
    if (name === "locale_of" && args.p_uid === "boom") throw new Error("missing");
    return { data: null };
  };
  assertEquals(await storedLang(rpc, { uid: "u-en" }), "en");
  assertEquals(await storedLang(rpc, { email: "a@x.test" }), "en");
  assertEquals(await storedLang(rpc, { email: "nobody@x.test" }), "da");
  assertEquals(await storedLang(rpc, { uid: "boom" }), "da");
  assertEquals(await storedLang(rpc, {}), "da");
  assertEquals(await storedLangIfSet(rpc, { uid: "u-en" }), "en");
  assertEquals(await storedLangIfSet(rpc, { email: "a@x.test" }), "en");
  assertEquals(await storedLangIfSet(rpc, { email: "nobody@x.test" }), null);
  assertEquals(await storedLangIfSet(rpc, { uid: "boom" }), null);
  assertEquals(await storedLangIfSet(rpc, {}), null);
});

const link = "https://example.test/?auth=recovery&th=ab";
const exportArgs = { exporterEmail: "a@x.test", toSelf: true, verifyUrl: "https://example.test/tjek.html?k=1", code: "ABCD-EF01", exportId: "eeeeeeee-0000-4000-8000-000000000001", scope: "Hele samtalen", count: 4, pages: 2 };

function assertEn(m: { subject: string; html: string; text: string }, subj: string) {
  assertEquals(m.subject, subj);
  assert(m.html.startsWith('<!doctype html><html lang="en">'), m.html.slice(0, 80));
  assert(m.html.includes("Hi,") && !m.html.includes("Hej,"));
  assert(m.html.includes("This is a test version of Rolff"));
  assert(!/Nulstil|adgangskode|udskrift|inaktivitet|Bekræft|slettes snart|Log ind/.test(m.html.replace(/<em>.*?<\/em>|<strong>Testversion\.<\/strong>[^<]*/gs, "")), m.subject);
}

Deno.test("English: recovery, e-mail change, inactivity and export receipts", () => {
  assertEn(recoveryMail({ link, lang: "en" }), "Reset your Rolff password");
  assert(recoveryMail({ link, lang: "en" }).text.includes(link));
  const recEn = recoveryMail({ link, lang: "en" });
  assert(recEn.html.includes("The link works once and expires in 1 hour."));
  assert(recEn.text.includes("expires in 1 hour"));
  assert(!recEn.html.includes("expires shortly") && !recEn.text.includes("expires shortly"));
  assertEn(emailChangeMail({ link: "", current: true, newEmail: "n@x.test", lang: "en" }), "Your e-mail in Rolff is about to be changed");
  assert(!emailChangeMail({ link: "", current: true, newEmail: "<x>@y.dk", lang: "en" }).html.includes("<x>"));
  const confirm = emailChangeMail({ link, current: false, newEmail: "n@x.test", lang: "en" });
  assertEn(confirm, "Confirm your new e-mail in Rolff");
  assert(confirm.text.includes(link) && confirm.html.includes("Confirm"));
  assertEn(inactivityMail({ link: "https://example.test/", lang: "en" }), "Your Rolff account will be deleted soon due to inactivity");
  assert(inactivityMail({ link: "https://example.test/", lang: "en" }).text.includes("14 days"));
  const self = exportMail({ ...exportArgs, lang: "en", scope: "The whole conversation" });
  assertEn(self, "Your transcript of the conversation from Rolff");
  assert(self.html.includes("Check transcript") && self.html.includes("4 messages"));
  const other = exportMail({ ...exportArgs, toSelf: false, lang: "en", scope: "The whole conversation" });
  assertEn(other, "a@x.test has sent you a transcript of a conversation from Rolff");
  assertEn(exportNoticeMail({ recipient: "b@x.test", exportId: exportArgs.exportId, scope: "The whole conversation", count: 4, lang: "en" }), "Rolff: You have sent a transcript of a conversation");
  const pre = accountTranscriptMail({ conversations: 2, messages: 9, lang: "en" });
  assertEn(pre, "Your transcript of all your Rolff conversations");
  assert(pre.html.includes("2 conversations") && pre.html.includes("9 messages"));
  assert(pre.html.includes("Open the attachment to read or save your conversations."));
  assert(!pre.html.includes("HTML document") && !pre.text.includes("HTML document"));
  assert(!pre.html.includes("<script>") && !pre.text.includes("Hej,"));
});

Deno.test("Danish remains the default and matches explicit da", () => {
  for (const [da, en] of [
    [recoveryMail({ link }), recoveryMail({ link, lang: "da" })],
    [inactivityMail({ link: "https://x" }), inactivityMail({ link: "https://x", lang: "da" })],
    [emailChangeMail({ link, current: false, newEmail: "n@x.test" }), emailChangeMail({ link, current: false, newEmail: "n@x.test", lang: "da" })],
    [exportMail(exportArgs), exportMail({ ...exportArgs, lang: "da" })],
    [accountTranscriptMail({ conversations: 1, messages: 1 }), accountTranscriptMail({ conversations: 1, messages: 1, lang: "da" })],
  ] as const) assertEquals(JSON.stringify(da), JSON.stringify(en));
  const r = recoveryMail({ link });
  assert(r.html.startsWith('<!doctype html><html lang="da">'));
  assertEquals(r.subject, "Nulstil din adgangskode til Rolff");
  assert(r.html.includes("Linket virker én gang og udløber om 1 time."));
  assert(r.text.includes("udløber om 1 time"));
  assert(!r.html.includes("efter kort tid") && !r.text.includes("efter kort tid"));
  assert(inactivityMail({ link: "https://x" }).text.includes("14 dage"));
  assertEquals(exportMail(exportArgs).subject, "Din udskrift af samtalen fra Rolff");
  assertEquals(accountTranscriptMail({ conversations: 1, messages: 1 }).subject, "Din udskrift af alle dine samtaler i Rolff");
  const preDa = accountTranscriptMail({ conversations: 1, messages: 1 });
  assert(preDa.html.includes("Åbn vedhæftningen for at læse eller gemme dine samtaler."));
  assert(!preDa.html.includes("HTML-dokument"));
});

Deno.test("garbage lang falls back to Danish", () => {
  assertEquals(recoveryMail({ link, lang: "fr" as any }).subject, recoveryMail({ link }).subject);
  assertEquals(inactivityMail({ link: "https://x", lang: "EN" as any }).subject, inactivityMail({ link: "https://x" }).subject);
});
