/** Status of a conversation-level block for a sender. own_block is only returned to that sender. */
export type ConversationBlockStatus = "own_block" | "cannot_deliver";

export function conversationBlockStatus(rows: { user_id?: string | null }[] | null | undefined, uid: string): ConversationBlockStatus | null {
  const list = rows ?? [];
  if (!list.length) return null;
  if (list.some((r) => r.user_id === uid)) return "own_block";
  return "cannot_deliver";
}

/** Load blocks for a conversation and classify them for this sender. "error" if the lookup failed. */
export async function loadConversationBlockStatus(admin: { from: (table: string) => any }, conv: string, uid: string): Promise<ConversationBlockStatus | null | "error"> {
  const blk = await admin.from("conversation_blocks").select("user_id").eq("conversation_id", conv);
  if (blk.error) return "error";
  return conversationBlockStatus(blk.data, uid);
}
