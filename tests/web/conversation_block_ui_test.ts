// Conversation-block UI: composer is replaced by a notice, and the front page shows a discreet icon.
// A block now stops everyone, including the member who set it. Others still get a neutral refusal.
function assert(cond: unknown, msg: string): asserts cond { if (!cond) throw new Error(msg); }

Deno.test("block trigger and send paths refuse everyone, with a distinct error for the blocker", async () => {
  const sql = await Deno.readTextFile("supabase/migrations/20261203090000_block_also_blocks_sender.sql");
  assert(sql.includes("_raise_if_conversation_blocked"), "shared SQL helper");
  assert(sql.includes("raise exception 'own_block'"), "blocker gets own_block");
  assert(sql.includes("raise exception 'cannot_deliver'"), "others still get cannot_deliver");
  assert(sql.includes("perform public._raise_if_conversation_blocked(new.conversation_id, new.sender_id)"), "insert trigger");
  assert(sql.includes("update_delayed_message"), "delayed edit is also refused");
  assert(sql.includes("resume_held_message"), "resume is also refused");
  assert(sql.includes("release_delayed_message"), "send-now is also refused");
  const send = await Deno.readTextFile("supabase/functions/send-message/index.ts");
  const att = await Deno.readTextFile("supabase/functions/send-attachment/index.ts");
  for (const [name, src] of [["send-message", send], ["send-attachment", att]]) {
    assert(src.includes("loadConversationBlockStatus"), name + " uses the shared helper");
    assert(src.includes('status: "own_block"') || src.includes("status: block"), name + " can return own_block");
    assert(src.includes('status: "cannot_deliver"'), name + " still returns a neutral refusal");
    assert(!src.includes('.neq("user_id", uid)'), name + " must not ignore the blocker's own row");
  }
  const orig = await Deno.readTextFile("supabase/migrations/20261102020000_blocking_feedback.sql");
  assert(orig.includes("using (user_id = auth.uid())"), "blocks remain visible only to the blocking user");
});

Deno.test("chat replaces the composer with a truthful notice, da and en", async () => {
  const app = await Deno.readTextFile("apps/web/src/App.tsx");
  assert(app.includes('className="notice conv-blocked"'), "blocked notice has its own layout");
  assert(app.includes("{blocked ? ("), "composer is skipped when the user blocked");
  assert(app.includes("Du har blokeret samtalen. Ingen kan skrive her."), "da wording");
  assert(app.includes("You blocked this conversation. No one can write here."), "en wording");
  assert(app.includes("Du har blokeret samtalen. Afblokér for at skrive."), "blocker send error, da");
  assert(app.includes("You blocked this conversation. Unblock it to write."), "blocker send error, en");
  assert(app.includes("Beskeden kan ikke sendes i denne samtale."), "others still get a neutral refusal");
  assert(!app.includes("De andre kan ikke skrive her."), "old others-only copy is gone");
  assert(!app.includes("The others cannot write here."), "old others-only copy is gone (en)");
  assert(app.includes('className="conv-blocked-actions"'), "Afblokér sits on its own actions row");
  assert(app.includes("BlockedConvIcon"), "front-page blocked icon is wired");
  assert(app.includes('aria-label={da ? "Blokeret" : "Blocked"}'), "icon has an accessible label");
  assert(app.includes('from("conversation_blocks")'), "list loads the user's own blocks");
  assert(app.includes("canReply={conv.role !== \"reader\" && !sending && !blocked}"), "replies are off while blocked in the UI");
  assert(app.includes("canReact={conv.role !== \"reader\" && !isPendingSend(m.deliver_after, tickNow) && !blocked}"), "thumbs are off while blocked in the UI");
});

Deno.test("blocked icon matches the muted-bell style and sits with it when both apply", async () => {
  const icons = await Deno.readTextFile("apps/web/src/icons.tsx");
  assert(icons.includes("export function BlockedConvIcon"), "shared glyph");
  assert(icons.includes("size = 14"), "same default size as the muted bell");
  const css = await Deno.readTextFile("apps/web/src/styles.css");
  assert(css.includes(".convflags{"), "icons share a compact group");
  assert(css.includes(".notice.conv-blocked .conv-blocked-actions{display:flex;justify-content:flex-end}"), "primary button is right-aligned");
});
