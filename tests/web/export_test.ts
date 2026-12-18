import { csvCell, findHits } from "../../apps/web/src/exportUtil.ts";
const eq = (a: unknown, b: unknown) => { if (JSON.stringify(a) !== JSON.stringify(b)) throw new Error(`${JSON.stringify(a)} != ${JSON.stringify(b)}`); };
Deno.test("CSV: formelinjektion neutraliseres", () => {
  eq(csvCell("=HYPERLINK(\"x\")"), `"'=HYPERLINK(""x"")"`);
  for (const p of ["+1", "-2", "@SUM(A1)", "\tx", "\rx"]) eq(csvCell(p).startsWith(`"'`), true);
  eq(csvCell("Hej, \"du\""), `"Hej, ""du"""`);
});
Deno.test("Søgning finder kun hits i synlige beskeder", () => {
  eq(findHits(["Hent kl 16", "ok", "HENT tasken"], "hent"), [0, 2]);
  eq(findHits(["a"], "  "), []);
});
import { myDataLines, myDataPdf } from "../../apps/web/src/exportUtil.ts";
Deno.test("Mine data: én PDF, ikke en ZIP", () => {
  const data = { account: { email: "me@x.test" }, conversations: [{ conversation_id: "c", last_at: null, members: [], messages: [{ sender: "me@x.test", text: "hej", sent_at: "2026-01-01T00:00:00Z", held: false, blocked: false }] }], feedback: [] };
  const pdf = myDataPdf(data, false);
  eq([pdf[0], pdf[1], pdf[2], pdf[3], pdf[4]], [0x25, 0x50, 0x44, 0x46, 0x2d]); // "%PDF-"
  const all = new TextDecoder("latin1").decode(pdf);
  eq(all.includes("%%EOF"), true);
  eq(all.includes("me@x.test"), true);
  eq(all.includes("Account"), true);
});
Deno.test("Mine data: danske bogstaver overlever som WinAnsi-bytes", () => {
  const pdf = myDataPdf({ account: { email: "me@x.test" }, feedback: [{ created_at: "2026-01-01T00:00:00Z", text: "Grækenland å æ ø" }] }, true);
  eq(Array.from(pdf).includes(0xe6), true); // æ
  eq(new TextDecoder("latin1").decode(pdf).includes("Konto"), true);
});
Deno.test("Mine data: læsbare linjer uden rå feltnavne", () => {
  const text = myDataLines({ account: { email: "me@x.test" }, conversations: [], feedback: [] }, true).map((l) => l.text).join("\n");
  eq(text.includes("Konto"), true);
  eq(text.includes("created_at"), false);
  eq(text.includes("category"), false);
});
Deno.test("Mine data: langt indhold giver flere sider", () => {
  const many = { account: { email: "me@x.test" }, conversations: Array.from({ length: 40 }, (_, i) => ({ conversation_id: "c" + i, last_at: null, members: [], messages: [{ sender: "me@x.test", text: "En længere beskedlinje nummer " + i, sent_at: "2026-01-01T00:00:00Z", held: false, blocked: false }] })) };
  const all = new TextDecoder("latin1").decode(myDataPdf(many, false));
  eq((all.match(/\/Type \/Page\b/g) || []).length > 1, true);
});
