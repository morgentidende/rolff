// Entirely fabricated auth/contact data. This module never imports the Supabase SDK.
export const uid = '10000000-0000-4000-8000-000000000001';
export const cid = '20000000-0000-4000-8000-000000000001';
export const other = '30000000-0000-4000-8000-000000000001';
export const TOKEN_A = 'synthetic-token-A', TOKEN_B = 'synthetic-token-B';
const initial = { user: { id: uid, email: 'tester@example.invalid' }, access_token: TOKEN_A };
let session: any = initial, callbackIssued = false;
const aliases = new Map<string, string | null>();
const listeners = new Set<any>(), pendingInitial: any[] = [];
let aliasPaused = false, pendingAlias: (() => void) | null = null;
export const calls: any[] = [];
const seedMsg = { id: '40000000-0000-4000-8000-000000000001', sender_id: uid, sender_email: 'tester@example.invalid', body: 'Kun en opdigtet testbesked.', created_at: '2026-11-07T08:00:00Z', mine: true };
let messages: any[] = [{ ...seedMsg }];
let msgSeq = 2;
let currentPlan = 'text_attachments';
let prefCloudSync = false;
let prefRetention = 'unlimited'; // the server default since 2026-11-28 (keep until the user deletes)
const fixtureInvite = { id: 'pending-invite-fixture', role: 'reader', invitee_email: 'advokat.test@example.invalid', consents: 1, required: 2, i_consented: true, mine: true, missing_approvers: [{ user_id: other, label: 'Testkontakt' }] };
let pendingInvites: any[] = [fixtureInvite];
let inviteDelayMs = 0;
let memberInviteOk = false;
export function setInviteDelay(ms: number) { inviteDelayMs = ms; }
/** Replace the synthetic pending-invitation list (null restores the single default fixture). */
export function setPendingInvites(list: any[] | null) { pendingInvites = list ?? [fixtureInvite]; }
/** Let action:'member' invite-email calls succeed (pending approval) and append a pending row. */
export function allowMemberInvite(ok = true) { memberInviteOk = ok; }
export function pauseAlias() { aliasPaused = true; }
export function resolveAlias() { pendingAlias?.(); pendingAlias = null; aliasPaused = false; }
export function resolveInitial() { pendingInitial.splice(0).forEach(r => r({ data: { session: initial } })); }
export function emitInitial() { listeners.forEach(f => f('INITIAL_SESSION', initial)); }
export function changeUser(id: string | null) {
    callbackIssued = true;
    session = id ? { user: { id, email: 'synthetic@example.invalid' }, access_token: id === uid ? TOKEN_A : TOKEN_B } : null;
    listeners.forEach(f => f(id ? 'SIGNED_IN' : 'SIGNED_OUT', session));
}
async function getSession() {
    if ((globalThis as any).__QA_PAUSE_AUTH && !callbackIssued)
        return await new Promise<any>(r => pendingInitial.push(r));
    return { data: { session } };
}
const memberCount = () => { const n = Number((globalThis as any).__QA_MEMBERS); return Number.isFinite(n) && n >= 1 ? n : 2; };
const thirdRole = () => {
    const r = String((globalThis as any).__QA_THIRD_ROLE || 'parent');
    return r === 'reader' || r === 'writer' ? r : 'parent';
};
const convOthers = () => {
    const list: any[] = [{ user_id: other, email: 'kontakt@example.invalid', alias: aliases.get(session?.user.id) ?? null, role: 'parent' }];
    if (memberCount() >= 3) list.push({ user_id: '30000000-0000-4000-8000-000000000002', email: 'anden@example.invalid', alias: null, role: thirdRole() });
    return list;
};
const pendingHint = () => {
    const one = pendingInvites.find((i) => !i.expired) ?? pendingInvites[0];
    return one ? { pending_invitee: one.invitee_email ?? null, pending_invitation_id: one.id } : { pending_invitee: null, pending_invitation_id: null };
};
const conv = () => ({ id: cid, role: 'parent', members: memberCount(), others: convOthers(), color: 'teal', ...pendingHint() });
function query() {
    const p: any = Promise.resolve({ data: [], error: null });
    for (const k of ['select', 'eq', 'order', 'maybeSingle', 'delete', 'update', 'insert'])
        p[k] = () => p;
    return p;
}
function rpc(name: string, args: any) {
    const call: any = { name, args, headers: {} };
    calls.push(call);
    if (name === 'set_person_limit') {
        if ((globalThis as any).__personLimitError) {
            const failed: any = Promise.resolve({ data: null, error: { message: String((globalThis as any).__personLimitError) } });
            failed.setHeader = () => failed;
            return failed;
        }
    }

    let data: any = [];
    if (name === 'list_my_conversations')
        data = [conv()];
    if (name === 'set_my_data_prefs') { if (args?.p_cloud_sync && currentPlan !== 'text_attachments') { return { data: null, error: { message: 'plan_required', code: '42501' } }; } prefCloudSync = !!args?.p_cloud_sync; prefRetention = String(args?.p_retention ?? prefRetention); data = []; }
    if (name === 'get_my_privacy')
        data = [{ inactivity_delete: false, inactivity_days: 90, cloud_sync: prefCloudSync, retention: prefRetention }];
    if (name === 'get_my_plan')
        data = [{ plan: currentPlan, price: currentPlan === 'text_attachments' ? 79 : currentPlan === 'text' ? 49 : 0, pending_plan: pendingPlan, period_end: '2026-12-09T00:00:00Z', test_switch: true }];
    if (name === 'set_my_plan_test') { currentPlan = args?.p_plan ?? currentPlan; pendingPlan = null; data = [{ plan: currentPlan, pending_plan: null, period_end: '2026-12-09T00:00:00Z' }]; }
    if (name === 'cancel_my_subscription') { pendingPlan = 'free'; data = [{ plan: currentPlan, pending_plan: pendingPlan, period_end: '2026-12-09T00:00:00Z' }]; }
    if (name === 'resume_my_subscription') { pendingPlan = null; data = [{ plan: currentPlan, pending_plan: null, period_end: '2026-12-09T00:00:00Z' }]; }
    if (name === 'get_my_send_limits')
        data = [{ next_at: null }];
    if (name === 'get_messages_v2' || name === 'get_messages_v3')
        data = messages.map(m => ({ ...m }));
    if (name === 'toggle_message_thumb')
        data = [{ message_id: args?.p_message, i_thumbed: true, thumb_count: 1 }];
    if (name === 'list_pending_invitations')
        data = pendingInvites.map(i => ({ ...i }));
    if (name === 'my_pending_count')
        data = 0;
    if (name === 'submit_message_report')
        data = '60000000-0000-4000-8000-000000000099';
    if (name === 'list_conversation_members') {
        data = [{ user_id: uid, label: 'Testperson', role: 'parent', me: true }, { user_id: other, label: 'Testkontakt', role: 'parent', me: false }];
        if (memberCount() >= 3) data.push({ user_id: '30000000-0000-4000-8000-000000000002', label: 'Anden', role: thirdRole(), me: false });
    }
    if (name === 'list_pending_invitations' && inviteDelayMs > 0) {
        const delayed: any = new Promise(resolve => setTimeout(() => resolve({ data, error: null }), inviteDelayMs));
        delayed.setHeader = () => delayed;
        return delayed;
    }
    const result: any = name === 'set_contact_alias' && aliasPaused
        ? new Promise(resolve => { pendingAlias = () => resolve({ data, error: null }); })
        : name === 'list_my_conversations_v2'
            // Simulates the v2 migration not being deployed yet: Home must fall back to v1.
            ? Promise.resolve({ data: null, error: { code: 'PGRST202', message: 'synthetic: function not found' } })
            : Promise.resolve({ data, error: null });
    if (name === 'set_contact_alias')
        result.then(() => { const owner = call.headers.Authorization === `Bearer ${TOKEN_A}` ? uid : session?.user.id; aliases.set(owner, args.p_alias.trim() || null); });
    result.setHeader = (key: string, value: string) => { call.headers[key] = value; return result; };
    return result;
}
export const supabase: any = {
    auth: {
        getSession,
        onAuthStateChange: (f: any) => { listeners.add(f); return { data: { subscription: { unsubscribe: () => listeners.delete(f) } } }; },
        signOut: async () => { changeUser(null); return { error: null }; },
        signInWithPassword: async (args: any) => { calls.push({ auth: 'signInWithPassword', args }); return { error: null, data: { session, user: session?.user } }; },
        signUp: async (args: any) => { calls.push({ auth: 'signUp', args }); return { error: null, data: { user: { id: 'new-user', email: args?.email }, session: null } }; },
        verifyOtp: async () => { if (!session) changeUser(uid); return { error: null }; },
        updateUser: async (args: any) => {
            calls.push({ function: 'auth.updateUser', args });
            if (!session) return { data: { user: null }, error: { message: 'no session' } };
            if (typeof args?.password === 'string' && args.password.length >= 8) return { data: { user: session.user }, error: null };
            return { data: { user: null }, error: { message: 'Password should be at least 8 characters' } };
        },
        getUser: async () => ({ data: { user: session?.user } }),
    }, from: query, rpc,
};
// Optional: hold send-* calls open so tests can observe the "checking" state.
let holdSend = false; const heldSends: ((status: string) => void)[] = [];
export function holdSends() { holdSend = true; }
export function releaseSends(status: string) { holdSend = false; heldSends.splice(0).forEach(r => r(status)); }
function acceptSend(args: any) {
    const id = `50000000-0000-4000-8000-${String(msgSeq++).padStart(12, '0')}`;
    const body = typeof args?.body === 'string' ? args.body
        : (typeof args?.caption === 'string' && args.caption.trim() ? args.caption : 'Opdigtet godkendt besked.');
    messages = [...messages, {
        id, sender_id: uid, sender_email: session?.user?.email ?? 'tester@example.invalid', body,
        created_at: new Date(Date.UTC(2026, 10, 9, 12, 0, msgSeq)).toISOString(), mine: true,
    }];
    return { status: 200, data: { status: 'accepted', message_id: id } };
}
// Optional: next send-* call returns this exact response body (e.g. a blocked result with an explanation).
let nextSend: any = null, nextSendStatus = 200;
export function setNextSend(data: any, status = 200) { nextSend = data; nextSendStatus = status; }
let incomingSeq = 100;
/** Append an incoming (theirs) message, as if the other person just sent it. The next load() picks it up. */
export function receiveMessage(body: string) {
    const id = `40000000-0000-4000-8000-${String(incomingSeq++).padStart(12, '0')}`;
    messages = [...messages, { id, sender_id: other, sender_email: 'kontakt@example.invalid', body, created_at: new Date().toISOString(), mine: false }];
    return id;
}
// Optional: a pending downgrade (plan stays text_attachments, switch to 'text' at period_end).
let pendingPlan: string | null = null;
export function setPendingPlan(p: string | null) { pendingPlan = p; }
export function setCurrentPlan(p: string) { currentPlan = p; }
let recoverResult: { status: number; data: any } | 'throw' | null = null;
export function setRecoverResult(r: typeof recoverResult) { recoverResult = r; }
let deleteResult: { status: number; data: any } | 'throw' | null = null;
export function setDeleteResult(r: typeof deleteResult) { deleteResult = r; }
let exportResult: { status: number; data: any } | 'throw' | null = null;
export function setExportResult(r: typeof exportResult) { exportResult = r; }
export async function callFn(name: string, args: any) {
    calls.push({ function: name, args });
    if (name === 'account-mail' && args?.action === 'recover') {
        if (recoverResult === 'throw') { recoverResult = null; throw new Error('synthetic recover failure'); }
        if (recoverResult) { const r = recoverResult; recoverResult = null; return r; }
        return { status: 200, data: { data: { ok: true } } };
    }
    if (name === 'delete-account') {
        if (deleteResult === 'throw') { deleteResult = null; throw new Error('synthetic delete failure'); }
        if (deleteResult) { const r = deleteResult; deleteResult = null; return r; }
        return { status: 200, data: { data: { deleted: true, transcript_sent: !!args?.email_transcript } } };
    }
    if (name === 'export-data') {
        if (exportResult === 'throw') { exportResult = null; throw new Error('synthetic export failure'); }
        if (exportResult) { const r = exportResult; exportResult = null; return r; }
        return { status: 200, data: { data: { account: {}, conversations: [] } } };
    }
    if (nextSend && name.startsWith('send-')) { const data = nextSend; nextSend = null; return { status: nextSendStatus, data }; }
    if (holdSend && name.startsWith('send-')) {
        const status = await new Promise<string>(r => heldSends.push(r));
        if (status === 'accepted') return acceptSend(args);
        return { status: 200, data: { status } };
    }
    if (name === 'invite-email' && args?.action === 'member' && memberInviteOk) {
        pendingInvites = [...pendingInvites, { id: `pending-${pendingInvites.length + 1}`, role: args.role, invitee_email: args.email, consents: 1, required: 2, i_consented: true, mine: true }];
        return { status: 200, data: { data: { status: 'pending_approval' } } };
    }
    if (name === 'invite-email' && args?.action === 'member')
        return { status: 403, data: { error: 'plan_required' } };
    return { status: 200, data: { status: name.startsWith('send-') ? 'clarification_required' : 'accepted' } };
}
