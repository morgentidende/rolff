// Conversation-block UI: composer is replaced by a notice, and the front page shows a discreet icon.
// Wording must stay truthful: the server still lets the blocker send; only other members are refused.
function assert(cond: unknown, msg: string): asserts cond { if (!cond) throw new Error(msg); }

Deno.test("block trigger refuses other senders, not the blocker", async () => {
  const sql = await Deno.readTextFile("supabase/migrations/20261102020000_blocking_feedback.sql");
  assert(sql.includes("b.user_id is distinct from new.sender_id"), "blocker must still be able to insert messages");
  assert(sql.includes("using (user_id = auth.uid())"), "blocks are visible only to the blocking user");
  const send = await Deno.readTextFile("supabase/functions/send-message/index.ts");
  assert(send.includes('.neq("user_id", uid)'), "send-message only stops when someone else blocked");
  assert(send.includes('status: "cannot_deliver"'), "the other party is not told who blocked");
});

Deno.test("chat replaces the composer with a truthful notice, da and en", async () => {
  const app = await Deno.readTextFile("apps/web/src/App.tsx");
  assert(app.includes('className="notice conv-blocked"'), "blocked notice has its own layout");
  assert(app.includes("{blocked ? ("), "composer is skipped when the user blocked");
  assert(app.includes('Du har blokeret samtalen. De andre kan ikke skrive her.'), "da wording");
  assert(app.includes("You blocked this conversation. The others cannot write here."), "en wording");
  assert(!app.includes("Ingen kan skrive her"), "must not claim that no one can write");
  assert(!app.includes("No one can write here"), "must not claim that no one can write (en)");
  assert(!app.includes("De andre kan ikke sende beskeder her."), "old cramped copy is gone");
  assert(app.includes('className="conv-blocked-actions"'), "Afblokér sits on its own actions row");
  assert(app.includes("BlockedConvIcon"), "front-page blocked icon is wired");
  assert(app.includes('aria-label={da ? "Blokeret" : "Blocked"}'), "icon has an accessible label");
  assert(app.includes('from("conversation_blocks")'), "list loads the user's own blocks");
  assert(app.includes("canReply={conv.role !== \"reader\" && !sending && !blocked}"), "replies are off while blocked in the UI");
});

Deno.test("blocked icon matches the muted-bell style and sits with it when both apply", async () => {
  const icons = await Deno.readTextFile("apps/web/src/icons.tsx");
  assert(icons.includes("export function BlockedConvIcon"), "shared glyph");
  assert(icons.includes("size = 14"), "same default size as the muted bell");
  const css = await Deno.readTextFile("apps/web/src/styles.css");
  assert(css.includes(".convflags{"), "icons share a compact group");
  assert(css.includes(".notice.conv-blocked .conv-blocked-actions{display:flex;justify-content:flex-end}"), "primary button is right-aligned");
});
