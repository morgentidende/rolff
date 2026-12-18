// Withdrawn invitation ("Kald en invitation tilbage"): wiring + the exact invitee wording. No network, no real data.
const read = (p: string) => Deno.readTextFile(p);
const has = (src: string, s: string) => { if (!src.includes(s)) throw new Error("missing: " + s); };

Deno.test("withdraw: the invitee is told exactly who cancelled, in da and en, on the landing page and after a failed accept", async () => {
  const app = await read("apps/web/src/App.tsx");
  has(app, "har aflyst sin invitation.");
  has(app, "has cancelled their invitation.");
  has(app, "peek.withdrawn");
  has(app, "pk?.withdrawn");
});

Deno.test("withdraw: sender actions stay the existing ones (menu cancel + in-chat withdraw), with copy that says the link dies", async () => {
  const app = await read("apps/web/src/App.tsx"), menu = await read("apps/web/src/PendingInviteMenu.tsx");
  has(menu, "Annullér invitation");
  has(app, 'supabase.rpc("cancel_pending_invitation", { inv: c.pending_invitation_id })');
  has(app, "Træk invitationen tilbage?");
  has(app, "kan ikke længere acceptere invitationen, og linket holder op med at virke");
});

Deno.test("withdraw: peek migration marks only sender-stopped invitations as withdrawn", async () => {
  const names = [...Deno.readDirSync("supabase/migrations")].map((e) => e.name).sort();
  const mig = names.filter((n) => n.includes("peek_withdrawn_invitation"));
  if (mig.length !== 1) throw new Error("expected one migration");
  const sql = await read("supabase/migrations/" + mig[0]);
  for (const s of ["drop function public.peek_invitation(text)", "withdrawn boolean", "i.declined_by = i.created_by", "i.accepted_at is null",
    "grant execute on function public.peek_invitation(text) to anon, authenticated"]) has(sql, s);
});
