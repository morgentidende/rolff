import { assertEquals } from "jsr:@std/assert@1";
import { conversationBlockStatus, loadConversationBlockStatus } from "../../supabase/functions/_shared/conversationBlock.ts";

const uid = "10000000-0000-4000-8000-000000000001";
const other = "30000000-0000-4000-8000-000000000001";

Deno.test("conversationBlockStatus: none, own, other", () => {
  assertEquals(conversationBlockStatus([], uid), null);
  assertEquals(conversationBlockStatus(null, uid), null);
  assertEquals(conversationBlockStatus([{ user_id: uid }], uid), "own_block");
  assertEquals(conversationBlockStatus([{ user_id: other }], uid), "cannot_deliver");
  assertEquals(conversationBlockStatus([{ user_id: other }, { user_id: uid }], uid), "own_block");
});

Deno.test("loadConversationBlockStatus maps lookup failure and rows", async () => {
  const admin = {
    from: (_table: string) => ({
      select: (_cols: string) => ({
        eq: async (_col: string, _val: string) => ({ data: [{ user_id: uid }], error: null }),
      }),
    }),
  };
  assertEquals(await loadConversationBlockStatus(admin, "conv", uid), "own_block");
  const failing = {
    from: (_table: string) => ({
      select: (_cols: string) => ({
        eq: async (_col: string, _val: string) => ({ data: null, error: { message: "synthetic" } }),
      }),
    }),
  };
  assertEquals(await loadConversationBlockStatus(failing, "conv", uid), "error");
  const empty = {
    from: (_table: string) => ({
      select: (_cols: string) => ({
        eq: async (_col: string, _val: string) => ({ data: [], error: null }),
      }),
    }),
  };
  assertEquals(await loadConversationBlockStatus(empty, "conv", uid), null);
});
