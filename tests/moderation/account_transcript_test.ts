// Pre-delete transcript + delete-account order. Mocks only: no real mail, auth or network.
import { assert, assertEquals } from "jsr:@std/assert@1";
Deno.env.set("APP_URL", "https://example.test/");
import { accountTranscriptMail } from "../../supabase/functions/_shared/email.ts";
import { buildTranscriptHtml, sendAccountTranscript } from "../../supabase/functions/_shared/accountTranscript.ts";
import { runDeleteAccount } from "../../supabase/functions/_shared/deleteAccount.ts";

Deno.test("transcript HTML escapes content, names conversations and skips empty ones", () => {
  const html = buildTranscriptHtml([
    {
      id: "c1",
      title: "Mor <b> & 'Bo'",
      participants: [{ email: "bo@example.test", alias: "Mor <b> & 'Bo'" }],
      messages: [
        { created_at: "2026-11-09T12:00:00Z", mine: true, body: "<script>alert(1)</script>" },
        { created_at: "2026-11-20T09:10:00Z", mine: false, sender_name: "Bo", body: "Hej", file_name: "skema.pdf" },
      ],
    },
    { id: "c2", title: "Tom", participants: [{ email: "tom@example.test" }], messages: [] },
  ], { generatedAt: "2026-11-28T19:49:00Z", lang: "da", exportedFor: "anna@example.test" });
  assert(html.includes("<html lang=\"da\">"));
  assert(html.includes("Udskrift af dine samtaler i Rolff"));
  assert(html.includes("Rolff</div></header>") || html.includes('aria-label="Rolff"'));
  assert(html.includes("<rect width=\"640\" height=\"640\""));
  assert(html.includes("Udskrevet for: "));
  assert(html.includes("anna@example.test"));
  assert(html.includes("1 samtale"));
  assert(html.includes("Mor &lt;b&gt; &amp; &#39;Bo&#39;"));
  assert(html.includes("bo@example.test"));
  assert(html.includes("&lt;script&gt;alert(1)&lt;/script&gt;"));
  assert(!html.includes("<script>"));
  assert(html.includes("Vedhæftet: skema.pdf"));
  assert(html.includes("Dig"));
  assert(!html.includes("Ingen beskeder."));
  assert(!html.includes(">Tom<") && !html.includes("Tom</h2>"));
  assert(html.includes("Udskrevet fra Rolff"));
  assert(html.includes("side ") && html.includes(" counter(page)"));
  assert(html.includes(".doc-footer{display:none}"));
  assert(html.includes("break-after:avoid"));
  assert(html.includes("Europe/Copenhagen") || html.includes("nov.") || html.includes("nov"));
});

Deno.test("transcript HTML English labels, date range and empty-state line", () => {
  const empty = buildTranscriptHtml([
    { id: "c2", title: "Empty", messages: [] },
  ], { generatedAt: "2026-11-28T19:49:00Z", lang: "en", exportedFor: "anna@example.test" });
  assert(empty.includes("<html lang=\"en\">"));
  assert(empty.includes("Transcript of your conversations in Rolff"));
  assert(empty.includes("Printed for: "));
  assert(empty.includes("You have no conversations with messages."));
  assert(!empty.includes("No messages."));
  assert(!empty.includes("Empty</h2>"));
  assert(empty.includes("Printed from Rolff"));

  const html = buildTranscriptHtml([
    {
      id: "c1",
      title: "Mette Holm",
      participants: [{ email: "mette.holm@example.test", alias: "Mette Holm" }],
      messages: [
        { created_at: "2026-11-09T12:00:00Z", mine: true, body: "Hello" },
        { created_at: "2026-11-20T09:10:00Z", mine: false, sender_name: "Mette Holm", body: "Hi" },
      ],
    },
  ], { generatedAt: "2026-11-28T19:49:00Z", lang: "en" });
  assert(html.includes("1 conversation"));
  assert(html.includes("You"));
  assert(html.includes("mette.holm@example.test"));
  assert(html.includes("Mette Holm"));
  assert(html.includes("page ") && html.includes("counter(pages)"));
});

Deno.test("sendAccountTranscript mails an HTML attachment and never puts message text in the body", async () => {
  const sent: any[] = [];
  const ok = await sendAccountTranscript({ email: "me@x.test", lang: "da" }, {
    listConversations: async () => ({
      data: [
        { id: "20000000-0000-4000-8000-000000000001", others: [{ email: "anden@x.test", alias: "Anden" }] },
        { id: "20000000-0000-4000-8000-000000000002", others: [{ email: "tom@x.test" }] },
      ],
      error: null,
    }),
    getMessages: async (conv) => ({
      data: conv.endsWith("0001") ? [{ created_at: "2026-11-09T12:00:00Z", mine: true, body: "HEMMELIG-TESTBESKED" }] : [],
      error: null,
    }),
    mail: async (to, m) => { sent.push({ to, ...m }); return true; },
  });
  assert(ok);
  assertEquals(sent.length, 1);
  assertEquals(sent[0].to, "me@x.test");
  assertEquals(sent[0].subject, "Din udskrift af alle dine samtaler i Rolff");
  assert(!sent[0].html.includes("HEMMELIG-TESTBESKED"));
  assert(!sent[0].text.includes("HEMMELIG-TESTBESKED"));
  assert(sent[0].html.includes("1 samtale") && !sent[0].html.includes("2 samtaler"));
  assert(sent[0].html.includes("Åbn vedhæftningen for at læse eller gemme dine samtaler."));
  assert(!sent[0].html.includes("HTML-dokument"));
  const a = sent[0].attachments[0];
  assertEquals(a.filename.startsWith("rolff-udskrift-"), true);
  assertEquals(a.content_type, "text/html");
  const file = atob(a.content_b64);
  assert(file.includes("HEMMELIG-TESTBESKED"));
  assert(file.includes("Anden"));
  assert(file.includes("Udskrevet for: "));
  assert(file.includes("me@x.test"));
  assert(!file.includes("tom@x.test"));
});

Deno.test("sendAccountTranscript fails closed when listing or mail fails", async () => {
  const failList = await sendAccountTranscript({ email: "me@x.test" }, {
    listConversations: async () => ({ data: null, error: { message: "boom" } }),
    getMessages: async () => ({ data: [], error: null }),
    mail: async () => true,
  });
  assertEquals(failList, false);
  const failMail = await sendAccountTranscript({ email: "me@x.test" }, {
    listConversations: async () => ({ data: [], error: null }),
    getMessages: async () => ({ data: [], error: null }),
    mail: async () => false,
  });
  assertEquals(failMail, false);
});

function deps(log: string[], opts: { pwOk?: boolean; mailOk?: boolean; purgeOk?: boolean; authOk?: boolean } = {}) {
  const pwOk = opts.pwOk ?? true, mailOk = opts.mailOk ?? true, purgeOk = opts.purgeOk ?? true, authOk = opts.authOk ?? true;
  return {
    getEmail: async () => "me@x.test",
    checkPassword: async (_e: string, pw: string) => { log.push("check"); return pwOk && pw === "hemmelig1"; },
    sendTranscript: async () => { log.push("mail"); return mailOk; },
    purge: async () => { log.push("purge"); return purgeOk; },
    deleteAuth: async () => { log.push("auth"); return authOk; },
  };
}

Deno.test("delete-account: transcript is sent before purge; mail failure aborts deletion", async () => {
  const okLog: string[] = [];
  const ok = await runDeleteAccount({ password: "hemmelig1", email_transcript: true, lang: "da" }, deps(okLog));
  assertEquals(ok, { status: 200, body: { data: { deleted: true, transcript_sent: true } } });
  assertEquals(okLog, ["check", "mail", "purge", "auth"]);

  const failLog: string[] = [];
  const fail = await runDeleteAccount({ password: "hemmelig1", email_transcript: true }, deps(failLog, { mailOk: false }));
  assertEquals(fail, { status: 502, body: { error: "export_failed" } });
  assertEquals(failLog, ["check", "mail"]);

  const skipLog: string[] = [];
  const skip = await runDeleteAccount({ password: "hemmelig1", email_transcript: false }, deps(skipLog));
  assertEquals(skip.status, 200);
  assertEquals(skip.body, { data: { deleted: true, transcript_sent: false } });
  assertEquals(skipLog, ["check", "purge", "auth"]);
});

Deno.test("delete-account: wrong password never mails or deletes; missing flag skips transcript", async () => {
  const log: string[] = [];
  const wrong = await runDeleteAccount({ password: "forkert", email_transcript: true }, deps(log, { pwOk: false }));
  assertEquals(wrong, { status: 403, body: { error: "wrong_password" } });
  assertEquals(log, ["check"]);
  const none: string[] = [];
  const plain = await runDeleteAccount({ password: "hemmelig1" }, deps(none));
  assertEquals(plain.status, 200);
  assertEquals(none, ["check", "purge", "auth"]);
});

Deno.test("accountTranscriptMail is bilingual and has no message content or provider names", () => {
  const da = accountTranscriptMail({ conversations: 2, messages: 5 });
  const en = accountTranscriptMail({ conversations: 2, messages: 5, lang: "en" });
  assertEquals(da.subject, "Din udskrift af alle dine samtaler i Rolff");
  assertEquals(en.subject, "Your transcript of all your Rolff conversations");
  assert(da.html.startsWith("<!doctype html><html lang=\"da\">"));
  assert(en.html.startsWith("<!doctype html><html lang=\"en\">"));
  assert(en.html.includes("Hi,") && !en.html.includes("Hej,"));
  assert(da.html.includes("Åbn vedhæftningen for at læse eller gemme dine samtaler. Beskedteksten står kun i vedhæftningen, ikke i denne mail."));
  assert(en.html.includes("Open the attachment to read or save your conversations. Message text is only in the attachment, not in this e-mail."));
  assert(da.text.includes("Åbn vedhæftningen for at læse eller gemme dine samtaler."));
  assert(en.text.includes("Open the attachment to read or save your conversations."));
  assert(!da.html.includes("HTML-dokument") && !en.html.includes("HTML document"));
  for (const m of [da, en]) {
    assert(!/OpenAI|GPT-|Anthropic|Gemini|Luna/i.test(m.html + m.text + m.subject));
    assert(m.html.includes("rolff-128.png"));
    assert(m.html.includes("testversion") || m.html.includes("test version") || m.html.includes("This is a test version") || m.html.includes("Dette er en testversion"));
  }
});
