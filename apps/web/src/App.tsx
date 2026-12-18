import { PushSettings } from "./PushSettings";
import { onCardScroll, cardScroller, resetCardScroll } from "./cardScroll";
import { setPushOwner } from "./push";
import { BlockingLists } from "./BlockingLists";
import { setReloadBlocked } from "./versionCheck";
import { resetBackNavigation, useBackLayer, useBackNavigationRoot, usePanelState } from "./backNavigation";
import { ReceiveSettings } from "./ReceiveSettings";
import { readReceiveSettings, setReceiveTimezoneUser, syncReceiveTimezone } from "./receiveTimezone";
import { ContactAliasDialog, ContactButton } from "./ContactAlias";
import { focusField } from "./formHint";
import { ComposerInput } from "./ComposerInput";
import { blockedAttachmentNotice, type RecipientAttachmentBlocks } from "./attachmentBlocks";
import { effectiveCharLimit, textRetryKey } from "./composerLimits";
import { MessageBubble, ReplyComposer, type Message } from "./MessageBubble";
import { MessageReportForm, messageReportTitle, type MessageReportDraft } from "./MessageReport";
import { isHeldMessage, isPendingSend, pendingSeconds, soonestPending } from "./delayedSend";
import { invActions, invBarTitle, invMissing, invProgress, invText, type PendingInv } from "./inviteText";
import { useInviteContactPick } from "./InviteContactPick";
import { clearInviteEmailDrafts, getInviteEmailDraft, setInviteEmailDraft, shouldIgnoreInviteSubmit } from "./native/contactPicker";
import { Toast, showToast, copyText, osShowsClipboardConfirmAsync } from "./toast";
import { ConfirmHost, confirmDialog } from "./confirmDialog";
import { downgradeConfirmCopy } from "./planText";
import { BulletList } from "./bulletList";
import { PolicyView } from "./PolicyView";
import { MuteDialog } from "./MuteDialog";
import { BlockedConvIcon, MutedBellIcon } from "./icons";
import { activeMute, muteMenuLabel, muteUntilText, type MuteDuration, type MuteRow } from "./muteModel";
import { onDeepLink } from "./native/deepLinks";
import { isNative } from "./native/platform";
import { afterSettle } from "./viewportSettle";
import { cardOverlayProps, motionConfig, reducedMotion, useBackdropDismiss, useModalLayer, useUnderChatHeader } from "./modalLayer";
import { isContactPickInFlight } from "./native/contactPicker";
import { playPage, preparePage, whenPageSettled, type PendingPage } from "./pageTransition";
import { fetchCard, peekCard, prefetchCard, setCardCacheOwner } from "./cardCache";
import { CardSkeleton } from "./CardSkeleton";
import { rectOf, useAnchoredPlacement, visibleViewport } from "./anchoredPosition";
import type React from "react";
import { createPortal } from "react-dom";
import { Fragment, useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from "react";
import type { Session } from "@supabase/supabase-js";
import { callFn, supabase } from "./supabase";
import { AppLockScreen, AppLockSettings, useAppLock } from "./AppLock";
import { detectLang, logoutConfirmCopy, strings, type Lang } from "./i18n";
import { passwordMeetsRules, passwordPairState, passwordsMatch, pwText, toggleLabel } from "./pw";
import { PasswordRulesList } from "./passwordRules";
import { cacheClear, cacheGet, cacheSet, cacheSetPrefs, clearCachedMessages, loadCachedMessages, peekCachedMessages, pruneCached } from "./localStore";
import { LunaIndicator } from "./LunaRobot";
import { applySuggestion } from "./suggestion";
import { BlockedNotice, cleanHouse, type HouseKind } from "./BlockedNotice";
import { KEY as A2HS_KEY, platform as a2hsPlatform, shouldAsk } from "./install";
import { myDataPdf, findHits } from "./exportUtil";
import { ConversationExport, fetchMyPlan, PLAN_TIMEOUT_MS, withTimeout } from "./ConversationExport";
import { LeaveCard } from "./LeaveCard";
import { EventNotice, eventsBefore, useConversationEvents } from "./ConversationEvents";
import { dayLabel, groupMessagesByDay } from "./daySeparator";

import { labelOf, convDisplay, isPendingOnly } from "./convDisplay";
import { PendingInviteMenu } from "./PendingInviteMenu";
import { listDate, listTime, previewText, type ConvPreview } from "./convList";
import { cleanExplanation } from "./blockExplanation";
import { attachmentMedia, blockedNoticeText, smileyBlock } from "./blockedCopy";

/** `pending` = a person who has not accepted yet: user_id then holds the INVITATION id (the nickname follows them once they accept). */
type Other = { user_id: string; email: string; alias: string | null; pending?: boolean; role?: string };
export const isWriterRole = (role?: string | null) => role !== "reader";
export function writerCount(c: { role: string; left_at?: string | null; others?: { role?: string | null }[] }): number {
  const me = !c.left_at && isWriterRole(c.role) ? 1 : 0;
  return me + (c.others ?? []).filter((o) => isWriterRole(o.role)).length;
}
export const hasTwoWriters = (c: Parameters<typeof writerCount>[0]) => writerCount(c) === 2;
type Conv = { id: string; role: string; members: number; others: Other[]; color: string | null; pending_invitee?: string | null; pending_invitation_id?: string | null; pending_alias?: string | null; pending_invited_at?: string | null; left_at?: string | null };
const convLabel = (c: Conv, da: boolean) => convDisplay(c, da).title;
/** Who can be given a private nickname in this conversation: the members, or - before anyone accepted - the invitation. */
const renameTargets = (c: Conv): Other[] => c.others?.length ? c.others
  : c.pending_invitation_id ? [{ user_id: c.pending_invitation_id, email: c.pending_invitee ?? "", alias: c.pending_alias ?? null, pending: true }] : [];
type Msg = Message;
const count = (s: string) => [...s].length;

type Peek = { inviter_email: string; invitee_email: string; expires_at: string; withdrawn?: boolean };
// Invite link: #invite=TOKEN. Kept in sessionStorage until accepted, then removed from URL.
function readInviteToken(): string | null {
  const m = location.hash.match(/invite=([0-9a-f]{16,128})/);
  if (m) { try { sessionStorage.setItem("invite", m[1]); } catch { /* private mode */ } history.replaceState(history.state, "", location.pathname + location.search); return m[1]; }
  try { return sessionStorage.getItem("invite"); } catch { return null; }
}

// Push tap -> conversation: #open=<uuid> (cold start) or a ROLFF_OPEN_CONVERSATION message from the service worker.
// Only a uuid is accepted; the conversation opens only if the signed-in user is a member of it.
const OPEN_ID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
function readOpenConversation(): string | null {
  const m = location.hash.match(/(?:^#|&)open=([0-9a-f-]{36})(?:&|$)/i);
  if (!m) return null;
  history.replaceState(history.state, "", location.pathname + location.search);
  return OPEN_ID.test(m[1]) ? m[1].toLowerCase() : null;
}

// Retention notice (mail link or push tap) -> Privatliv og sletning: #privacy (cold start) or a ROLFF_OPEN_PRIVACY message.
// Carries no data; it only opens the signed-in user's own privacy sheet.
function readOpenPrivacy(): boolean {
  if (!/(?:^#|&)privacy(?:&|$)/.test(location.hash)) return false;
  history.replaceState(history.state, "", location.pathname + location.search);
  return true;
}

/** localStorage read that never throws (private mode / blocked storage). */
const safeGet = (key: string): string | null => { try { return localStorage.getItem(key); } catch { return null; } };
/** Drafts and idempotency records hold message text in plain text. They must
 * not survive logout or an account switch on a shared device. */
export function clearDraftKeys() {
  try {
    for (let i = localStorage.length - 1; i >= 0; i--) {
      const k = localStorage.key(i);
      if (k && (k.startsWith("draft:") || k.startsWith("draft-reply:") || k.startsWith("idem:"))) localStorage.removeItem(k);
    }
  } catch { /* private mode */ }
}

type Sheet = "notifications" | "members" | "privacy" | "words" | null | "lang" | "times" | "faq" | "feedback" | "invite" | "export" | "addMember" | "report" | "filterReport" | "account" | "newpw" | "recover" | "plans" | "applock";
export type MenuItem = { label: string; run?: () => void; danger?: boolean; divider?: boolean; checked?: boolean; note?: boolean };

export function App() {
  const [inviteToken, setInviteToken] = useState<string | null>(() => readInviteToken());
  const [openConvId, setOpenConvId] = useState<string | null>(() => readOpenConversation());
  const [openPrivacy, setOpenPrivacy] = useState<boolean>(() => readOpenPrivacy());
  const [peek, setPeek] = useState<Peek | null | undefined>(undefined);
  const [inviteMsg, setInviteMsg] = useState("");
  const [lang, setLang] = useState<Lang>(detectLang());
  const [session, setSession] = useState<Session | null>(null);
  // True once the first session read is done; the app lock needs it to know whose lock it is (see AppLock.tsx).
  const [authReady, setAuthReady] = useState(false);
  const lock = useAppLock(session?.user.id ?? null, authReady);
  const [rawConv, setConv] = useState<Conv | null>(null);
  // A conversation nobody has accepted yet has no chat: whatever route asks for it (list, #open=, push tap, accept link)
  // ends on the front page, where the row offers "change nickname" / "cancel invitation".
  const conv = isPendingOnly(rawConv) ? null : rawConv;
  useEffect(() => { if (rawConv && !conv) setConv(null); }, [rawConv, conv]);
  const [sheet, setSheet, resetSheet] = usePanelState<Sheet>(null);
  const [recoverEmail, setRecoverEmail] = useState("");
  const [recoverFrom, setRecoverFrom] = useState<"account" | "privacy" | null>(null);
  const [homeKey, setHomeKey] = useState(0);
  const [renameContacts, setRenameContacts] = useState<Other[] | null>(null);
  // Nothing to nickname (e.g. an invitation that expired long ago): do not open an empty dialog.
  const openRename = (c: Other[]) => { if (c.length) setRenameContacts(c); };
  useEffect(() => { setRenameContacts(null); }, [session?.user.id]);
  const t = strings[lang]; const da = lang === "da";
  useEffect(() => { localStorage.setItem("lang", lang); document.documentElement.lang = lang; }, [lang]);
  useEffect(() => { if (session) void supabase.rpc("set_my_locale", { p_locale: lang }); }, [session, lang]);
  // Rolff always follows the phone's light/dark setting, live, like WhatsApp (no Tema menu item). A fixed theme chosen
  // in an earlier version is dropped so everybody follows the system.
  useEffect(() => {
    try { localStorage.removeItem("theme"); } catch { /* private mode */ }
    const mq = matchMedia("(prefers-color-scheme: dark)");
    const apply = () => { document.documentElement.dataset.theme = mq.matches ? "dark" : "light"; };
    apply(); mq.addEventListener("change", apply); return () => mq.removeEventListener("change", apply);
  }, []);
  useEffect(() => {
    let uid:string|null=null, active=true, observed=0;
    const apply=(s:Session|null)=>{if(!active)return;const next=s?.user.id??null;setReceiveTimezoneUser(next);setPushOwner(s?{id:s.user.id,token:s.access_token}:null);if(uid!==next){homeCache.clear(); chatCache.clear(); inviteCache.clear();clearCachedMessages();if(uid&&next)void cacheClear();setCardCacheOwner(next);resetBackNavigation();clearInviteEmailDrafts();if(uid)clearDraftKeys();setConv(null);resetSheet();setRenameContacts(null);uid=next;}setSession(s);setAuthReady(true);};
    const { data } = supabase.auth.onAuthStateChange((event, s) => {if(event==="INITIAL_SESSION"&&observed)return;observed++;apply(s);});
    const start=observed;
    supabase.auth.getSession().then(({ data }) => {if(observed===start)apply(data.session);});
    return () => {active=false;data.subscription.unsubscribe();};
  }, []);
  useEffect(() => {
    if (!inviteToken) return;
    supabase.rpc("peek_invitation", { p_token: inviteToken }).then(({ data }) => setPeek(((data as Peek[]) ?? [])[0] ?? null));
  }, [inviteToken]);
  useEffect(() => {
    if (!session || !inviteToken) return;
    callFn("invitation", { action: "accept", token: inviteToken }).then(async (r) => {
      sessionStorage.removeItem("invite"); setInviteToken(null);
      if (r.status === 200) { supabase.rpc("list_my_conversations").then(({ data }) => { const c = ((data as Conv[]) ?? []).find((x) => x.id === r.data?.data); if (c) setConv(c); }); setInviteMsg(da ? "Du er nu med i samtalen." : "You have joined the conversation."); return; }
      // A withdrawn invitation gets its own message, not the generic one: the sender cancelled it.
      const pk = ((await supabase.rpc("peek_invitation", { p_token: inviteToken })).data as Peek[] ?? [])[0];
      if (pk?.withdrawn) { setInviteMsg(da ? `${pk.inviter_email} har aflyst sin invitation.` : `${pk.inviter_email} has cancelled their invitation.`); return; }
      setInviteMsg(da ? "Invitationen kunne ikke bruges. Den kan være udløbet, brugt eller sendt til en anden e-mail. Er der kommet en ny deltager i samtalen, skal den også godkende – så får du en ny mail med et nyt link." : "The invitation could not be used. It may be expired, used, or meant for another email. If someone new joined the conversation, they must approve too – you will then get a new email with a new link.");
    });
  }, [session, inviteToken]);
  useEffect(() => {
    const sw = navigator.serviceWorker; if (!sw) return;
    const onMsg = (e: MessageEvent) => { const d = e.data; if (d?.type === "ROLFF_OPEN_CONVERSATION" && typeof d.c === "string" && OPEN_ID.test(d.c)) setOpenConvId(d.c.toLowerCase()); if (d?.type === "ROLFF_OPEN_PRIVACY") setOpenPrivacy(true); };
    sw.addEventListener("message", onMsg); return () => sw.removeEventListener("message", onMsg);
  }, []);
  useEffect(() => {
    if (!session || !openConvId) return;
    const id = openConvId; setOpenConvId(null);
    supabase.rpc("list_my_conversations").then(({ data }) => {
      const c = ((data as Conv[]) ?? []).find((x) => x.id === id);
      if (c) { resetSheet(); setRenameContacts(null); setConv(c); }
    });
  }, [session, openConvId]);
  useEffect(() => {
    if (!session || !openPrivacy) return;
    setOpenPrivacy(false); setRenameContacts(null); setConv(null); resetSheet(); setSheet("privacy");
  }, [session, openPrivacy]);
  const authLink = (type: string, th: string) => {
    if (type !== "recovery" && type !== "email_change") return;
    supabase.auth.verifyOtp({ token_hash: th, type }).then(({ error }) => {
      if (error) { setInviteMsg(da ? "Linket er ugyldigt eller udløbet. Bed om et nyt." : "The link is invalid or expired. Request a new one."); return; }
      if (type === "recovery") setSheet("newpw");
      else setInviteMsg(da ? "Bekræftet. Din e-mail er skiftet." : "Confirmed. Your email has been changed.");
    });
  };
  const authLinkRef = useRef(authLink); authLinkRef.current = authLink;
  useEffect(() => {
    const q = new URLSearchParams(location.search), type = q.get("auth"), th = q.get("th");
    if (!type || !th) return;
    history.replaceState(history.state, "", location.pathname);
    authLink(type, th);
  }, []); // eslint-disable-line react-hooks/exhaustive-deps
  // Links that arrive while Rolff is already open: a new #invite= in this tab, or
  // (in a wrapped app) a Universal/App Link or rolff:// link.
  useEffect(() => onDeepLink((l) => {
    if (l.kind === "invite") { sessionStorage.setItem("invite", l.token); setPeek(undefined); setInviteMsg(""); setInviteToken(l.token); }
    else authLinkRef.current(l.type, l.th);
  }), []);
  useEffect(() => { if (session) supabase.rpc("touch_seen").then(() => {}); }, [session]);
  // Abonnement opens at once with the current plan (cardCache).
  useEffect(() => { if (!session) return; const t = setTimeout(() => { void loadMyPlan().catch(() => {}); }, 800); return () => clearTimeout(t); }, [session?.user.id]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    const uid=session?.user.id; if(!uid)return;
    const sync=()=>{if(document.visibilityState!=="hidden")void syncReceiveTimezone(uid,true);};
    sync();window.addEventListener("focus",sync);window.addEventListener("online",sync);document.addEventListener("visibilitychange",sync);
    return()=>{window.removeEventListener("focus",sync);window.removeEventListener("online",sync);document.removeEventListener("visibilitychange",sync);};
  },[session?.user.id]);
  // Same clean-up for the ⋮ menu's "Log ud" and the lock screen's "Log ud og log ind igen".
  const signOutNow = () => {
    homeCache.clear(); chatCache.clear(); inviteCache.clear(); setCardCacheOwner(null); setPushOwner(null); resetBackNavigation(); clearInviteEmailDrafts(); clearDraftKeys(); setConv(null); resetSheet();
    return cacheClear().finally(() => supabase.auth.signOut()).then(() => {});
  };
  const menu: MenuItem[] = [
    // Front page only: app-wide settings. The conversation ⋮ menu has conversation actions only.
    // Groups: invite | everyday settings | help | log out. divider draws a thin separator above that item.
    { label: da ? "Invitér til Rolff" : "Invite to Rolff", run: () => setSheet("invite") },
    { label: da ? "Notifikationer" : "Notifications", run: () => setSheet("notifications"), divider: true },
    { label: da ? "Lås Rolff" : "Lock Rolff", run: () => setSheet("applock") },
    { label: da ? "Konto (e-mail og adgangskode)" : "Account (email and password)", run: () => setSheet("account") },
    { label: da ? "Abonnement" : "Plan", run: () => setSheet("plans") },
    { label: da ? "Privatliv og sletning" : "Privacy and deletion", run: () => setSheet("privacy") },
    { label: t.lang, run: () => setSheet("lang") },
    { label: "FAQ", run: () => setSheet("faq"), divider: true },
    { label: da ? "Kontakt" : "Contact", run: () => setSheet("feedback") },
    // In-app screen (same text as the public privatliv.html); Back returns here instead of closing the PWA.
    { label: da ? "Privatlivspolitik" : "Privacy policy", run: () => setPolicyOpen(true) },
    { label: t.logout, run: () => { void (async () => {
      const copy = logoutConfirmCopy(lang);
      const ok = await confirmDialog({ title: copy.title, body: copy.body, dismiss: copy.dismiss, confirm: copy.confirm, danger: true, actionsEnd: true });
      if (!ok) return;
      void signOutNow();
    })(); }, danger: true, divider: true },
  ];
  const close = () => {
    if (sheet === "recover" && recoverFrom) { setSheet(recoverFrom); setRecoverFrom(null); return; }
    setSheet(null); setRecoverFrom(null);
  };
  const openRecover = (email: string, from: "account" | "privacy" | null = null) => { setRecoverEmail(email); setRecoverFrom(from); setSheet("recover"); };
  // All sheets from the ⋮ menu open as a card under the ⋮ button at the top, like "Tilføj person".
  const menuButtonRef = useRef<HTMLButtonElement>(null);
  const [policyOpen, setPolicyOpen] = useState(false);
  useBackNavigationRoot();
  // WhatsApp-like page slide between the list and a chat (pageTransition.ts). Only taps on a list row, the chat's ← and
  // Android Back/gesture animate; deep links, notifications, logout and account switches change page instantly.
  const wrapRef = useRef<HTMLDivElement>(null), pendingPage = useRef<PendingPage | null>(null), homeScroll = useRef<number | null>(null);
  const openFromList = (c: Conv) => {
    // Do not delay the slide on a cache miss. Pointer-down and the list warmup decrypt into memory
    // beforehand, so Chat's first paint can already include the latest bubbles.
    if (!isPendingOnly(c)) { homeScroll.current = window.scrollY; pendingPage.current = preparePage("forward", wrapRef.current); }
    const uid = session?.user.id;
    if (uid && !isPendingOnly(c)) void loadCachedMessages(uid, c.id);
    setConv(c);
  };
  const backToList = () => { pendingPage.current = preparePage("back", wrapRef.current); setConv(null); };
  const page = session && conv ? `chat:${conv.id}` : session ? "home" : "auth";
  useLayoutEffect(() => {
    const p = pendingPage.current; pendingPage.current = null;
    // Back on the list: same scroll position as when the chat was opened (the list renders from homeCache at once).
    if (page === "home" && homeScroll.current !== null) { if (window.scrollY !== homeScroll.current) window.scrollTo(0, homeScroll.current); homeScroll.current = null; }
    if (p && (p.dir === "forward" ? page.startsWith("chat:") : page === "home")) playPage(p, wrapRef.current);
  }, [page]);
  useBackLayer(!!conv,backToList,"view");
  useBackLayer(!!renameContacts,()=>setRenameContacts(null));
  return (
    <div ref={wrapRef} className={session && conv ? "wrap chat-wrap" : "wrap"}>
      {!(session && conv) && <header className="topbar"><img src="./favicon.svg" alt="" width={30} height={30} style={{ borderRadius: 8 }} /><strong className="brand">Rolff</strong><span className="spacer" />
        {session ? <Menu lang={lang} items={menu} buttonRef={menuButtonRef} /> : <>
          <select aria-label={t.lang} className="compact" value={lang} onChange={(e) => setLang(e.target.value as Lang)}><option value="da">Dansk</option><option value="en">English</option></select></>}
      </header>}
      <div className="notice" role="note">{t.testNotice}</div>
      {inviteMsg && <div className="notice" role="status">{inviteMsg}</div>}
      {session && !conv && !sheet && <PushSettings key={`push-offer:${session.user.id}`} uid={session.user.id} lang={lang} onboarding />}
      {!session ? <Auth lang={lang} peek={inviteToken ? peek : undefined} onForgot={(email) => openRecover(email)} />
        : conv ? <Chat session={session} key={`${session.user.id}:${conv.id}`} lang={lang} conv={conv} rename={openRename} back={backToList} openPlans={() => setSheet("plans")} planKey={sheet} menuButtonRef={menuButtonRef} />
        : <Home key={`home:${session.user.id}`} uid={session.user.id} refreshKey={homeKey} lang={lang} open={openFromList} rename={openRename} invite={() => setSheet("invite")} />}
      {sheet === "lang" && <SheetView title={t.lang} close={close} lang={lang} anchor={menuButtonRef}><Choice name="lang" value={lang} set={(v) => setLang(v as Lang)} opts={[["da", "Dansk"], ["en", "English"]]} /></SheetView>}
      {sheet === "notifications" && session && <SheetView title={da ? "Notifikationer" : "Notifications"} close={close} lang={lang} anchor={menuButtonRef}><PushSettings key={`push-settings:${session.user.id}`} uid={session.user.id} lang={lang} /></SheetView>}
      {sheet === "applock" && session && <SheetView title={da ? "Lås Rolff" : "Lock Rolff"} close={close} lang={lang} anchor={menuButtonRef}><AppLockSettings lang={lang} lock={lock} email={session.user.email ?? ""} /></SheetView>}
      {sheet === "plans" && <SheetView title={da ? "Abonnement" : "Plan"} close={close} lang={lang} anchor={menuButtonRef}><Plans lang={lang} /></SheetView>}
      {sheet === "faq" && <SheetView title="FAQ" close={close} lang={lang} anchor={menuButtonRef}><Faq lang={lang} /></SheetView>}
      {session && renameContacts && <ContactAliasDialog key={`alias:${session.user.id}`} lang={lang} contacts={renameContacts}
        close={() => setRenameContacts(null)} save={async (id, alias, pending) => { const uid=session.user.id; const { error } = await (pending ? supabase.rpc("set_invitation_alias", { p_invitation: id, p_alias: alias }) : supabase.rpc("set_contact_alias", { p_contact: id, p_alias: alias })).setHeader("Authorization", `Bearer ${session.access_token}`); if (error) throw error; if((await supabase.auth.getSession()).data.session?.user.id!==uid)return; const name=alias.trim()||null; setConv(c => c ? (pending ? (c.pending_invitation_id === id ? { ...c, pending_alias: name } : c) : { ...c, others: c.others.map(o => o.user_id === id ? { ...o, alias:name } : o) }) : c); setHomeKey(k => k + 1); }}
        saved={() => setRenameContacts(null)} />}
      {sheet === "account" && <SheetView title={da ? "Konto" : "Account"} close={close} lang={lang} anchor={menuButtonRef}><AccountPanel lang={lang} openPlans={() => setSheet("plans")} onForgot={(email) => openRecover(email, "account")} /></SheetView>}
      {sheet === "recover" && <SheetView title={da ? "Glemt adgangskode" : "Forgot password"} close={close} lang={lang} anchor={session ? menuButtonRef : undefined}><RecoverPassword lang={lang} initialEmail={recoverEmail} /></SheetView>}
      {sheet === "newpw" && session && <SheetView title={da ? "Vælg ny adgangskode" : "Choose a new password"} close={close} lang={lang} anchor={menuButtonRef}><NewPassword lang={lang} done={close} /></SheetView>}
      {sheet === "privacy" && <SheetView title={da ? "Privatliv og sletning" : "Privacy and deletion"} close={close} lang={lang} anchor={menuButtonRef}><PrivacyPanel lang={lang} openPlans={() => setSheet("plans")} onForgot={(email) => openRecover(email, "privacy")} /></SheetView>}
      {sheet === "feedback" && <SheetView title={da ? "Kontakt" : "Contact"} close={close} lang={lang} anchor={menuButtonRef}><FeedbackForm lang={lang} /></SheetView>}
      {sheet === "invite" && <SheetView title={da ? "Invitér til Rolff" : "Invite to Rolff"} close={close} lang={lang} anchor={menuButtonRef}><InviteByEmail lang={lang} done={(toast, tone = "success") => { setHomeKey(homeKey + 1); close(); showToast(toast, { tone, ms: tone === "success" ? 4000 : 9000, at: "top" }); }} /></SheetView>}
      {policyOpen && <PolicyView lang={lang} close={() => setPolicyOpen(false)} />}
      {/* One app-wide toast ("Kopieret", "Planen er skiftet") that floats above chat and sheets. */}
      <Toast />
      <ConfirmHost />
      {(lock.locked || lock.covered) && <AppLockScreen lang={lang} locked={lock.locked} unlock={lock.unlock} signOut={async () => { await signOutNow(); lock.forget(); }} />}
    </div>
  );
}

function Menu({ lang, items, buttonRef }: { lang: Lang; items: MenuItem[]; buttonRef?: React.RefObject<HTMLButtonElement | null> }) {
  const [open, setOpen] = useState(false); const ref = useRef<HTMLDivElement>(null), menuRef = useRef<HTMLDivElement>(null);
  useBackLayer(open,()=>setOpen(false));
  // Everything outside the open menu is inactive; a tap outside only closes it (see modalLayer.ts).
  useModalLayer(open, menuRef);
  const scrim = useBackdropDismiss(() => setOpen(false));
  useEffect(() => {
    if (!open) return;
    ref.current?.querySelector<HTMLButtonElement>("[role=menuitem]")?.focus();
  }, [open]);
  return (
    <div className="menuwrap" ref={ref}>
      <button type="button" ref={buttonRef} className="icon" aria-label={lang === "da" ? "Menu" : "Menu"} aria-haspopup="menu" aria-expanded={open} onClick={() => setOpen(!open)}>
        <svg width="22" height="22" viewBox="0 0 24 24" aria-hidden="true" fill="currentColor"><circle cx="12" cy="5" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="12" cy="19" r="2" /></svg>
      </button>
      {open && createPortal(<div className="menu-scrim" data-modal-exempt="" {...scrim} />, document.body)}
      {open && <div className="menu" role="menu" ref={menuRef}>{items.map((it) => <Fragment key={it.label}>{it.divider && <div className="menu-sep" role="separator" />}{it.note ? <p className="menu-note">{it.label}</p> : <button type="button" role={it.checked === undefined ? "menuitem" : "menuitemcheckbox"} aria-checked={it.checked} className={it.danger ? "danger" : ""} onClick={() => { setOpen(false); it.run?.(); }}><span className="menu-label">{it.label}</span>{it.checked ? <svg className="menu-check" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.4" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M5 12.5 10 17.5 19 7" /></svg> : null}</button>}</Fragment>)}</div>}
    </div>
  );
}

function SheetView({ title, close, lang, children, anchor }: { title: string; close: () => void; lang: Lang; children: React.ReactNode; anchor?: React.RefObject<HTMLElement | null> }) {
  const ref = useRef<HTMLDivElement>(null), layer = useRef<HTMLDivElement>(null);
  useBackLayer(true,close);
  useModalLayer(true, layer);
  const backdrop = useBackdropDismiss(close, () => {
    if (!isContactPickInFlight()) return false;
    return true;
  });
  // Full cards sit at the top (under the chat header in a conversation, or FRONT_CARD_TOP
  // on the front page). Icon-anchored dropdowns on the front page stay under their icon.
  const underHeader = useUnderChatHeader();
  const inChat = underHeader !== null;
  useEffect(() => { ref.current?.focus({ preventScroll: true }); }, []);
  // Anchored variant: a dropdown card right under its top-bar icon, kept inside
  // the visible viewport (visualViewport shrinks when the mobile keyboard opens).
  const { pos } = useAnchoredPlacement(!!anchor && !inChat, () => {
    const r = rectOf(anchor?.current);
    if (r && r.right > r.left) return r;
    const v = visibleViewport(); return { top: v.top + 48, bottom: v.top + 48, left: v.left + v.width - 12, right: v.left + v.width - 12 };
  }, ref, { align: "end", flip: false, gap: 6, margin: 12, minVisible: 120 });
  useEffect(() => {
    const v = window.visualViewport;
    if (!v || !(anchor || inChat)) return;
    const keep = () => { const a = document.activeElement as HTMLElement | null; if (a && a !== ref.current && ref.current?.contains(a)) requestAnimationFrame(() => a.scrollIntoView?.({ block: "nearest" })); };
    v.addEventListener("resize", keep); return () => v.removeEventListener("resize", keep);
  }, [anchor, inChat]);
  const anchored = !!anchor && !inChat;
  const style: React.CSSProperties | undefined = !anchored ? undefined : pos ? { top: pos.top, left: pos.left, maxHeight: pos.maxHeight, maxWidth: pos.maxWidth } : { top: 0, left: 0, visibility: "hidden" };
  const overlay = anchored ? { className: "overlay anchored-overlay" as const, style: undefined } : cardOverlayProps(underHeader);
  return (
    <div className={overlay.className} ref={layer} style={overlay.style} {...backdrop}>
      <div className={anchored ? "sheet anchored-card" : "sheet"} role="dialog" aria-modal="true" aria-label={title} tabIndex={-1} ref={ref} style={style}>
        <div className="sheethead"><h2>{title}</h2><button type="button" className="icon" aria-label={lang === "da" ? "Luk" : "Close"} onClick={close}>✕</button></div>
        <div className="card-scroll" onScroll={onCardScroll}>{children}</div>
      </div>
    </div>
  );
}

function Choice({ name, value, set, opts, labelledBy }: { name: string; value: string; set: (v: string) => void; opts: [string, string][]; labelledBy?: string }) {
  return <div className="choices" role="radiogroup" aria-labelledby={labelledBy}>{opts.map(([v, l]) => <label key={v} className="choice"><input type="radio" name={name} checked={value === v} onChange={() => set(v)} /><span>{l}</span></label>)}</div>;
}

function Faq({ lang }: { lang: Lang }) {
  const da = lang === "da";
  const qa: [string, string][] = da ? [
    ["Kan jeg se, om min besked er modtaget eller læst?", "Nej. Rolff viser aldrig, om en besked er modtaget eller læst. Det er for at undgå pres og konflikter. Du ved, at beskeden er nået frem, når du får et svar."],
    ["Kan den anden se, om jeg har læst en besked eller er online?", "Nej. Rolff har ingen læsekvitteringer, ingen online-status og ingen “skriver…”-indikator."],
    ["Hvad gør AI-tonetjekket?", "Før en besked sendes, vurderer en AI-tjeneste tonen. Bliver den afvist, leveres den ikke. Hvis der er et konkret, roligt omformuleringsforslag, vises det; ellers vises intet forslag. Beskeden og korte uddrag (højst 300 tegn) af op til 5 tidligere beskeder sendes til tjenesten. I testen: kun opdigtede beskeder."],
    ["Hvilke sprog kan jeg skrive på?", "Rolff finder selv ud af, hvilket sprog du skriver på. Den kan også håndtere, at du blander flere sprog i samme besked eller endda i samme sætning. Filteret er dog mest præcist, når du holder dig til ét sprog."],
    ["Kan jeg låse Rolff med fingeraftryk eller kode?", "Ja. Under ⋮ → Lås Rolff kan du slå en lås til. Så låser du Rolff op med fingeraftryk, ansigt eller telefonens kode, når du åbner appen, og når den har været i baggrunden i den tid, du vælger (med det samme, 1 eller 5 minutter). Rolff gemmer hverken dit fingeraftryk eller dit ansigt – det er telefonen selv, der tjekker. Låsen gælder kun på den enhed, hvor du slår den til. Virker den ikke, kan du på låseskærmen vælge “Log ud og log ind igen” og bruge din e-mail og adgangskode. Låsen holder nysgerrige øjne ude, hvis nogen får fat i din oplåste telefon – den erstatter ikke telefonens egen skærmlås."],
    ["Kan jeg få notifikationer?", "Notifikationer er slået fra, indtil du selv slår dem til. Du kan vælge Ja eller Ikke nu på oversigten og ændre valget under ⋮ → Notifikationer. Notifikationen viser afsenderens navn (det du selv har kaldt personen, ellers personens e-mail), men aldrig beskedteksten. Når nogen accepterer din invitation, får du også besked. Du kan gøre en enkelt samtale lydløs i samtalens menu. Tilmeldingen fornyes automatisk, mens du bruger appen; har enheden ikke været brugt i 90 dage, skal du slå notifikationer til igen. På iPhone/iPad kræves iOS/iPadOS 16.4+ og hjemmeskærm-installation. Aktuelle modtagetider kontrolleres, når afsendelsen sættes i gang. En afsendelse, der allerede er sat i gang, kan stadig nå frem efter ændring af tider eller fravalg. Telefon og netværk kan forsinke eller undlade visning. Ingen garanti for præcist tidspunkt."],
    ["Hvad er modtagetider?", "I en samtale, hvor præcis to kan skrive (andre der kun læser, tæller ikke), kan du under ⋮ → Modtagetider vælge, hvornår på ugen nye beskeder i den samtale når frem til dig. Tiderne gælder kun den samtale. Beskeder uden for tiderne venter, til næste modtagetid – eller til du i samtalen trykker “Modtag beskeder nu”. Når flere end to kan skrive, vises muligheden ikke, og tiderne gælder ikke dér. Se “Når flere end to kan skrive i en chat”."],
    ["Hvordan kommer man ind i en samtale?", "Kun via invitation på e-mail. Når du inviterer til en ny samtale, oprettes den mellem jer to, og den inviterede ser kun beskeder fra efter, vedkommende er kommet med. Ekstra deltagere (fx advokat eller sagsbehandler) får først adgang, når alle i samtalen har godkendt, og de ser ingen beskeder fra før, de kom med."],
    ["Hvad er et kaldenavn?", "Et kaldenavn er et navn, du selv giver en person, så du kan genkende vedkommende. Kun du kan se det – personens profil og navn hos andre ændres ikke. Hold fingeren på en samtale for at ændre det. Du kan også give et kaldenavn, før personen har accepteret din invitation: det følger med, når invitationen tages imod, og personen kan aldrig se det. En invitation, der venter på accept, har ingen samtale at åbne endnu. Tryk eller hold fingeren på den for at ændre kaldenavn eller annullere invitationen."],
    ["Hvem kan se og skrive i samtalen?", "Under ⋮ → “Beskedfrekvens” (eller “Deltagere”, hvis flere end to kan skrive) ser du alle deltagere og deres rolle: Part, Læse og skrive eller Kun læse. Parterne kan fjerne ekstra deltagere eller gøre en skrivende deltager til kun læse. Skriveadgang kræver en ny invitation, som alle parter godkender. Du forlader samtalen under ⋮ → “Forlad samtalen”. Du kan udskrive samtalen først. Sætter du flueben i “Fjern samtalen helt fra min Rolff”, forsvinder den kun fra din liste – de andre har den stadig."],
    ["Hvad bliver blokeret?", "Rolff stopper beskeder, der kan opfattes som sårende eller unødigt kan provokere til vrede (tjekket af AI), beskeder med smileys i enhver form: emojis, tekst-smileys som :-) og :( og ord som «smiley» eller «emoji» (de misforstås let eller kan bruges til sarkasme – skriv det med ord; et 👍 på en besked er et fast svar, ikke tekst, og er tilladt), beskeder skrevet med store bogstaver (opleves som råb) og den samme besked sendt igen. Ved AI-/tone-afvisning kan du få et valgfrit, konkret omformuleringsforslag, når der er et relevant og roligt forslag («Brug forslag» kopierer det til skrivefeltet; du redigerer og sender selv, og det tjekkes igen). Hvis der ikke er et godt forslag, vises intet forslag. Forslag erstatter ikke ordblokliste, længde- eller frekvensgrænser. Stavefejl og ukendte egenavne er ikke i sig selv et problem. Hvis AI er usikker på beskedens afgørende mening, bliver du bedt om at præcisere den, før den kan sendes. Store begyndelsesbogstaver gør ikke krænkende ord til tilladte navne."],
    ["Hvordan blokerer jeg en samtale?", "Når præcis to kan skrive i samtalen (andre der kun læser, tæller ikke): tryk ⋮ → “Blokér samtale”. Så kan ingen længere sende beskeder i samtalen, heller ikke du selv, før du trykker “Afblokér”. Den anden får kun at vide, at beskeden ikke kan sendes – ikke hvem eller hvornår. Blokeringen udløber aldrig af sig selv. Når flere end to kan skrive, kan du ikke blokere hele samtalen. Slå lyden fra, eller forlad samtalen. Se “Når flere end to kan skrive i en chat”."],
    ["Hvad er “Blokerede ord”?", "Et valgfrit filter (slået fra som standard): Under ⋮ → “Blokerede ord” kan du tilføje enkeltord, udtryk på flere ord eller hele sætninger (op til 120 tegn), som ikke må nå frem til dig. Store/små bogstaver og accenter er ligegyldige (fx matcher “dårlig far” også “DÅRLIG FAR” og “darlig far”), og ordene skal stå i samme rækkefølge. Afslutter du med * (fx “pis*”), rammes også ord, der begynder sådan. Listen gælder den samtale, du står i, og er privat. Rammer en besked noget på listen, bliver den ikke leveret – afsenderen får at vide præcis hvilket ord eller udtryk, og at modtageren har blokeret det, og kan omformulere. Derfor skal du bekræfte det for hvert ord. Du kan fjerne ord igen når som helst."],
    ["Hvad er “Blokerede emner”?", "Under ⋮ → “Blokeringer” kan du blokere beskeder ud fra, hvad de handler om – også venlig eller neutral omtale. Skriv fx “omtaler mine forældre” eller “omtaler mit udseende”. “Mine” og “mit” betyder dig som modtager. Listen er privat: afsenderen får kun at vide, at du har blokeret et emne, ikke hvilket. Emner tjekkes af AI, som kan tage fejl; ved usikker betydning beder vi om præcisering, og der er ingen “send alligevel”. Dine emner sendes til AI-tjenesten sammen med beskeden; der er endnu ingen garanti om EU-behandling eller Zero Data Retention. Højst 20 emner."],
    ["Kan jeg begrænse hvor tit en person skriver?", "Ja. Åbn “Beskedfrekvens” og vælg, hvor ofte personen må sende dig beskeder: altid, højst 1 hvert minut, højst 1 hvert 5. minut, højst 1 i timen eller højst 1 i døgnet. Standard er “Altid”, altså ingen grænse. Det regnes fra personens seneste leverede besked til dig i alle jeres samtaler, hvor præcis to kan skrive; afviste beskeder tæller ikke, vedhæftninger tæller som en besked. For tidlige beskeder gemmes ikke, og afsenderen får at vide, hvornår der kan sendes igen. Muligheden er der kun, når præcis to kan skrive i chatten. Andre, der kun kan læse, tæller ikke. Se “Når flere end to kan skrive i en chat”."],
    ["Når flere end to kan skrive i en chat", "Beskedfrekvens, Modtagetider og Blokér (blokér samtale, blokerede ord og emner) kan kun bruges, når præcis to personer kan skrive i chatten. Personer, der kun kan læse med, tæller ikke – så to der skriver og en der kun læser, kan stadig bruge mulighederne. Når flere end to kan skrive, vises mulighederne ikke i den chat, og de gælder ikke dér. Eventuelle gemte indstillinger bliver husket og bruges igen, hvis I senere igen er præcis to der kan skrive."],
    ["Hvad kan de andre se om mig?", "Du logger ind med din e-mail. Din e-mail er også det navn, de andre i samtalen ser – du kan ikke selv vælge et andet navn. Hver person kan give dig et privat kaldenavn, som kun de selv ser (hold fingeren på samtalen). Glemt adgangskode: brug linket på login-siden eller under ⋮ → Konto. Skift e-mail eller adgangskode: ⋮ → Konto. Sletning af konto: ⋮ → Konto."],
    ["Hvad sker der med beskeder, hvis jeg sletter min konto?", "Rolff kan bruges som dokumentation. Det, du skriver og modtager, bliver hos de andre i samtalen – også hvis du senere sletter din konto. Du kan slette din egen kopi, men ikke kræve de andres slettet."],
    ["Hvordan kontakter jeg Rolff?", "Tryk ⋮ → “Kontakt”. Du vælger kategorien Feedback eller Problemer med Rolff-appen og skriver din besked. Det er også sådan, du skriver til kundeservice. Skriv ikke samtaleindhold eller personoplysninger, du ikke vil dele. Beskeden sendes til Rolff med dit bruger-id – ikke dine samtaler."],
    ["Hvordan rapporterer jeg noget?", "Tryk ⋮ i samtalen → “Rapportér”. Du vælger kategori, skriver selv hvad der er sket og kan markere de beskeder, du vil vedhæfte. Du ser en forhåndsvisning, og intet sendes før du bekræfter. Rapporten mailes til Rolff-teamet (kontakt: nicolaipetersen108@gmail.com) med dit bruger-id. Rolff gemmer kun kategori, tidspunkt og antal vedhæftede beskeder (til at begrænse misbrug) – ikke teksten. Der er ingen døgnvagt og ingen garanti for svar eller handling. Ved akut fare: ring 112 eller kontakt politiet (114)."],
    ["Hvad hvis filteret har taget fejl?", "Hold inde på en besked, du har modtaget, og vælg “Rapportér til Rolff-teamet”, hvis den er for grov. Hvis din egen besked blev stoppet ved en fejl, tryk “Fejl? Rapportér til Rolff-teamet” i boksen “Ikke sendt”. Du kan skrive en kort kommentar. Rolff gemmer beskedteksten og din kommentar, så teamet kan kigge på filteret. Det er ikke en nødalarm. Ved akut fare: ring 112."],
    ["Hvor ligger mine data, og hvor længe?", "På Supabase-servere i Frankfurt (EU). På denne enhed gemmes de seneste beskeder krypteret, så en samtale kan vises med det samme; de slettes, når du logger ud, skifter konto eller sletter kontoen. Dine beskeder gemmes, indtil du selv sletter dem eller kontoen; vil du have dem slettet automatisk efter en tid, vælger du det selv (5 år eller 1 år) sammen med sky-synk (kun Premium) under ⋮ → Privatliv og sletning. Der kan du også downloade alle dine data (én PDF-fil). Du sletter din konto under ⋮ → Konto (det sletter alle data med det samme og stopper abonnementet; den resterende periode går tabt, og en eventuel refusion sker via App Store eller Google Play. Lav en udskrift først, hvis du vil beholde noget). Vil du bare stoppe betalingen og beholde kontoen, vælg “Opsig abonnement” under ⋮ → Konto eller Abonnement; så løber planen til periodens slut. AI-tonetjekket sender i testen beskeden til en AI-tjeneste. Uden en aftale om nul-opbevaring kan tjenesten gemme indholdet i op til 30 dage til misbrugskontrol; det bruges ikke til træning. Vil du gøre indsigelse mod AI-behandlingen, så slet kontoen under ⋮ → Konto, eller skriv via Kontakt. Læs mere i privatlivspolitikken (⋮ → Privatlivspolitik)."],
    ["Bliver mine gamle beskeder slettet automatisk?", "Nej, ikke som standard. Dine beskeder gemmes, indtil du selv sletter dem eller din konto – også selvom du ikke åbner appen i lang tid. Vælger du selv en kortere tid (5 år eller 1 år) under ⋮ → Privatliv og sletning → Behold mine beskeder i, forsvinder ældre beskeder for dig, og de slettes fra serveren, når alle i samtalen har nået deres egen grænse. 3 dage før de første beskeder forsvinder, får du en mail – og en notifikation, hvis du har slået dem til – uden besked-indhold. Så kan du eksportere samtalen som PDF (i samtalen: ⋮ → Eksportér samtale) eller vælge en længere tid eller “Indtil jeg sletter dem”."],
    ["Kan jeg sende billeder og PDF'er?", "Ja, med planen “Premium” (79 kr./md.). Brug papirclipsen til at vælge et billede eller en PDF. Filvælgeren giver kun adgang til den valgte fil. En valgt fil sendes først, når du trykker på papirflyet. Du kan sende PNG, JPG, WebP, GIF (ikke animeret) og PDF (højst 4 MB og 5 sider). Du kan sende op til 5 vedhæftninger i døgnet (regnet over de seneste 24 timer). Før filen sendes, tjekker Rolff både billedet og al tekst i det – samme regler som beskeder. Er bare én linje sårende, eller er billedet upassende, bliver filen ikke sendt, og du får at vide hvorfor. Modtagerens blokerede ord gælder også tekst i filen. Under Blokeringer kan du slå fra, at den anden må sende dig fotos eller filer; afsenderen får så at vide, at den type ikke tages imod i samtalen – ikke om en besked er læst eller modtaget. Alle i samtalen kan se vedhæftninger, de modtager, uanset plan. Allerede sendte vedhæftninger bliver stående. Læsere kan ikke sende filer."],
    ["Hvad koster Rolff?", "Der er to betalte planer: “Standard” 49 kr./md. med højst 160 tegn pr. besked (én SMS-længde) og “Premium” 79 kr./md. med højst 480 tegn (tre SMS-længder) og sky-synk, så du kan bruge Rolff på flere enheder. Planen gælder dig som afsender, så to forældre kan have hver sin plan. Opgradering gælder straks, nedgradering fra næste periode. “Opsig abonnement” (under ⋮ → Konto eller Abonnement) beholder konto og data; planen løber til periodens slut, derefter uden betalt plan (samme muligheder som Standard). “Slet konto” sletter med det samme, og den resterende periode går tabt. I testversionen er skift og opsigelse en testfunktion uden betaling."],
    ["Hvem må bruge Rolff?", "Rolff er kun for personer, der er fyldt 18 år. Ved oprettelse skal du bekræfte det. Vil du gøre indsigelse mod AI-behandlingen, så slet kontoen under ⋮ → Konto, eller skriv via Kontakt."],
    ["Er det her den rigtige app?", "Nej, det er et testmiljø. Skriv kun opdigtede beskeder."],
  ] : [
    ["Can I see if my message was received or read?", "No. Rolff never shows whether a message was received or read. That is to protect against pressure and conflicts. You know a message has arrived when you get a reply."],
    ["Can the other person see if I read a message or am online?", "No. Rolff has no read receipts, no online status and no typing indicator."],
    ["What does the AI tone check do?", "Before a message is sent, an AI service assesses the tone. If rejected, it is not delivered. If there is a concrete, calm rewrite, it is shown; otherwise no suggestion is shown. The message and short excerpts (max 300 characters) of up to 5 earlier messages are sent to the service. In the test: synthetic messages only."],
    ["Which languages can I write in?", "Rolff works out by itself which language you write in. It can also handle you mixing several languages in the same message or even the same sentence. The filter is most precise, though, when you stick to one language."],
    ["Can I lock Rolff with a fingerprint or code?", "Yes. Under ⋮ → Lock Rolff you can turn on a lock. You then unlock Rolff with your fingerprint, face or the phone's code when you open the app, and when it has been in the background for the time you choose (straight away, 1 or 5 minutes). Rolff stores neither your fingerprint nor your face – the phone does the check itself. The lock only applies on the device where you turn it on. If it does not work, choose “Log out and log in again” on the lock screen and use your email and password. The lock keeps prying eyes out if someone gets hold of your unlocked phone – it does not replace the phone's own screen lock."],
    ["Can I get notifications?", "Notifications are off unless you turn them on. You can choose Yes or Not now on the overview and change this under ⋮ → Notifications. The notification shows the sender's name (the nickname you gave them, otherwise their email), but never the message text. When someone accepts your invitation, you are notified too. You can mute a single conversation in its menu. The registration is renewed automatically while you use the app; if the device has not been used for 90 days, turn notifications on again. iPhone/iPad requires iOS/iPadOS 16.4+ and a Home Screen installation. Current receive times are checked when dispatch is started. A dispatch already started may still arrive after changing times or opting out. Phone and network may delay or omit display. Exact timing is not guaranteed."],
    ["What are receive times?", "In a conversation where exactly two people can write (people who can only read do not count), you can choose, under ⋮ → Receive times, when during the week new messages in that conversation reach you. The times apply only to that conversation. Messages arriving outside your times wait until the next receive time – or until you tap “Receive messages now”. When more than two can write, the option is not shown, and the times do not apply there. See “When more than two people can write in a chat”."],
    ["How do people join a conversation?", "Only by e-mail invitation. When you invite someone to a new conversation, it is created for the two of you, and the invitee only sees messages from after joining. Extra participants (e.g. a lawyer or caseworker) only get access when everyone in the conversation has approved, and they see no messages from before they joined."],
    ["What is a nickname?", "A nickname is a name you give a person so you can recognise them. Only you can see it – their profile and their name for others are unchanged. Press and hold a conversation to change it. You can also give a nickname before the person has accepted your invitation: it carries over when the invitation is accepted, and the person can never see it. An invitation that is waiting for acceptance has no conversation to open yet. Tap or press and hold it to change the nickname or cancel the invitation."],
    ["Who can read and write in the conversation?", "Under ⋮ → “Message frequency” (or “Participants”, if more than two can write) you see everyone and their role: Party, Read and write or Read only. Parties can remove extra participants or make a writer read only. Write access needs a new invitation approved by all parties. You leave from ⋮ → “Leave conversation”. You can export a transcript first. Ticking “Remove the conversation completely from my Rolff” hides it only on your list – the others still have it."],
    ["What gets blocked?", "Rolff stops messages that may come across as hurtful or needlessly provoke anger (checked by AI), messages with smileys in any form: emojis, text emoticons such as :-) and :( and words like “smiley” or “emoji” (easily misread or used for sarcasm – use words; a 👍 on a message is a fixed reply, not text, and is allowed), messages in all caps (reads as shouting) and the same message sent twice. On AI/tone blocks you may get an optional concrete rewrite when there is a relevant, calm suggestion (“Use suggestion” copies it into the composer; you edit and send yourself, and it is checked again). If there is no good suggestion, none is shown. Suggestions do not override blocked words, length or frequency limits. Spelling errors and unfamiliar proper names alone are not a problem. If AI cannot understand the core meaning sufficiently, you are asked to clarify before sending. Capitalizing offensive words does not exempt them as names."],
    ["How do I block a conversation?", "When exactly two people can write in the conversation (people who can only read do not count): tap ⋮ → “Block conversation”. No one can send messages there, including you, until you tap “Unblock”. The other person is only told the message cannot be sent – not who or when. A block never expires by itself. When more than two can write, you cannot block the whole conversation. Mute it, or leave. See “When more than two people can write in a chat”."],
    ["What are “Blocked words”?", "An optional filter (off by default): under ⋮ → “Blocked words” you can add single words, multi-word expressions or whole sentences (up to 120 characters) that must not reach you. Case and accents are ignored, and words must appear in the same order. Ending with * (e.g. “pis*”) also matches words starting that way. The list applies to the current conversation and is private. If a message hits it, it is not delivered – the sender is told exactly which word or phrase and that the recipient blocked it, and can rephrase. That is why you confirm each word. You can remove words at any time."],
    ["What are “Blocked topics”?", "Under ⋮ → “Blocking lists” you can block messages by what they are about – including friendly or neutral mentions. Try “mentions my parents” or “mentions my appearance”. “My” means you as the recipient. The list is private: the sender is only told that you have blocked a topic, not which one. Topics are checked by AI, which can make mistakes; if the meaning is uncertain we ask for clarification, and there is no “send anyway”. Your topics are sent to the AI service with the message; EU processing and Zero Data Retention are not yet guaranteed. Up to 20 topics."],
    ["Can I limit how often a person writes?", "Yes. Open “Message frequency” and choose how often the person may send you messages: always, at most 1 every minute, at most 1 every 5 minutes, at most 1 an hour or at most 1 a day. The default is “Always”, i.e. no limit. It counts from the person's latest delivered message to you in any of your conversations where exactly two people can write; rejected messages do not count; attachments count as a message. Early messages are not stored and the sender is told when they can send again. The option is only there when exactly two people can write in the chat. People who can only read do not count. See “When more than two people can write in a chat”."],
    ["When more than two people can write in a chat", "Message frequency, receive times and Block (block conversation, blocked words and topics) only work when exactly two people can write in the chat. People who can only read along do not count – so two who write and one who only reads can still use the options. When more than two can write, the options are not available in that chat, and they do not apply there. Any saved settings are kept and used again if it later goes back to exactly two people who can write."],
    ["Who can add an extra person to a conversation?", "Anyone can invite the other parent when creating a conversation. Adding an extra person (e.g. a lawyer) requires that YOU, the inviter, are on “Premium” (79 DKK/month). Other members and the invitee may be on Standard. If you downgrade later, existing members stay."],
    ["What can others see about me?", "You log in with your e-mail. Your e-mail is also the name others in the conversation see – you cannot choose a different name yourself. Each person can give you a private nickname that only they see (press and hold the conversation). Forgot password: use the link on the login page or under ⋮ → Account. Change e-mail or password: ⋮ → Account. Account deletion: ⋮ → Account."],

    ["What happens to messages if I delete my account?", "Rolff can be used as a record. What you write and receive stays with the others in the conversation – even if you later delete your account. You can delete your own copy, but you cannot require the others' copy to be deleted."],    ["How do I contact Rolff?", "Tap ⋮ → “Contact”. Choose the category Feedback or Problems with the Rolff app and write your message. This is also how you reach customer service. Do not write conversation content or personal data you do not want to share. The message is sent to Rolff with your user id – not your conversations."],
    ["How do I report something?", "Tap ⋮ in the conversation → “Report”. You choose a category, write what happened and can tick the messages you want to attach. You see a preview and nothing is sent until you confirm. The report is e-mailed to the Rolff team (contact: nicolaipetersen108@gmail.com) with your user id. Rolff stores only category, time and number of attached messages (to limit abuse) – not the text. There is no 24/7 staff and no guarantee of a reply or action. In an emergency: call 112, or contact the police (114)."],
    ["What if the filter got it wrong?", "Press and hold a message you have received and choose “Report to the Rolff team” if it is too harsh. If your own message was stopped by mistake, tap “Mistake? Report to the Rolff team” on the “Not sent” box. You can add a short comment. Rolff stores the message text and your comment so the team can look at the filter. This is not an emergency alert. In an emergency: call 112."],
    ["Where is my data, and for how long?", "On Supabase servers in Frankfurt (EU). Recent messages are also stored encrypted on this device so a conversation can appear at once; they are deleted when you log out, switch accounts or delete the account. Your messages are kept until you delete them or the account; if you want them deleted automatically after some time, you choose that yourself (5 years or 1 year), together with cloud sync (Premium only), under ⋮ → Privacy and deletion, where you can also download all your data (a single PDF file). You delete your account under ⋮ → Account (this deletes all data immediately and ends the subscription; any remaining paid period is lost, and refunds are handled by the App Store or Google Play. Make a transcript first if you want to keep anything). To stop payment and keep the account, choose “Cancel subscription” under ⋮ → Account or Plan; the plan then runs until the period ends. During testing, the AI tone check sends the message to an AI service. Without a zero-retention agreement the service may keep the content for up to 30 days for abuse monitoring; it is not used for training. To object to the AI processing, delete your account under ⋮ → Account, or write via Contact. See the privacy policy (⋮ → Privacy policy)."],
    ["Are my old messages deleted automatically?", "No, not by default. Your messages are kept until you delete them or your account – even if you do not open the app for a long time. If you choose a shorter time yourself (5 years or 1 year) under ⋮ → Privacy and deletion → Keep my messages for, older messages disappear for you and are deleted from the server once everyone in the conversation has reached their own limit. 3 days before the first messages disappear you get an e-mail – and a notification, if you have turned them on – without any message content. Then you can export the conversation as a PDF (in the conversation: ⋮ → Export conversation) or choose a longer time or “Until I delete them”."],
    ["Can I send images and PDFs?", "Yes, with the “Premium” plan (79 DKK/month). Use the paperclip to choose a photo or a PDF. The file picker grants access only to your chosen file. Nothing is sent until you press the paper plane. PNG, JPG, WebP, GIF (not animated) and PDF (max 4 MB, 5 pages). You can send up to 5 attachments per day (counted over the last 24 hours). Before sending, Rolff checks the image and all text in it with the same rules as messages. If one line is hurtful or the image is inappropriate, it is not sent and you are told why. The recipient's blocked words also apply to text in the file. Under Blocking lists you can decline photos or files from the other person; the sender is then told that that type is not accepted in the conversation — not whether a message was read or delivered. Everyone can view attachments they receive, whatever their plan. Attachments already sent stay in the conversation. Readers cannot send files."],
    ["What does Rolff cost?", "Two paid plans: “Standard” 49 DKK/month with up to 160 characters per message (one SMS length) and “Premium” 79 DKK/month with up to 480 (three SMS lengths) and cloud sync, so you can use Rolff on several devices. The plan applies to you as sender, so two parents may have different plans. Upgrades apply immediately, downgrades from the next period. “Cancel subscription” (under ⋮ → Account or Plan) keeps the account and data; the plan runs until the period ends, then you have no paid plan (same capabilities as Standard). “Delete account” deletes immediately, and any remaining period is lost. In the test version switching and cancellation are a test feature without payment."],
    ["Who may use Rolff?", "Rolff is only for people aged 18 or older. You confirm this when you create an account. To object to the AI processing, delete your account under ⋮ → Account, or write via Contact."],
    ["Is this the real app?", "No, this is a test environment. Write made-up messages only."],
  ];
  const [open, setOpen] = useState<string | null>(null);
  const uid = useId();
  const hold = useRef<{ btn: HTMLElement; top: number } | null>(null);

  useLayoutEffect(() => {
    const h = hold.current;
    if (!h) return;
    const pin = () => {
      const sheet = h.btn.closest(".sheet") as HTMLElement | null;
      if (!sheet) return;
      const scroller = cardScroller(sheet)!;
      const head = sheet.querySelector(".sheethead") as HTMLElement | null;
      const minTop = head ? head.getBoundingClientRect().bottom + 4 : Number.NEGATIVE_INFINITY;
      const want = Math.max(h.top, minTop);
      const now = h.btn.getBoundingClientRect().top;
      if (now !== want) scroller.scrollTop += now - want;
    };
    pin();
    const reduced = typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduced || typeof requestAnimationFrame !== "function") {
      hold.current = null;
      return;
    }
    const t0 = performance.now();
    let raf = 0;
    const step = () => {
      pin();
      if (performance.now() - t0 < 320) raf = requestAnimationFrame(step);
      else hold.current = null;
    };
    raf = requestAnimationFrame(step);
    return () => cancelAnimationFrame(raf);
  }, [open]);

  return (
    <div className="faq">
      {qa.map(([q, a], i) => {
        const isOpen = open === q;
        const btnId = `${uid}-q${i}`;
        const panelId = `${uid}-p${i}`;
        return (
          <div className={isOpen ? "faq-item is-open" : "faq-item"} key={q}>
            <button type="button" id={btnId} className="faq-q" aria-expanded={isOpen} aria-controls={panelId} onClick={(e) => {
              hold.current = { btn: e.currentTarget, top: e.currentTarget.getBoundingClientRect().top };
              setOpen((cur) => (cur === q ? null : q));
            }}>{q}</button>
            <div className="faq-a" id={panelId} role="region" aria-labelledby={btnId} inert={!isOpen} aria-hidden={!isOpen}>
              <div className="faq-a-inner"><p>{a}</p></div>
            </div>
          </div>
        );
      })}
    </div>
  );
}

export const evidenceNote = (lang: Lang) => lang === "da"
  ? "Vigtigt: Rolff er lavet til at kunne bruges som dokumentation. Det, du skriver og modtager, bliver hos de andre i samtalen – også hvis du senere sletter din konto. Du kan slette din egen kopi, men ikke kræve de andres slettet."
  : "Important: Rolff is designed to serve as a record. What you write and receive stays with the others in the conversation – even if you later delete your account. You can delete your own copy, but you cannot require the others' copy to be deleted.";

function MyDataExport({ lang, email, onForgot }: { lang: Lang; email: string; onForgot: (email: string) => void }) {
  const da = lang === "da";
  const [pw, setPw] = useState(""); const [st, setSt] = useState<"" | "busy" | "ok" | "wrong" | "limit" | "err" | "nopw">("");
  const go = async (e: React.FormEvent) => {
    e.preventDefault(); if (st === "busy") return;
    if (!pw) { setSt("nopw"); focusField(document.getElementById("xpw")); return; }
    setSt("busy");
    let r; try { r = await callFn("export-data", { password: pw }); } catch { r = { status: 0, data: null as any }; }
    setPw("");
    if (r.status !== 200) { setSt(r.status === 403 ? "wrong" : r.status === 429 ? "limit" : "err"); return; }
    const pdf = myDataPdf(r.data.data, da);
    const url = URL.createObjectURL(new Blob([pdf as BlobPart], { type: "application/pdf" }));
    const a = document.createElement("a"); a.href = url; a.download = `rolff-mine-data-${new Date().toISOString().slice(0, 10)}.pdf`; a.click();
    setTimeout(() => URL.revokeObjectURL(url), 5000); setSt("ok");
  };
  return (
    <form noValidate onSubmit={go}>
      <h3 id="export" className="psec-h">{da ? "Download mine data" : "Download my data"}</h3>
      <p className="meta">{da ? "Hent en kopi af dine data: konto, indstillinger, dine samtaler (det, du selv kan se), kaldenavne, blokerede ord, invitationer, samtykker, feedback og metadata. Filen er én PDF, som laves på din enhed. Højst 1 gang i døgnet." : "Get a copy of your data: account, settings, your conversations (what you can see yourself), nicknames, blocked words, invitations, consents, feedback and metadata. The file is a single PDF, made on your device. At most once a day."}</p>
      <label htmlFor="xpw">{da ? "Bekræft med din adgangskode" : "Confirm with your password"}</label>
      <CurrentPasswordField id="xpw" lang={lang} value={pw} onChange={(v) => { setPw(v); if (st === "nopw" || st === "wrong") setSt(""); }} email={email} onForgot={onForgot} wrong={st === "wrong"} errorId="xpw-err" hint={st === "nopw" ? (da ? "Skriv din adgangskode for at downloade." : "Enter your password to download.") : undefined} hintId="xpw-hint" />
      <div className="row end"><button type="submit" disabled={st === "busy"} aria-disabled={!pw || undefined}>{da ? "Download" : "Download"}</button></div>
      {st === "ok" && <p className="meta" role="status">{da ? "Downloadet." : "Downloaded."}</p>}
      {st === "limit" && <p className="err" role="alert">{da ? "Højst 1 gang i døgnet." : "At most once a day."}</p>}
      {st === "err" && <p className="err" role="alert">{da ? "Kunne ikke hente data." : "Could not fetch data."}</p>}
    </form>);
}

export const RETENTION_BULLETS = {
  da: [
    "Som standard beholder du dine beskeder, indtil du selv sletter dem eller din konto.",
    "Vælger du en kortere tid, forsvinder ældre beskeder for dig.",
    "De slettes først fra serveren, når alle i samtalen har nået deres egen grænse. Den anden beholder sin kopi, hvis vedkommende har valgt længere tid.",
    "3 dage før får du en mail (og en notifikation, hvis de er slået til).",
    "Vil du gemme samtalen? Tryk ⋮ i samtalen → Eksportér samtale, eller vælg en længere tid.",
  ],
  en: [
    "By default you keep your messages until you delete them or your account.",
    "If you choose a shorter time, older messages disappear for you.",
    "They are only deleted from the server once everyone in the conversation has reached their own limit. The other person keeps their copy if they chose a longer time.",
    "3 days before, you get an e-mail (and a notification, if they are turned on).",
    "Want to save the conversation? Tap ⋮ in the conversation → Export conversation, or choose a longer time.",
  ],
} as const;

function PrivacyPanel({ lang, openPlans, onForgot }: { lang: Lang; openPlans: () => void; onForgot: (email: string) => void }) {
  const da = lang === "da";
  const [email, setEmail] = useState("");
  useEffect(() => { supabase.auth.getUser().then(({ data }) => setEmail(data.user?.email ?? "")); }, []);
  const [p, setP] = useState<{ cloud_sync: boolean; retention: string } | null>(null);
  const [plan, setPlan] = useState<string | null>(() => peekCard<{ plan: string } | null>("plan")?.plan ?? null);
  useEffect(() => {
    supabase.rpc("get_my_privacy").then(({ data }) => setP(((data as any[]) ?? [])[0] ?? null));
    supabase.rpc("get_my_plan").then(({ data, error }) => {
      const v = ((data as any[]) ?? [])[0];
      if (!error && v?.plan) setPlan(v.plan);
      else setPlan((cur) => cur ?? "text");
    });
  }, []);
  const premium = plan === "text_attachments";
  const saveData = async (n: NonNullable<typeof p>) => {
    if (n.cloud_sync && !premium) return;
    setP(n);
    await supabase.rpc("set_my_data_prefs", { p_cloud_sync: n.cloud_sync, p_retention: n.retention });
    const uid = (await supabase.auth.getSession()).data.session?.user.id;
    if (uid && (n.retention === "1y" || n.retention === "5y" || n.retention === "unlimited")) {
      await cacheSetPrefs(uid, n.retention);
      await pruneCached(uid, n.retention);
    }
  };
  return (
    <div className="privacy">
      <section className="psec" aria-labelledby="data">
      <h3 id="data" className="psec-h">{da ? "Opbevaring og synkronisering" : "Retention and sync"}</h3>
      {p && <>
        <label htmlFor="ret">{da ? "Behold mine beskeder i" : "Keep my messages for"}</label>
        <select id="ret" value={p.retention} onChange={(e) => saveData({ ...p, retention: e.target.value })}>
          <option value="unlimited">{da ? "Indtil jeg sletter dem (standard)" : "Until I delete them (default)"}</option><option value="5y">{da ? "5 år" : "5 years"}</option><option value="1y">{da ? "1 år" : "1 year"}</option></select>
        <BulletList items={RETENTION_BULLETS[lang]} />
        <div className="sync-opt">
        <CheckRow checked={premium && p.cloud_sync} disabled={!premium} onChange={(v) => saveData({ ...p, cloud_sync: v })} label={da ? "Sky-synk (brug Rolff på flere enheder)" : "Cloud sync (use Rolff on several devices)"} />
        {!premium && <p className="meta sync-premium-note"><strong>{da ? "Kun Premium." : "Premium only."}</strong>{" "}<button type="button" className="textbtn strong" onClick={openPlans}>{da ? "Opgradér til Premium" : "Upgrade to Premium"}</button></p>}
        </div>
        <p className="meta">{premium
          ? (da ? "Valgfrit og slået fra, til du selv slår det til. Ændringen gemmes med det samme. I denne testversion ligger dine beskeder altid på en server i EU (Frankfurt), uanset hvad du vælger. I mobilappen betyder “fra”, at serveren kun gemmer en besked, indtil den er leveret, og at din synk-kopi og -nøgle slettes straks. Modpartens kopi røres ikke. Mister du Premium, slås sky-synk fra automatisk med samme virkning." : "Optional and off until you turn it on. The change is saved right away. In this test version your messages are always stored on a server in the EU (Frankfurt), whatever you choose. In the mobile app, “off” means the server only keeps a message until it has been delivered, and your sync copy and key are deleted immediately. The other party’s copy is not touched. If you leave Premium, cloud sync turns off automatically with the same effect.")
          : (da ? "I denne testversion ligger dine beskeder altid på en server i EU (Frankfurt). I mobilappen betyder “fra”, at serveren kun gemmer en besked, indtil den er leveret." : "In this test version your messages are always stored on a server in the EU (Frankfurt). In the mobile app, “off” means the server only keeps a message until it has been delivered.")}</p></>}
      </section>
      <section className="psec"><MyDataExport lang={lang} email={email} onForgot={onForgot} /></section>
    </div>
  );
}

function DeleteAccountSection({ lang, email, onForgot }: { lang: Lang; email: string; onForgot: (email: string) => void }) {
  const da = lang === "da";
  const [pw, setPw] = useState(""); const [ok, setOk] = useState(false); const [transcript, setTranscript] = useState(true);
  const [state, setState] = useState<"" | "busy" | "wrong" | "err" | "export" | "nopw" | "noack">("");
  const del = async (e: React.FormEvent) => {
    e.preventDefault(); if (state === "busy") return;
    if (!pw) { setState("nopw"); focusField(document.getElementById("delpw")); return; }
    if (!ok) { setState("noack"); focusField(document.getElementById("delack")); return; }
    setState("busy");
    let r; try { r = await callFn("delete-account", { password: pw, email_transcript: transcript, lang }); } catch { r = { status: 0, data: null as any }; }
    if (r.status !== 200) { setState(r.status === 403 ? "wrong" : r.data?.error === "export_failed" || r.status === 502 ? "export" : "err"); return; }
    try { localStorage.clear(); sessionStorage.clear(); if ("caches" in window) for (const k of await caches.keys()) await caches.delete(k);
      const dbs = (indexedDB as any).databases ? await (indexedDB as any).databases() : []; for (const d of dbs) if (d.name) indexedDB.deleteDatabase(d.name); } catch { /* best effort */ }
    setPushOwner(null); await cacheClear(); await supabase.auth.signOut({ scope: "local" }); location.replace(location.pathname + "?deleted=1");
  };
  return (
    <div className="privacy account-delete">
      <section className="psec danger-card" aria-labelledby="delete">
      <h3 id="delete" className="psec-h">{da ? "Slet konto" : "Delete account"}</h3>
      <p className="meta">{da
        ? "Sletningen sker med det samme og fjerner din konto og alle data i appen – blandt andet indstillinger, kaldenavne, farver og feedback på serveren samt alt, Rolff har gemt på denne enhed. Det er ikke kun en deaktivering og kan ikke fortrydes. Den resterende periode på et betalt abonnement går tabt. En eventuel refusion sker via App Store eller Google Play; Rolff kan ikke betale beløbet tilbage. Vil du beholde kontoen og bruge perioden færdig, så vælg i stedet “Opsig abonnement”. Hvis du vil beholde noget, skal du først lave en udskrift (i samtalen: ⋮ → Eksportér samtale) eller hente en kopi af dine data. Der er endnu ingen betaling via App Store eller Google Play; testabonnementet ophører med kontoen. Hvis du senere har et abonnement via Apple, skal du selv opsige det hos Apple (Indstillinger eller apps.apple.com/account/subscriptions), ellers kan betalingen fortsætte. Via Google Play: Play Butik → Betalinger og abonnementer."
        : "Deletion is immediate and removes your account and all data in the app – including settings, nicknames, colours and feedback on the server, plus everything Rolff stored on this device. This is not a mere deactivation and cannot be undone. Any remaining paid period is lost. Refunds are handled by the App Store or Google Play; Rolff cannot refund the amount. To keep the account and finish the period, choose “Cancel subscription” instead. If you want to keep anything, first make a transcript (in the conversation: ⋮ → Export conversation) or download a copy of your data. There is not yet any App Store or Google Play billing; the test plan ends with the account. If you later have a subscription billed by Apple, you must cancel it with Apple (Settings or apps.apple.com/account/subscriptions), or billing may continue. Via Google Play: Play Store → Payments & subscriptions."}</p>
      <p className="notice">{evidenceNote(lang)}</p>
      <form noValidate onSubmit={del}>
        <label htmlFor="delpw">{da ? "Bekræft med din adgangskode" : "Confirm with your password"}</label>
        <CurrentPasswordField id="delpw" lang={lang} value={pw} onChange={(v) => { setPw(v); if (state !== "busy" && state !== "noack") setState(""); }} email={email} onForgot={onForgot} wrong={state === "wrong"} errorId="delpw-err" hint={state === "nopw" ? (da ? "Skriv din adgangskode for at slette kontoen." : "Enter your password to delete your account.") : undefined} hintId="delpw-hint" />
        <CheckRow id="delexport" checked={transcript} onChange={setTranscript} label={da ? "Send mig en fuld udskrift af alle mine samtaler, før kontoen slettes" : "Email me a full transcript of all my conversations before my account is deleted"} />
        <p className="meta">{da ? "Udskriften sendes til din e-mail. Hvis afsendelsen ikke lykkes, slettes kontoen ikke." : "The transcript is sent to your e-mail. If sending fails, your account is not deleted."}</p>
        <CheckRow id="delack" checked={ok} onChange={(v) => { setOk(v); if (v && state === "noack") setState(""); }} label={da ? "Jeg forstår, at sletningen er endelig." : "I understand that deletion is final."} attention={state === "noack"} describedBy={state === "noack" ? "delack-hint" : undefined} />
        {state === "noack" && <p id="delack-hint" className="field-hint" role="alert">{da ? "Sæt flueben i ”Jeg forstår …” for at slette." : "Tick “I understand …” to delete."}</p>}
        <div className="row end"><button type="submit" className="danger" disabled={state === "busy"} aria-disabled={!ok || !pw || undefined}>{da ? "Slet konto, slet alle data og opsig abonnement" : "Delete account, delete all data and cancel subscription"}</button></div>
        {state === "export" && <p className="err" role="alert">{da ? "Udskriften kunne ikke sendes. Kontoen er ikke slettet. Prøv igen, eller fjern fluebenet hvis du vil slette uden udskrift." : "The transcript could not be sent. Your account has not been deleted. Try again, or untick the box if you want to delete without a transcript."}</p>}
        {state === "err" && <p className="err" role="alert">{da ? "Sletningen mislykkedes. Prøv igen." : "Deletion failed. Please try again."}</p>}
      </form>
      </section>
    </div>
  );
}
/** Checkbox in Rolff's theme colours with a full-row tap target (native input kept for a11y). */
function CheckRow({ checked, onChange, label, id, attention, describedBy, disabled }: { checked: boolean; onChange: (v: boolean) => void; label: string; id?: string; attention?: boolean; describedBy?: string; disabled?: boolean }) {
  return <label className={attention ? "check-row needs-attention" : disabled ? "check-row is-disabled" : "check-row"}><input id={id} type="checkbox" className="check" checked={checked} disabled={disabled} aria-invalid={attention || undefined} aria-describedby={describedBy} onChange={(e) => { if (!disabled) onChange(e.target.checked); }} /><span>{label}</span></label>;
}

export const emailVisibleNote = (lang: Lang) => lang === "da"
  ? "De andre i samtalen ser din e-mail. De kan selv give dig et privat kaldenavn, som kun de ser. Du logger altid ind med din e-mail."
  : "Others in the conversation see your e-mail. They can give you a private nickname that only they see. You always log in with your e-mail.";
export const REPORT_CATS: [string, string, string][] = [["harassment", "Chikane/trusler", "Harassment/threats"], ["inappropriate", "Upassende indhold", "Inappropriate content"], ["child_safety", "Børns sikkerhed", "Child safety"], ["other", "Andet", "Other"]];
export const reportHonesty = (da: boolean) => da
  ? "Ingen døgnvagt. Er nogen i akut fare, så ring 112."
  : "No 24/7 staff. If anyone is in immediate danger, call 112.";
const REPORT_MAX = 2000, REPORT_MAX_MSGS = 20; // also enforced by the report Edge function / submit_report
function reportTime(iso: string, da: boolean) {
  return new Intl.DateTimeFormat(da ? "da-DK" : "en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23" }).format(new Date(iso));
}
function ClampText({ text, da }: { text: string; da: boolean }) {
  const [open, setOpen] = useState(false); const long = text.length > 90 || text.includes("\n");
  return <><span className={open ? "rm-body" : "rm-body clamp2"}>{text}</span>{long && <button type="button" className="textbtn rm-more" aria-expanded={open} onClick={(e) => { e.preventDefault(); e.stopPropagation(); setOpen(!open); }}>{open ? (da ? "Vis mindre" : "Show less") : (da ? "Vis mere" : "Show more")}</button>}</>;
}
function ReportForm({ lang, conv, msgs, who, onStep, done }: { lang: Lang; conv: string; msgs: Msg[]; who: (m: Msg) => string; onStep: (s: "edit" | "preview") => void; done: () => void }) {
  const da = lang === "da";
  const [cat, setCat] = useState("harassment"); const [body, setBody] = useState(""); const [sel, setSel] = useState<string[]>([]);
  const [step, setStepRaw] = useState<"edit" | "preview">("edit");
  const [busy, setBusy] = useState(false); const [err, setErr] = useState<"" | "err" | "limit">(""); const [nudge, setNudge] = useState(false);
  const busyRef = useRef(false); const rootRef = useRef<HTMLDivElement>(null);
  const setStep = (s: "edit" | "preview") => { setStepRaw(s); onStep(s); setErr(""); requestAnimationFrame(() => { resetCardScroll(rootRef.current); }); };
  // Newest first; only the last 50 are offered.
  const list = msgs.slice(-50).reverse();
  const chosen = msgs.filter((m) => sel.includes(m.id)).reverse();
  const text = (m: Msg) => m.body?.trim() || (m.att_name ? (da ? `[Vedhæftning: ${m.att_name}]` : `[Attachment: ${m.att_name}]`) : "–");
  const ready = !!cat && (!!body.trim() || sel.length > 0);
  const catLabel = REPORT_CATS.find((c) => c[0] === cat)![da ? 1 : 2];
  const send = async () => {
    if (busyRef.current) return; busyRef.current = true; setBusy(true); setErr("");
    let r; try { r = await callFn("report", { conversation_id: conv, category: cat, body: body.trim(), message_ids: sel }); } catch { r = { status: 0, data: null as any }; }
    busyRef.current = false; setBusy(false);
    if (r.status === 200) { done(); showToast(da ? "Rapporten er sendt" : "The report has been sent", { tone: "success", at: "top", ms: 3500 }); }
    else setErr(r.status === 429 ? "limit" : "err");
  };
  const meta = (m: Msg) => <span className="rm-meta">{who(m)} · <time dateTime={m.created_at}>{reportTime(m.created_at, da)}</time></span>;
  if (step === "preview") return (
    <div className="report" ref={rootRef}>
      <p className="meta">{da ? "Tjek rapporten. Det her sendes:" : "Check the report. This is what is sent:"}</p>
      <dl className="report-summary">
        <div className="rs-row"><dt>{da ? "Kategori" : "Category"}</dt><dd><span className="chip">{catLabel}</span></dd></div>
        <div className="rs-row"><dt>{da ? "Beskrivelse" : "Description"}</dt><dd className="rs-body">{body.trim() || "–"}</dd></div>
        <div className="rs-row"><dt>{da ? `Vedhæftede beskeder (${chosen.length})` : `Attached messages (${chosen.length})`}</dt>
          <dd>{chosen.length ? <ul className="rs-quotes">{chosen.map((m) => <li key={m.id}>{meta(m)}<ClampText text={text(m)} da={da} /></li>)}</ul> : <span className="meta">{da ? "Ingen" : "None"}</span>}</dd></div>
      </dl>
      <p className="meta rs-foot">{da ? "Sendes sammen med dit bruger-id og samtale-id. I rapporten står afsenderne af vedhæftede beskeder med deres e-mail." : "Sent together with your user id and conversation id. In the report, senders of attached messages are shown by their email."}</p>
      {err === "limit" && <p className="err" role="alert">{da ? "Du kan højst sende 3 rapporter pr. døgn." : "At most 3 reports per day."}</p>}
      {err === "err" && <p className="err" role="alert">{da ? "Kunne ikke sende. Prøv igen senere." : "Could not send. Try again later."}</p>}
      <div className="sheet-actions two">
        <button type="button" className="ghost" disabled={busy} onClick={() => setStep("edit")}>{da ? "Ret" : "Edit"}</button>
        <button type="button" className="danger" disabled={busy} aria-busy={busy || undefined} onClick={send}>{busy ? (da ? "Sender…" : "Sending…") : (da ? "Bekræft og send rapport" : "Confirm and send report")}</button>
      </div>
    </div>);
  return (
    <div className="report" ref={rootRef}><form noValidate onSubmit={(e) => { e.preventDefault(); if (ready) setStep("preview"); else { setNudge(true); focusField(document.getElementById("rb")); } }}>
      <p className="notice compact" role="note">{reportHonesty(da)}</p>
      <label htmlFor="rc">{da ? "Kategori" : "Category"}</label>
      <select id="rc" value={cat} onChange={(e) => setCat(e.target.value)}>{REPORT_CATS.map(([k, d, en]) => <option key={k} value={k}>{da ? d : en}</option>)}</select>
      <label htmlFor="rb">{da ? "Beskriv hvad der er sket" : "Describe what happened"}</label>
      <textarea id="rb" name="report-description" autoComplete="off" className="fixed-text" maxLength={REPORT_MAX} rows={5} aria-describedby={nudge && !ready ? "rb-count report-hint" : "rb-count"} aria-invalid={nudge && !ready || undefined} value={body} onChange={(e) => setBody(e.target.value.slice(0, REPORT_MAX))} />
      <p id="rb-count" className="meta char-count" aria-live="polite">{body.length}/{REPORT_MAX}</p>
      <div className="rm-head"><span className="rm-title">{da ? "Vedhæft beskeder (valgfrit)" : "Attach messages (optional)"}</span><span className="meta" aria-live="polite">{da ? `Valgt ${sel.length} af højst ${REPORT_MAX_MSGS}` : `Selected ${sel.length} of max ${REPORT_MAX_MSGS}`}</span></div>
      <p className="meta rm-sub">{da ? "Nyeste øverst. Kun dem, du markerer, sendes." : "Newest first. Only those you tick are sent."}</p>
      {list.length ? <div className="report-msgs-shell"><ul className="report-msgs" aria-label={da ? "Beskeder" : "Messages"}>{list.map((m) => { const on = sel.includes(m.id); const full = !on && sel.length >= REPORT_MAX_MSGS; return <li key={m.id}>
        <label className={`check-row report-msg${full ? " is-disabled" : ""}`}><input type="checkbox" className="check" checked={on} disabled={full} onChange={(e) => setSel(e.target.checked ? (sel.length < REPORT_MAX_MSGS ? [...sel, m.id] : sel) : sel.filter((x) => x !== m.id))} />
          <span className="rm-text">{meta(m)}<span className="rm-body clamp2">{text(m)}</span></span></label></li>; })}</ul></div>
        : <p className="meta">{da ? "Ingen beskeder i samtalen endnu." : "No messages in this conversation yet."}</p>}
      <div className="sheet-actions end">
        {!ready && <p id="report-hint" className={nudge ? "field-hint" : "meta"} role={nudge ? "alert" : undefined}>{da ? "Skriv hvad der er sket, eller vælg mindst én besked." : "Describe what happened, or pick at least one message."}</p>}
        <button type="submit" aria-disabled={!ready || undefined}>{da ? "Se forhåndsvisning" : "Preview"}</button>
      </div>
    </form></div>);
}

const FEEDBACK_MAX = 2000; // also enforced by the feedback Edge function and a DB check
function FeedbackForm({ lang }: { lang: Lang }) {
  const da = lang === "da";
  const [cat, setCat] = useState("feedback"); const [body, setBody] = useState(""); const [state, setState] = useState<"" | "busy" | "ok" | "err" | "limit" | "empty">("");
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); if (state === "busy") return;
    if (!body.trim()) { setState("empty"); focusField(document.getElementById("fb")); return; }
    setState("busy");
    let r; try { r = await callFn("feedback", { category: cat, body: body.trim() }); } catch { r = { status: 0, data: null as any }; }
    if (r.status === 200) { setState("ok"); setBody(""); } else setState(r.status === 429 ? "limit" : "err");
  };
  return (
    <form noValidate onSubmit={submit}>
      <p className="meta">{da ? "Her kan du give feedback og kontakte kundeservice, hvis du har problemer med Rolff-appen. Skriv ikke samtaleindhold eller personoplysninger, du ikke vil dele. Beskeden sendes til Rolff sammen med dit bruger-id – ikke dine samtaler." : "You can send feedback and reach customer service if you have problems with the Rolff app. Do not write conversation content or personal data you do not want to share. Your message is sent to Rolff with your user id – not your conversations."}</p>
      <label htmlFor="fc">{da ? "Kategori" : "Category"}</label>
      <select id="fc" value={cat} onChange={(e) => setCat(e.target.value)}><option value="feedback">Feedback</option><option value="app_problem">{da ? "Problemer med Rolff-appen" : "Problems with the Rolff app"}</option></select>
      <label htmlFor="fb">{da ? "Din besked" : "Your message"}</label>
      <textarea id="fb" name="feedback" autoComplete="off" className="feedback-text" rows={6} maxLength={FEEDBACK_MAX} required aria-invalid={state === "empty" || undefined} aria-describedby={state === "empty" ? "fb-count fb-hint" : "fb-count"} value={body} onChange={(e) => { setBody(e.target.value); setState(""); }} />
      <p id="fb-count" className="meta char-count" aria-live="off">{[...body].length}/{FEEDBACK_MAX}</p>
      {state === "empty" && <p id="fb-hint" className="field-hint" role="alert">{da ? "Skriv din besked for at sende." : "Write your message to send it."}</p>}
      <div className="row end"><button type="submit" disabled={state === "busy"} aria-disabled={!body.trim() || undefined}>{da ? "Send" : "Send"}</button></div>
      {state === "ok" && <p className="meta" role="status">{da ? "Tak! Din besked er sendt." : "Thanks! Your message was sent."}</p>}
      {state === "limit" && <p className="err" role="alert">{da ? "Du har sendt mange beskeder i dag. Prøv igen i morgen." : "You have sent many messages today. Try again tomorrow."}</p>}
      {state === "err" && <p className="err" role="alert">{da ? "Beskeden kunne ikke gemmes." : "Could not save your message."}</p>}
    </form>
  );
}

function PasswordPairStatus({ lang, a, b, id }: { lang: Lang; a: string; b: string; id?: string }) {
  const state = passwordPairState(a, b);
  if (state === "empty") return null;
  return (
    <p id={id} className={`pw-pair ${state === "match" ? "is-match" : "is-mismatch"}`} role="status" aria-live="polite">
      {state === "match" ? <span className="pw-pair-mark" aria-hidden="true">✓</span> : null}
      {pwText[lang][state]}
    </p>
  );
}

function RecoverPassword({ lang, initialEmail = "" }: { lang: Lang; initialEmail?: string }) {
  const da = lang === "da";
  const t = strings[lang];
  const [email, setEmail] = useState(initialEmail);
  const [sent, setSent] = useState(false);
  const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setBusy(true);
    try { await callFn("account-mail", { action: "recover", email: email.trim(), lang }); } catch { /* same message whether the address exists */ }
    setBusy(false);
    setSent(true);
  };
  return (
    <form onSubmit={submit}>
      {sent
        ? <p className="notice" role="status">{da ? "Hvis adressen findes, har vi sendt et link. Tjek også spam." : "If the address exists, we have sent a link. Check spam too."}</p>
        : <>
            <label htmlFor="re">{t.email}</label>
            <input id="re" type="email" required autoComplete="email" value={email} onChange={(e) => setEmail(e.target.value)} />
            <p className="meta">{da ? "Vi sender et link til at vælge en ny adgangskode." : "We will send a link to choose a new password."}</p>
            <div className="row end"><button type="submit" disabled={busy}>{da ? "Send link" : "Send link"}</button></div>
          </>}
    </form>
  );
}

function Auth({ lang, peek, onForgot }: { lang: Lang; peek?: Peek | null; onForgot: (email: string) => void }) {
  const t = strings[lang];
  const [mode, setMode] = useState<"login" | "signup">("login");
  const [email, setEmail] = useState(""); const [pw, setPw] = useState(""); const [pw2, setPw2] = useState("");
  useEffect(() => { if (peek) { setMode("signup"); setEmail(peek.invitee_email); } }, [peek]);
  const [ai, setAi] = useState(false); const [demoOk, setDemoOk] = useState(false); const [ageOk, setAgeOk] = useState(false);
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); setErr("");
    if (mode === "signup" && !passwordsMatch(pw, pw2)) return;
    if (mode === "signup" && !passwordMeetsRules(pw, email)) return;
    if (mode === "signup" && !(demoOk && ageOk && ai)) { setErr(t.signupChecks); return; }
    setBusy(true);
    const r = mode === "login" ? await supabase.auth.signInWithPassword({ email, password: pw })
      : await supabase.auth.signUp({ email, password: pw, options: { data: { ai_consent: true, age_18: true } } });
    setBusy(false);
    if (r.error) setErr(t.authError); // generic: does not reveal whether account exists
  };
  const pair = mode === "signup" ? passwordPairState(pw, pw2) : "empty";
  return (
    <div className="card">
      <div style={{ textAlign: "center" }}><img src="./icons/rolff-192.png" alt="Rolff logo" width={96} height={96} style={{ borderRadius: 22 }} /><h1 style={{ marginTop: 8 }}>Rolff</h1></div>
      {peek ? (peek.withdrawn
        ? <div className="notice" role="alert"><strong>{lang === "da" ? `${peek.inviter_email} har aflyst sin invitation.` : `${peek.inviter_email} has cancelled their invitation.`}</strong></div>
        : <div className="notice"><strong>{lang === "da" ? `${peek.inviter_email} har inviteret dig.` : `${peek.inviter_email} invited you.`}</strong> {lang === "da" ? "Vælg en adgangskode for at komme ind i samtalen. Har du allerede en konto, så log ind." : "Choose a password to join. Already have an account? Log in."}<p className="meta" style={{ marginBottom: 0 }}>{evidenceNote(lang)} {emailVisibleNote(lang)}</p></div>)
        : peek === null ? <div className="notice" role="alert">{lang === "da" ? "Invitationen er ugyldig, udløbet eller allerede brugt." : "The invitation is invalid, expired or already used."}</div> : null}
      {new URLSearchParams(location.search).has("deleted") && <div className="notice" role="status">{lang === "da" ? "Din konto er slettet." : "Your account has been deleted."}</div>}
      <div className="notice" role="note"><strong>{t.demoWarn}</strong></div>
      <p>{t.tagline}</p><p>{t.intro}</p>
      <form onSubmit={submit}>
        <label htmlFor="e">{t.email}</label><input id="e" type="email" required autoComplete="email" readOnly={!!peek} value={email} onChange={(e) => setEmail(e.target.value)} />
        <label htmlFor="p">{t.password}</label>
        {mode === "login"
          ? <CurrentPasswordField id="p" lang={lang} value={pw} onChange={(v) => { setPw(v); setErr(""); }} email={email} onForgot={onForgot} minLength={1} />
          : <PasswordInput id="p" lang={lang} value={pw} onChange={setPw} minLength={8} autoComplete="new-password" describedBy="pwrules" />}
        {mode === "signup" && <PasswordRulesList lang={lang} password={pw} email={email} id="pwrules" />}
        {mode === "signup" && <><label htmlFor="p2">{pwText[lang].repeat}</label>
          <PasswordInput id="p2" lang={lang} value={pw2} onChange={(v) => { setPw2(v); setErr(""); }} minLength={8} autoComplete="new-password" invalid={pair === "mismatch"} describedBy="pwerr" /></>}
        {mode === "signup" && <PasswordPairStatus lang={lang} a={pw} b={pw2} id="pwerr" />}
        {mode === "signup" && <p className="meta" role="note">{evidenceNote(lang)} {emailVisibleNote(lang)}</p>}
        {mode === "signup" && <p><label style={{ display: "flex", gap: 8, alignItems: "flex-start" }}><input type="checkbox" style={{ width: 24, minHeight: 24, flex: "0 0 24px", marginTop: 2 }} checked={demoOk} onChange={(e) => setDemoOk(e.target.checked)} required />{t.demoAccept}</label></p>}
        {mode === "signup" && <p><label style={{ display: "flex", gap: 8, alignItems: "flex-start" }}><input type="checkbox" style={{ width: 24, minHeight: 24, flex: "0 0 24px", marginTop: 2 }} checked={ageOk} onChange={(e) => setAgeOk(e.target.checked)} required />{t.age18}</label></p>}
        {mode === "signup" && <p><label style={{ display: "flex", gap: 8, alignItems: "flex-start" }}><input type="checkbox" style={{ width: 24, minHeight: 24, flex: "0 0 24px", marginTop: 2 }} checked={ai} onChange={(e) => setAi(e.target.checked)} required />{t.ai} {t.aiAccept}</label></p>}
        {mode === "signup" && <p className="meta"><a href="./privatliv.html" target="_blank" rel="noopener noreferrer">{t.privacyPolicy}</a></p>}
        {err ? <p className="err" id="autherr" role="alert">{err}</p> : null}
        <div className="row end">
          <button type="button" className="ghost" onClick={() => { setMode(mode === "login" ? "signup" : "login"); setPw2(""); setErr(""); }}>{mode === "login" ? t.signup : t.login}</button>
          <button type="submit" disabled={busy || (mode === "signup" && (!passwordMeetsRules(pw, email) || !passwordsMatch(pw, pw2)))}>{mode === "login" ? t.login : t.signup}</button>
        </div>
      </form>
    </div>
  );
}

function PasswordInput(p: { id: string; lang: Lang; value: string; onChange: (v: string) => void; minLength: number; autoComplete: string; invalid?: boolean; describedBy?: string }) {
  const [show, setShow] = useState(false);
  const label = toggleLabel(p.lang, show);
  return (
    <div className="pw">
      <input id={p.id} name={p.id === "p" || p.autoComplete === "current-password" ? "password" : "new-password"} type={show ? "text" : "password"} required minLength={p.minLength} autoComplete={p.autoComplete}
        autoCapitalize="none" autoCorrect="off" spellCheck={false} value={p.value} onChange={(e) => p.onChange(e.target.value)}
        aria-invalid={p.invalid || undefined} aria-describedby={p.describedBy || undefined} />
      <button type="button" className="eye" aria-label={label} title={label} aria-pressed={show} aria-controls={p.id} onClick={() => setShow(!show)}>
        <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" aria-hidden="true" focusable="false">
          <path d="M1 12s4-7 11-7 11 7 11 7-4 7-11 7S1 12 1 12z" /><circle cx="12" cy="12" r="3" />{show && <line x1="3" y1="3" x2="21" y2="21" />}
        </svg>
      </button>
    </div>
  );
}

const forgotPasswordLabel = (lang: Lang) => lang === "da" ? "Glemt adgangskode?" : "Forgot password?";
const wrongPasswordLabel = (lang: Lang) => lang === "da" ? "Forkert adgangskode." : "Wrong password.";

/** Link that opens the existing recover card. Used under every current-password field. */
function ForgotPasswordLink({ lang, email, onForgot }: { lang: Lang; email: string; onForgot: (email: string) => void }) {
  return <p className="forgot-pw"><button type="button" className="linkish" onClick={() => onForgot(email)}>{forgotPasswordLabel(lang)}</button></p>;
}

/** Current-password field with the inline wrong-password error and a “Glemt adgangskode?” link under it. */
function CurrentPasswordField({ id, lang, value, onChange, email, onForgot, wrong = false, errorId, hint, hintId, minLength = 1 }: {
  id: string; lang: Lang; value: string; onChange: (v: string) => void; email: string; onForgot: (email: string) => void;
  wrong?: boolean; errorId?: string; hint?: string; hintId?: string; minLength?: number;
}) {
  const describedBy = wrong && errorId ? errorId : hint && hintId ? hintId : undefined;
  return (
    <>
      <PasswordInput id={id} lang={lang} value={value} onChange={onChange} minLength={minLength} autoComplete="current-password" invalid={wrong || !!hint} describedBy={describedBy} />
      {hint && hintId && <p id={hintId} className="field-hint" role="alert">{hint}</p>}
      {wrong && errorId && <p id={errorId} className="err field-msg" role="alert">{wrongPasswordLabel(lang)}</p>}
      <ForgotPasswordLink lang={lang} email={email} onForgot={onForgot} />
    </>
  );
}

const COLORS = ["teal", "blue", "violet", "rose", "red", "amber", "green", "slate"] as const;
const COLOR_NAMES: Record<string, [string, string]> = { teal: ["Petrol", "Teal"], blue: ["Blå", "Blue"], violet: ["Lilla", "Violet"], rose: ["Rosa", "Rose"], red: ["Rød", "Red"], amber: ["Rav", "Amber"], green: ["Grøn", "Green"], slate: ["Grå", "Slate"] };

function ColorDot({ lang, conv, label, initial, changed }: { lang: Lang; conv: Conv; label: string; initial?: string; changed: (c: string) => void }) {
  const da = lang === "da"; const [open, setOpen] = useState(false); const color = conv.color || "teal";
  const wrap = useRef<HTMLSpanElement>(null);
  useBackLayer(open,()=>setOpen(false));
  useModalLayer(open, wrap);
  const scrim = useBackdropDismiss(() => setOpen(false));
  const letter = (initial || label.trim().match(/[\p{L}\p{N}]/u)?.[0] || "?").toUpperCase();
  const pick = async (c: string) => { const { error } = await supabase.rpc("set_conversation_color", { conv: conv.id, p_color: c }); if (!error) { changed(c); setOpen(false); } };
  return (
    <span className="dotwrap" ref={wrap}>
      {open && createPortal(<div className="menu-scrim" data-modal-exempt="" {...scrim} />, document.body)}
      <button type="button" className={`dot c-${color}`} aria-label={da ? `Vælg farve for samtalen med ${label}` : `Choose colour for conversation with ${label}`} aria-expanded={open} onClick={(e) => { e.stopPropagation(); setOpen(!open); }}>
        <span aria-hidden="true">{letter}</span>
      </button>
      {open && <span className="palette" role="group" aria-label={da ? "Farver (kun synlige for dig)" : "Colours (only visible to you)"}>
        {COLORS.map((c) => <button key={c} type="button" className={`swatch c-${c}`} aria-label={COLOR_NAMES[c][da ? 0 : 1]} aria-pressed={c === color} onClick={(e) => { e.stopPropagation(); pick(c); }}>{c === color ? "✓" : ""}</button>)}
      </span>}
    </span>
  );
}

type ConvRow = Conv & ConvPreview;

/** Person with a plus: used on the front-page "Invitér til Rolff" button. Decorative (the text is the label). */
const InviteIcon = () => <svg width="20" height="20" viewBox="0 0 24 24" aria-hidden="true" focusable="false" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="9" cy="8" r="3.5" /><path d="M2.5 20c.6-3.6 3.3-5.5 6.5-5.5s5.9 1.9 6.5 5.5" /><path d="M19 8v6M16 11h6" /></svg>;
/** Last list per user, so Back from a chat shows the list at once (and at the same scroll position) while it refreshes. */
const homeCache = new Map<string, { convs: ConvRow[]; mutes: MuteRow[]; blocks: string[] }>();
// Last loaded messages per conversation for this signed-in user (cleared on user switch and logout, like homeCache):
// a chat opened again slides in with its messages already in place instead of filling in mid-slide.
const chatCache = new Map<string, Msg[]>();
const inviteCache = new Map<string, PendingInv[]>();
const SLIDE_TAIL = 24;
// Ret: how long the edited bubble fades/slides out of the timeline (matches the CSS animation in styles.css).
const EDIT_EXIT_MS = 250;

/** Seed the pending-invite bar from the conversation list (or a previous visit) so it is in place on the first slide frame. */
function seedInvites(c: Conv): PendingInv[] {
  if (!(c.pending_invitation_id || c.pending_invitee)) return [];
  const cached = inviteCache.get(c.id);
  if (cached) return cached;
  return [{
    id: c.pending_invitation_id || `seed:${c.id}`,
    role: "reader",
    invitee_email: c.pending_invitee ?? null,
    consents: 1,
    required: 1,
    i_consented: true,
    mine: true,
  }];
}
function prefetchInvites(id: string) {
  void supabase.rpc("list_pending_invitations", { conv: id }).then(({ data, error }: { data: unknown; error: unknown }) => {
    if (!error && Array.isArray(data)) inviteCache.set(id, data as PendingInv[]);
  }, () => {});
}

function Home({ uid, lang, open, invite, rename, refreshKey }: { uid: string; lang: Lang; open: (c: Conv) => void; invite: () => void; rename: (contacts: Other[]) => void; refreshKey: number }) {
  const t = strings[lang]; const da = lang === "da";
  const [convs, setConvs] = useState<ConvRow[] | null>(() => homeCache.get(uid)?.convs ?? null);
  // Own mutes only: shows a small muted icon on the row (nobody else can see it).
  const [mutes, setMutes] = useState<MuteRow[]>(() => homeCache.get(uid)?.mutes ?? []);
  // Own conversation blocks only (RLS). The other party cannot see this, and neither can we see theirs.
  const [blocks, setBlocks] = useState<string[]>(() => homeCache.get(uid)?.blocks ?? []);
  useEffect(() => { if (convs) homeCache.set(uid, { convs, mutes, blocks }); }, [uid, convs, mutes, blocks]);
  // Decrypt recently opened threads in the background so a tap can start the slide with bubbles already ready.
  useEffect(() => { if (convs) for (const c of convs) void loadCachedMessages(uid, c.id); }, [uid, convs]);
  // The press-and-hold tip is shown until it is dismissed or the gesture has been used once.
  const [pendingMenu, setPendingMenu] = useState<ConvRow | null>(null);
  const [hintGone, setHintGone] = useState(() => { try { return localStorage.getItem(CONV_HINT_KEY) === "1"; } catch { return false; } });
  const dropHint = () => { setHintGone(true); try { localStorage.setItem(CONV_HINT_KEY, "1"); } catch { /* private mode */ } };
  // v2 adds the latest visible message (server-filtered: own or released to me) and sorts by it.
  // Falls back to v1 while the v2 migration is not deployed.
  const [loadError, setLoadError] = useState(false);
  const load = useCallback(async () => {
    // Results that arrive while the page slides in are committed right after the slide (no re-render mid-slide).
    void supabase.rpc("my_conversation_mutes").then(async ({ data, error }: { data: unknown; error: unknown }) => { if (!error && Array.isArray(data)) { await whenPageSettled(); setMutes(data as MuteRow[]); } }, () => {});
    void supabase.from("conversation_blocks").select("conversation_id").then(async ({ data, error }: { data: { conversation_id: string }[] | null; error: unknown }) => { if (!error) { await whenPageSettled(); setBlocks((data ?? []).map((r) => r.conversation_id)); } }, () => {});
    const v2 = await supabase.rpc("list_my_conversations_v2");
    // Unchanged list (e.g. back from a chat, rendered from homeCache): keep the current array, nothing re-renders.
    const put = (rows: ConvRow[]) => {
      for (const c of rows) if (c.pending_invitation_id || c.pending_invitee) prefetchInvites(c.id);
      setConvs((cur) => cur && JSON.stringify(cur) === JSON.stringify(rows) ? cur : rows);
    };
    if (!v2.error) { await whenPageSettled(); setLoadError(false); put((v2.data as ConvRow[]) ?? []); return; }
    const { data, error } = await supabase.rpc("list_my_conversations"); await whenPageSettled();
    // A failed fetch must never look like "no conversations": keep any cached
    // list and show an honest error with retry instead of the empty state.
    if (error) { setLoadError(true); return; }
    setLoadError(false); put((data as ConvRow[]) ?? []);
  }, []);
  useEffect(() => { load(); }, [load, refreshKey]);
  useEffect(() => { const f = () => { if (document.visibilityState === "visible") load(); }; document.addEventListener("visibilitychange", f); return () => document.removeEventListener("visibilitychange", f); }, [load]);
  // Same 8-second poll as the chat, only while visible, so new messages and
  // invitations appear on the front page without leaving it.
  useEffect(() => { const i = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 8000); return () => clearInterval(i); }, [load]);
  const [muteNow, setMuteNow] = useState(() => Date.now());
  useEffect(() => {
    const next = mutes.map((m) => { const t = m.always || m.mute_until == null ? NaN : Date.parse(m.mute_until); return Number.isFinite(t) && t > Date.now() ? t : null; }).filter((t): t is number => t != null).sort((a, b) => a - b)[0];
    if (next == null) return;
    const i = setTimeout(() => setMuteNow(Date.now()), Math.min(Math.max(next - Date.now() + 25, 25), 60_000));
    return () => clearTimeout(i);
  }, [mutes, muteNow]);
  /** "Annullér invitation": confirm, then revoke the open invitation and drop the empty row (nothing is sent to the invitee). */
  const cancelInvite = async (c: ConvRow) => {
    const who = convDisplay(c, da).title;
    const ok = await confirmDialog({ title: da ? "Annullér invitationen?" : "Cancel the invitation?", body: da ? `${who} kan ikke længere acceptere invitationen, og linket holder op med at virke. Du kan sende en ny invitation senere.` : `${who} will no longer be able to accept the invitation, and the link stops working. You can send a new invitation later.`,
      confirm: da ? "Annullér invitation" : "Cancel invitation", cancel: da ? "Behold" : "Keep", danger: true });
    if (!ok || !c.pending_invitation_id) return;
    const { error } = await supabase.rpc("cancel_pending_invitation", { inv: c.pending_invitation_id });
    void load();
    showToast(error ? (da ? "Det lykkedes ikke. Prøv igen." : "That didn't work. Try again.") : (da ? "Invitationen er annulleret" : "Invitation cancelled"), { tone: error ? "neutral" : "success", at: "top", ms: 3000 });
  };
  const now = new Date();
  return (
    <section className="convlist" aria-labelledby="convlist-title">
      {/* The list keeps an accessible name; the visible row holds the two pills instead of a "Samtaler" heading. */}
      <h2 id="convlist-title" className="sr-only">{t.conversations}</h2>
      <div className="convlist-head"><DownloadWebApp lang={lang} />
        {!!convs?.length && <button type="button" className="invite-btn" aria-haspopup="dialog" onClick={invite}><InviteIcon />{da ? "Invitér til Rolff" : "Invite to Rolff"}</button>}</div>
      {loadError && !convs?.length && <div className="convempty" role="alert"><p><strong>{da ? "Kunne ikke hente dine samtaler." : "Could not load your conversations."}</strong></p>
        <p className="meta">{da ? "Det kan være forbindelsen. Dine samtaler er ikke væk." : "It may be the connection. Your conversations are not gone."}</p>
        <button type="button" className="invite-btn invite-btn-lg" onClick={() => void load()}>{da ? "Prøv igen" : "Try again"}</button></div>}
      {convs?.length === 0 && !loadError && <div className="convempty"><span className="convempty-icon" aria-hidden="true"><svg width="28" height="28" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d="M21 12a8 8 0 0 1-11.6 7.1L4 20l1-4.6A8 8 0 1 1 21 12z" /></svg></span><p><strong>{da ? "Ingen samtaler endnu." : "No conversations yet."}</strong></p>
        <p className="meta">{da ? "Inviter den person, du vil skrive med – fx den anden forælder. I får en fælles samtale, så snart invitationen er taget imod." : "Invite the person you want to write with – e.g. the other parent. You get a shared conversation as soon as the invitation is accepted."}</p>
        <button type="button" className="invite-btn invite-btn-lg" aria-haspopup="dialog" onClick={invite}><InviteIcon />{da ? "Invitér til Rolff" : "Invite to Rolff"}</button></div>}
      {!!convs?.length && <ul className="convitems">
        {convs.map((c) => { const d = convDisplay(c, da, listDate(c.pending_invited_at, lang)); const prev = previewText(c, da); const time = listTime(c.last_at, lang, now); const blockedRow = blocks.includes(c.id); const mutedRow = !!activeMute(mutes, c.id, muteNow); return (
          <li key={c.id} className="convrow">
            <ColorDot lang={lang} conv={c} label={d.title} initial={d.initial} changed={(col) => setConvs((convs ?? []).map((x) => x.id === c.id ? { ...x, color: col } : x))} />
            <ContactButton open={() => (isPendingOnly(c) ? setPendingMenu(c) : open(c))} onPrime={isPendingOnly(c) ? undefined : () => { void loadCachedMessages(uid, c.id); prefetchInvites(c.id); }} rename={() => { dropHint(); if (isPendingOnly(c)) setPendingMenu(c); else rename(renameTargets(c)); }}>
              <span className="convtop"><span className="convname">{d.title}</span>{time && <span className="convtime">{time}</span>}</span>
              <span className="convmeta"><span className={prev ? "convprev" : "convprev empty"}>{prev ?? d.status ?? (c.last_at === undefined ? "" : (da ? "Ingen beskeder endnu" : "No messages yet"))}</span>{c.left_at && <span className="convleft">{da ? "Forladt" : "Left"}</span>}{(blockedRow || mutedRow) && <span className="convflags">{blockedRow && <span className="convmuted" role="img" aria-label={da ? "Blokeret" : "Blocked"}><BlockedConvIcon /></span>}{mutedRow && <span className="convmuted" role="img" aria-label={da ? "Lydløs" : "Muted"}><MutedBellIcon /></span>}</span>}</span>
            </ContactButton>
          </li>); })}
      </ul>}
      {pendingMenu && <PendingInviteMenu lang={lang} title={convDisplay(pendingMenu, da).title} close={() => setPendingMenu(null)}
        rename={() => { const c = pendingMenu; setPendingMenu(null); dropHint(); rename(renameTargets(c)); }}
        cancelInvite={() => { const c = pendingMenu; setPendingMenu(null); void cancelInvite(c); }} />}
      {!hintGone && convs?.some((c) => c.others.length) && <div className="convhint" role="note">
        <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><circle cx="12" cy="12" r="9" /><path d="M12 11v5M12 8h.01" /></svg>
        <p>{da ? "Hold fingeren på en samtale for at give personen et privat kaldenavn, som kun du ser." : "Press and hold a conversation to give the person a private nickname only you see."}</p>
        <button type="button" className="icon convhint-close" aria-label={da ? "Skjul tip" : "Hide tip"} onClick={dropHint}><svg aria-hidden="true" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round"><path d="M6 6l12 12M18 6L6 18" /></svg></button>
      </div>}
    </section>
  );
}

export const CONV_HINT_KEY = "convHintDismissed";
const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;
/** Shared input props for invite e-mail fields: mobile keyboard shows @ and a "send" key. */
const inviteEmailProps = { name: "invitee-email", type: "email", inputMode: "email", enterKeyHint: "send", autoComplete: "off", autoCapitalize: "none", autoCorrect: "off", spellCheck: false, maxLength: 254 } as const;
function blurActive() { const a = document.activeElement; if (a instanceof HTMLElement) a.blur(); }

function InviteByEmail({ lang, done }: { lang: Lang; done: (toast: string, tone?: "success" | "neutral") => void }) {
  const da = lang === "da";
  const [email, setEmail] = useState(() => getInviteEmailDraft("front")); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<{ ok: boolean; text: string; plan?: boolean } | null>(null);
  const pick = useInviteContactPick(lang, (addr) => { setEmail(addr); if (msg && !msg.ok) setMsg(null); }, "front");
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); if (busy || shouldIgnoreInviteSubmit()) return;
    const addr = email.trim();
    if (!EMAIL_RE.test(addr)) { setMsg({ ok: false, text: da ? "Skriv en gyldig e-mailadresse, fx navn@eksempel.dk." : "Enter a valid email address, e.g. name@example.com." }); return; }
    setBusy(true); setMsg(null);
    let r; try { r = await callFn("invite-email", { email: addr, lang }); } catch { r = { status: 0, data: null as any }; }
    setBusy(false);
    if (r.status === 200) { blurActive(); setInviteEmailDraft("front", ""); done(da ? `Invitation sendt til ${addr}. Du får en kopi på mail.` : `Invitation sent to ${addr}. You will get a copy by email.`); }
    else if (r.status === 502 && r.data?.data?.conversation_id) { blurActive(); done(invText(lang).createdMailFailed, "neutral"); }
    else setMsg({ ok: false, text: r.data?.error === "rate_limited" ? (da ? "Du har sendt mange invitationer i dag. Prøv igen i morgen." : "Too many invitations today.")
      : r.data?.error === "bad_input" ? (da ? "Tjek e-mailadressen." : "Check the email address.") : (da ? "Mailen kunne ikke sendes. Prøv igen senere." : "The email could not be sent. Try again later.") });
  };
  return (
    <form onSubmit={submit} noValidate>
      <div className="invite-email-head"><label htmlFor="ie">{da ? "E-mail" : "Email"}</label>{pick.button}</div>
      <input id="ie" {...inviteEmailProps} placeholder={da ? "navn@eksempel.dk" : "name@example.com"} required aria-invalid={msg && !msg.ok ? true : undefined} aria-describedby={msg && !msg.ok ? "ie-err" : undefined} value={email} onChange={(e) => { setEmail(e.target.value); if (msg && !msg.ok) setMsg(null); }} />
      {msg && <p id="ie-err" ref={(el) => el?.scrollIntoView?.({ block: "nearest" })} className={msg.ok ? "meta field-msg" : "err field-msg"} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
      {pick.panel}
      <div className="row end"><button type="submit" disabled={busy}>{busy ? (da ? "Sender…" : "Sending…") : "Send invitation"}</button></div>
    </form>
  );
}

type Pending = PendingInv;

function markAll(text: string, q: string, current: boolean): (string | React.ReactElement)[] | string {
  const n = q.trim(); if (!n) return text;
  const lo = text.toLocaleLowerCase(), nl = n.toLocaleLowerCase(); const out: (string | React.ReactElement)[] = []; let i = 0, k = 0;
  for (let j = lo.indexOf(nl); j >= 0; j = lo.indexOf(nl, i)) { out.push(text.slice(i, j), <mark key={k++} className={current ? "cur" : ""}>{text.slice(j, j + n.length)}</mark>); i = j + n.length; }
  out.push(text.slice(i)); return out;
}


const Icon = ({ d }: { d: React.ReactNode }) => <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" aria-hidden="true">{d}</svg>;


function ruleNote(da: boolean, rule: unknown): string {
  // Smileys (rule "emoji") are shown as the one-sentence block box instead, see smileyBlock().
  return ({
    caps: da ? "Beskeden blev ikke sendt: Den er skrevet med store bogstaver, som kan opfattes som råb." : "Not sent: all caps can read as shouting.",
    repeat: da ? "Beskeden blev ikke sendt: Du har lige sendt den samme besked." : "Not sent: you just sent the same message.",
  } as Record<string, string>)[String(rule)] ?? "";
}


function Chat({ session, lang, conv, back, openPlans, planKey, rename, menuButtonRef }: { session: Session; lang: Lang; conv: Conv; back: () => void; openPlans: () => void; planKey: Sheet; rename: (contacts: Other[]) => void; menuButtonRef?: React.RefObject<HTMLButtonElement | null> }) {
  // Cards from the ⋮ menu open at once: fetch what Modtagetider and Beskedfrekvens show shortly after the chat opens.
  useEffect(() => {
    const uid = session.user.id, id = conv.id;
    const t = setTimeout(() => { prefetchCard(`receive:${id}`, async () => ({ uid, s: await readReceiveSettings(uid, id) })); void fetchMembers(id).catch(() => {}); }, 300);
    return () => clearTimeout(t);
  }, [conv.id, session.user.id]);
  const [plan, setPlan] = useState<string | null>(null);
  // One retry on failure/timeout; the export sheet also loads the plan itself if this never lands.
  const loadPlan = useCallback(() => {
    const go = (left: number) => withTimeout(fetchMyPlan(), PLAN_TIMEOUT_MS).then(setPlan, () => { if (left > 0) setTimeout(() => go(left - 1), 3000); });
    go(1);
  }, []);
  useEffect(() => { loadPlan(); }, [planKey, loadPlan]);
  const [others, setOthers] = useState<Other[]>(conv.others ?? []); const [color, setColor] = useState<string | null>(conv.color);
  useEffect(() => { setOthers(conv.others ?? []); }, [conv.others]);
  const t = strings[lang]; const da = lang === "da";
  const draftKey = `draft:${conv.id}`; const replyKey = `draft-reply:${conv.id}`;
  // From the cache only the newest messages are rendered while the chat slides in (the list opens at the bottom);
  // the full list follows right after the slide, so the slide starts without a long first render.
  const [msgs, setMsgs] = useState<Msg[]>(() => (chatCache.get(conv.id) ?? (peekCachedMessages(conv.id) as Msg[] | undefined) ?? []).slice(-SLIDE_TAIL)); const [pending, setPending] = useState(0);
  const events = useConversationEvents(conv.id, msgs.length);
  const fullMsgs = useRef(false);
  useEffect(() => { if (fullMsgs.current) chatCache.set(conv.id, msgs); }, [conv.id, msgs]);
  type ReplyTarget = { id: string; body: string | null; mine: boolean; sender_id: string | null; sender_name: string | null; sender_email?: string | null };
  const [reply, setReply] = useState<ReplyTarget | null>(() => { const id = safeGet(replyKey); return id && /^[0-9a-f-]{36}$/i.test(id) ? { id, body: null, mine: false, sender_id: null, sender_name: null } : null; });
  const composerRef = useRef<HTMLTextAreaElement>(null);
  const [replyFocus, setReplyFocus] = useState(0);
  const [invs, setInvs] = useState<Pending[]>(() => seedInvites(conv));
  const [text, setText] = useState(() => safeGet(draftKey) ?? "");
  const [status, setStatus] = useState<{ kind: string; spans?: string[]; blockedText?: string; suggestion?: string; reason?: string; explanation?: string; house?: HouseKind; fixed?: boolean } | null>(null);
  const [acceptedSeq, setAcceptedSeq] = useState(0);
  const [busy, setBusy] = useState(false); const [attachmentBusy, setAttachmentBusy] = useState(false); const sending = busy || attachmentBusy;
  // Soft one-shot glow on the just-approved own bubble (not history / initial load).
  const [flashId, setFlashId] = useState<string | null>(null);
  const flashTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const armFlash = useCallback((id: string | null | undefined) => {
    if (!id || typeof id !== "string") return;
    if (flashTimer.current) clearTimeout(flashTimer.current);
    setFlashId(id);
    flashTimer.current = setTimeout(() => { setFlashId(null); flashTimer.current = null; }, 850);
  }, []);
  useEffect(() => () => { if (flashTimer.current) clearTimeout(flashTimer.current); }, []);
  const [lim, setLim] = useState<SendLimits | null>(null);
  const cap = effectiveCharLimit(plan);
  const [file, setFile] = useState<File | null>(null);
  const [recipientBlocks, setRecipientBlocks] = useState<RecipientAttachmentBlocks>({ photos: false, files: false });
  useEffect(() => {
    let live = true;
    const load = async () => {
      try {
        const { data, error } = await supabase.rpc("recipient_attachment_blocks", { conv: conv.id });
        if (!live || error || data == null) return;
        const o = typeof data === "string" ? JSON.parse(data) : data;
        { const photos = o.block_photos === true, files = o.block_files === true; setRecipientBlocks(p => p.photos === photos && p.files === files ? p : { photos, files }); } // same values: no re-render on every focus
      } catch { /* Server still rejects a blocked type. */ }
    };
    void load();
    const onFocus = () => { void load(); };
    window.addEventListener("focus", onFocus);
    const i = setInterval(load, 8000);
    return () => { live = false; window.removeEventListener("focus", onFocus); clearInterval(i); };
  }, [conv.id]);
  const [delayedOn, setDelayedOn] = useState(false);
  // "Lydløs": the caller's own mute for this conversation (server-side, never visible to the others).
  const [muteRows, setMuteRows] = useState<MuteRow[]>([]); const [muteOpen, setMuteOpen] = useState(false);
  const loadMute = useCallback(async () => { const { data, error } = await supabase.rpc("my_conversation_mutes"); if (!error && Array.isArray(data)) setMuteRows(data as MuteRow[]); }, []);
  useEffect(() => { void loadMute(); }, [loadMute, conv.id]);
  const mute = activeMute(muteRows, conv.id);
  const applyMute = async (d: MuteDuration) => {
    const { data, error } = await supabase.rpc("set_my_conversation_mute", { conv: conv.id, p_duration: d });
    if (error) { showToast(da ? "Kunne ikke gøre samtalen lydløs. Prøv igen." : "Could not mute the conversation. Try again.", { at: "top", ms: 3000 }); return; }
    const r = (data ?? {}) as { mute_until?: string | null; always?: boolean };
    setMuteRows((rows) => [...rows.filter((x) => x.conversation_id !== conv.id), { conversation_id: conv.id, mute_until: r.mute_until ?? null, always: r.always ?? d === "always" }]);
    showToast(r.mute_until ? `${da ? "Lydløs til" : "Muted until"} ${muteUntilText(r.mute_until, da)}` : (da ? "Lydløs altid" : "Muted always"), { tone: "success", ms: 3000, at: "top" });
  };
  const unmute = async () => {
    const { error } = await supabase.rpc("clear_my_conversation_mute", { conv: conv.id });
    if (error) { showToast(da ? "Kunne ikke slå lyden til. Prøv igen." : "Could not unmute. Try again.", { at: "top", ms: 3000 }); return; }
    setMuteRows((rows) => rows.filter((x) => x.conversation_id !== conv.id));
    showToast(da ? "Notifikationer er slået til" : "Notifications are on", { tone: "success", ms: 3000, at: "top" });
  };
  const [editId, setEditId] = useState<string | null>(null);
  const editBusy = useRef(false);
  // Ret glides: the edited bubble fades/slides out of the timeline while its text moves into the
  // composer, instead of vanishing in the same frame as the keyboard opens. The bubble stays mounted
  // for EDIT_EXIT_MS and only leaves the timeline once the exit animation is done. Off in jsdom
  // (motionConfig) and with prefers-reduced-motion, so tests and reduced-motion users keep the
  // instant removal.
  const [exitingEditId, setExitingEditId] = useState<string | null>(null);
  const exitTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useEffect(() => () => { if (exitTimer.current) clearTimeout(exitTimer.current); }, []);
  // If edit mode ends while the bubble is still fading out (send/delete), drop the exit
  // state at once instead of flashing the bubble back in.
  useEffect(() => { if (!editId) setExitingEditId(null); }, [editId]);
  const startEditExit = (id: string) => {
    if (!motionConfig.enabled || reducedMotion()) return;
    if (exitTimer.current) clearTimeout(exitTimer.current);
    setExitingEditId(id);
    exitTimer.current = setTimeout(() => { setExitingEditId(null); exitTimer.current = null; }, EDIT_EXIT_MS);
  };
  const [tickNow, setTickNow] = useState(() => Date.now());
  // Never auto-reload for a new app version mid-send or with an attachment picked (text drafts survive a reload).
  useEffect(() => { const k = `composer:${conv.id}`; setReloadBlocked(k, sending || !!file || !!editId); return () => setReloadBlocked(k, false); }, [sending, file, editId, conv.id]);
  const retryKey = !file ? textRetryKey(safeGet(`idem:${conv.id}`), text, reply?.id ?? null) : null;
  const attachmentSend = useRef<(() => void) | null>(null);
  const loadLim = useCallback(async () => { const { data } = await supabase.rpc("get_my_send_limits", { conv: conv.id }); setLim((data as SendLimits[])?.[0] ?? null); }, [conv.id]);
  useEffect(() => { loadLim(); }, [loadLim, msgs.length]);
  const [, tick] = useState(0); useEffect(() => { const i = setInterval(() => tick((x) => x + 1), 15000); return () => clearInterval(i); }, []);
  const who = (id?: string | null) => { const o = (others ?? []).find((x) => x.user_id === id); return o ? labelOf(o) : (da ? "Modtageren" : "The recipient"); };
  const limitMsg = (d: any): string | null => {
    if (d?.status === "plan_length_limit") { loadPlan(); return da ? `Beskeden blev ikke sendt: Din plan tillader højst ${d.limit} tegn; din besked er ${d.count} tegn.` : `Not sent: your plan allows up to ${d.limit} characters; yours is ${d.count}.`; }
    if (d?.status === "frequency_limit") return da ? `Beskeden blev ikke sendt: ${who(d.by)} har sat en frekvensgrænse; du kan sende igen ${waitText(d.retry_after_s, true)}.` : `Not sent: ${who(d.by)} has set a frequency limit; you can send again ${waitText(d.retry_after_s, false)}.`;
    return null;
  };
  const [blocked, setBlocked] = useState(false);
  useEffect(() => { supabase.from("conversation_blocks").select("user_id").eq("conversation_id", conv.id).then(({ data }) => setBlocked((data ?? []).length > 0)); }, [conv.id]);
  const [reportStep, setReportStep] = useState<"edit" | "preview">("edit");
  const [filterReport, setFilterReport] = useState<MessageReportDraft | null>(null);
  const openFilterReport = (draft: MessageReportDraft) => { setFilterReport(draft); setSheet("filterReport"); };
  const closeFilterReport = () => { setSheet(null); setFilterReport(null); };
  const setBlock = async (on: boolean) => { const r = await supabase.rpc(on ? "block_conversation" : "unblock_conversation", { conv: conv.id }); if (!r.error) setBlocked(on); };
  const askBlock = async (on: boolean) => {
    const ok = await confirmDialog(on
      ? { title: da ? "Blokér samtalen?" : "Block this conversation?", body: da ? "Ingen kan skrive her, før du afblokerer. Den anden får ikke besked om, at du har blokeret." : "No one can write here until you unblock. The other person won't be told that you blocked them.", confirm: da ? "Blokér" : "Block", cancel: da ? "Annuller" : "Cancel", danger: true }
      : { title: da ? "Afblokér samtalen?" : "Unblock this conversation?", body: da ? "I kan igen skrive her." : "You can both write here again.", confirm: da ? "Afblokér" : "Unblock", cancel: da ? "Annuller" : "Cancel" });
    if (!ok) return;
    const r = await supabase.rpc(on ? "block_conversation" : "unblock_conversation", { conv: conv.id });
    if (r.error) { showToast(da ? "Det lykkedes ikke. Prøv igen." : "That didn't work. Try again.", { at: "top", ms: 3000 }); return; }
    setBlocked(on); showToast(on ? (da ? "Samtalen er blokeret" : "Conversation blocked") : (da ? "Samtalen er afblokeret" : "Conversation unblocked"), { tone: "success", at: "top", ms: 3000 });
  };
  const [leaveOpen, setLeaveOpen] = useState(false);
  const [leaveBusy, setLeaveBusy] = useState(false);
  const left = !!conv.left_at;
  const pairRules = hasTwoWriters(conv);
  const confirmLeave = async (hide: boolean) => {
    if (leaveBusy) return;
    setLeaveBusy(true);
    const r = await supabase.rpc("leave_conversation", { conv: conv.id, p_hide: hide });
    setLeaveBusy(false);
    if (r.error) { showToast(da ? "Det lykkedes ikke. Prøv igen." : "That didn't work. Try again.", { at: "top", ms: 3000 }); return; }
    setLeaveOpen(false);
    showToast(hide
      ? (da ? "Samtalen er fjernet fra din Rolff" : "The conversation was removed from your Rolff")
      : (da ? "Du har forladt samtalen" : "You left the conversation"), { tone: "success", at: "top", ms: 3000 });
    back();
  };
  const [sheet, setSheet, resetSheet] = usePanelState<Sheet>(null);
  const addPersonRef = useRef<HTMLButtonElement>(null);
  const [q, setQ] = useState<string | null>(null); const [cur, setCur] = useState(0);
  // Closing search (✕, Escape or Android back) returns focus to the search button.
  const refocusSearchBtn = useRef(false);
  const closeSearch = () => { refocusSearchBtn.current = true; setQ(null); };
  useBackLayer(q!==null,closeSearch);
  const endRef = useRef<HTMLDivElement>(null); const listRef = useRef<HTMLDivElement>(null);
  // Fingerprints of the last applied poll results: an unchanged poll must not
  // re-render, re-encrypt or rewrite the IndexedDB cache.
  const lastMsgsJson = useRef<string | null>(null);
  const lastInvsJson = useRef<string | null>(null);
  const load = useCallback(async () => {
    const uid = (await supabase.auth.getSession()).data.session?.user.id;
    // Cold start: if the slide began before decrypt finished, still paint the encrypted cache
    // immediately. Network results wait for the slide so they cannot jump the layout mid-animation.
    if (uid && !fullMsgs.current && !(peekCachedMessages(conv.id)?.length) && !chatCache.get(conv.id)?.length) {
      const cached = await loadCachedMessages(uid, conv.id) as Msg[] | null;
      if (cached?.length) setMsgs((cur) => cur.length ? cur : cached.slice(-SLIDE_TAIL));
    }
    if (uid) await syncReceiveTimezone(uid);
    const { data, error } = await supabase.rpc("get_messages_v3", { conv: conv.id });
    // Opening the chat slides it in; render the fetched messages after the slide, not in the middle of it.
    if (data || error) await whenPageSettled();
    // Same rows as on screen (the 8-second refresh, mostly): keep the current array so nothing re-renders.
    if (data) { const rows = data as Msg[]; const json = JSON.stringify(rows); fullMsgs.current = true;
      if (json !== lastMsgsJson.current) { lastMsgsJson.current = json; setMsgs(rows); setReply(r => { if (!r) return null; const m = rows.find(x => x.id === r.id); return m ? { id: m.id, body: m.body ?? null, mine: m.mine, sender_id: m.sender_id, sender_name: m.sender_name, sender_email: m.sender_email } : { ...r, body: null }; }); if (uid) cacheSet(uid, conv.id, data); } }
    else if (error && uid) { const c = await cacheGet<Msg[]>(uid, conv.id); if (c) { fullMsgs.current = true; setMsgs(c); } }
    const p = await supabase.rpc("my_pending_count", { p_conv: conv.id }); setPending((p.data as number) ?? 0);
    const i = await supabase.rpc("list_pending_invitations", { conv: conv.id });
    const rows = (i.data as Pending[]) ?? [];
    const invsJson = JSON.stringify(rows);
    if (invsJson !== lastInvsJson.current) { lastInvsJson.current = invsJson; inviteCache.set(conv.id, rows);
      // Already seeded from the list/cache on first paint; apply the network result after the slide so it cannot jerk the messages.
      await whenPageSettled();
      setInvs(rows); }
    const d = await supabase.rpc("delayed_send_enabled", { conv: conv.id }); if (!d.error) setDelayedOn(!!d.data);
  }, [conv.id]);
  useEffect(() => { load(); const i = setInterval(() => { if (document.visibilityState === "visible") void load(); }, 8000); return () => clearInterval(i); }, [load]);
  // A paused delayed message is shown as a paused bubble; only the message currently being
  // edited is hidden from the timeline while its text sits in the composer — except while it
  // is gliding out (exitingEditId), so Ret does not make the bubble vanish in one frame.
  // exitingEditId is only ever set when motion is on (startEditExit returns early in jsdom
  // and with prefers-reduced-motion), so tests and reduced-motion users keep the instant
  // removal. A paused message is never restored into the composer on reload — the user taps
  // Ret on the bubble to edit it.
  const timelineMsgs = msgs.filter((m) => !(isHeldMessage(m) && m.id === editId) || m.id === exitingEditId);
  // WhatsApp-style slide-in for newly arrived bubbles: only messages appended
  // after the ones already on screen slide in. History and the initial load
  // never animate — the first non-empty render is the opening history, and
  // older messages loaded above it sit before the last seen one.
  const [slideIds, setSlideIds] = useState<ReadonlySet<string>>(new Set());
  const seenMsgIds = useRef<Set<string>>(new Set());
  const lastSeenMsgId = useRef<string | null>(null);
  const slideInit = useRef(false);
  const slideTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  useLayoutEffect(() => {
    if (!slideInit.current) {
      if (!timelineMsgs.length) return;
      timelineMsgs.forEach((m) => seenMsgIds.current.add(m.id));
      lastSeenMsgId.current = timelineMsgs[timelineMsgs.length - 1].id;
      slideInit.current = true;
      return;
    }
    const lastIdx = lastSeenMsgId.current ? timelineMsgs.findIndex((m) => m.id === lastSeenMsgId.current) : -1;
    const fresh: string[] = [];
    timelineMsgs.forEach((m, i) => {
      if (!seenMsgIds.current.has(m.id)) {
        seenMsgIds.current.add(m.id);
        if (i > lastIdx) fresh.push(m.id);
      }
    });
    if (timelineMsgs.length) lastSeenMsgId.current = timelineMsgs[timelineMsgs.length - 1].id;
    if (!fresh.length) return;
    setSlideIds((prev) => { const next = new Set(prev); fresh.forEach((id) => next.add(id)); return next; });
    if (slideTimer.current) clearTimeout(slideTimer.current);
    slideTimer.current = setTimeout(() => { setSlideIds(new Set()); slideTimer.current = null; }, 400);
  }, [timelineMsgs]);
  useEffect(() => () => { if (slideTimer.current) clearTimeout(slideTimer.current); }, []);
  const pendingSend = soonestPending(msgs, tickNow);
  const pendingLeft = pendingSend ? pendingSeconds(pendingSend.deliver_after, tickNow) : null;
  const releasing = useRef(new Set<string>());
  useEffect(() => {
    if (!msgs.some((m) => m.deliver_after)) return;
    const i = setInterval(() => setTickNow(Date.now()), 200);
    return () => clearInterval(i);
  }, [msgs]);
  const releaseNow = useCallback(async (id: string) => {
    const { error } = await supabase.rpc("release_delayed_message", { p_id: id });
    if (error && /held/.test(error.message ?? "")) { load(); return false; }
    if (error) { showToast(lang === "da" ? "Beskeden kunne ikke sendes nu. Prøv igen." : "Could not send the message now. Try again.", { at: "top", ms: 3000 }); return false; }
    setEditId((cur) => cur === id ? null : cur);
    load();
    return true;
  }, [lang, load]);
  useEffect(() => {
    for (const m of msgs) {
      if (!m.mine || !m.deliver_after || isPendingSend(m.deliver_after, tickNow) || releasing.current.has(m.id)) continue;
      releasing.current.add(m.id);
      void releaseNow(m.id).finally(() => releasing.current.delete(m.id));
    }
  }, [msgs, tickNow, releaseNow]);
  // The chat is a fixed-height column: only the message list scrolls, so the
  // composer stays pinned at the bottom. Never use scrollIntoView here — it also
  // scrolls the page and pushed the composer off-screen after approval.
  const atBottom = useRef(true);
  // While a smooth scroll to the bottom is running (entering edit mode, or a new message
  // gliding in), the ResizeObserver must not snap scrollTop to the bottom on every list
  // resize — that would cancel the smooth scroll.
  const glideUntil = useRef(0);
  // New messages glide in instead of jumping the list: when Luna approves a send, the bubble
  // appears at the bottom and the list used to snap there in one frame. First paint stays
  // instant (no slide-in on open), and reduced-motion keeps the instant jump.
  const toBottom = useCallback((smooth = false) => {
    const l = listRef.current; if (!l) return;
    if (smooth) {
      try { if (typeof matchMedia === "function" && matchMedia("(prefers-reduced-motion: reduce)").matches) smooth = false; } catch { /* no matchMedia (tests): smooth */ }
      if (smooth && typeof l.scrollTo !== "function") smooth = false; // jsdom has no Element.scrollTo
    }
    if (smooth) { glideUntil.current = Date.now() + 500; l.scrollTo({ top: l.scrollHeight, behavior: "smooth" }); }
    else l.scrollTop = l.scrollHeight;
    atBottom.current = true;
  }, []);
  // Entering edit mode glides the list to the bottom instead of snapping there, so the message being
  // edited stays in view while the keyboard opens. jsdom has no Element.scrollTo — fall back to the
  // instant jump there (and with reduced motion).
  const smoothToBottom = useCallback(() => {
    const l = listRef.current; if (!l) return;
    atBottom.current = true;
    if (typeof l.scrollTo === "function") { glideUntil.current = Date.now() + 500; l.scrollTo({ top: l.scrollHeight, behavior: "smooth" }); }
    else toBottom();
  }, [toBottom]);
  const prevMsgLen = useRef(msgs.length);
  useLayoutEffect(() => {
    const grew = msgs.length > prevMsgLen.current;
    prevMsgLen.current = msgs.length;
    if (q !== null || !grew) return; // searching, or nothing new: never move the list
    toBottom(fullMsgs.current && atBottom.current);
  }, [msgs.length, q, toBottom]);
  useEffect(() => {
    const l = listRef.current; if (!l) return;
    const onScroll = () => { atBottom.current = l.scrollHeight - l.scrollTop - l.clientHeight < 24; };
    // Notices, Luna, the reply bar or the keyboard can shrink the list; keep the newest message in view.
    const ro = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(() => { if (atBottom.current && Date.now() >= glideUntil.current) l.scrollTop = l.scrollHeight; });
    l.addEventListener("scroll", onScroll, { passive: true }); ro?.observe(l);
    return () => { l.removeEventListener("scroll", onScroll); ro?.disconnect(); };
  }, []);
  // Track the visible viewport (mobile keyboard) so the column fits above it.
  useEffect(() => {
    const v = window.visualViewport, root = document.documentElement;
    let full = window.innerHeight, width = window.innerWidth;
    const fit = () => { if (window.innerWidth !== width) { width = window.innerWidth; full = window.innerHeight; } full = Math.max(full, window.innerHeight); const h = Math.round(v ? v.height : window.innerHeight); root.style.setProperty("--app-h", `${h}px`); const kbd = h < full * 0.75; if (kbd) root.dataset.kbd = ""; else delete root.dataset.kbd; if (kbd && window.scrollY && !(v && v.scale > 1.01)) window.scrollTo(0, 0); };
    // The height transition lags the keyboard, so for a moment the composer sits below the visible
    // viewport and Chrome scrolls the page up to reveal the focused field; when the glide ends the
    // column then floats far above the keyboard with empty page below it. The chat page itself must
    // never scroll, so undo that reveal-scroll whenever it happens (resize or visual-viewport
    // scroll), except while pinch-zoomed, where panning is the user's own.
    const onChange = afterSettle(fit); // not on the transient sizes of an app switch (viewportSettle.ts)
    fit(); v?.addEventListener("resize", onChange); v?.addEventListener("scroll", onChange); window.addEventListener("resize", onChange);
    return () => { onChange.cancel(); v?.removeEventListener("resize", onChange); v?.removeEventListener("scroll", onChange); window.removeEventListener("resize", onChange); root.style.removeProperty("--app-h"); delete root.dataset.kbd; };
  }, []);
  // Every Besvar/Ret must focus the composer — even when the same message is already
  // selected, the keyboard is open, or focus was kept. The composer is pinned at the bottom
  // of the fixed-height column, so it is always in view once the column fits above the
  // keyboard; never scrollIntoView or focus-scroll here — while the column height glides,
  // the composer is briefly below the visible viewport, and the browser's reveal-scroll
  // then leaves the whole chat shifted up with empty page between composer and keyboard.
  // editId is a dependency so the effect can tell Ret (edit mode: glide the list down) from
  // Besvar (instant jump); the handled guard keeps an editId change alone from re-running the focus.
  const handledReplyFocus = useRef(0);
  useLayoutEffect(() => {
    if (!replyFocus || handledReplyFocus.current === replyFocus) return;
    let cancelled = false;
    const bring = () => {
      if (cancelled) return;
      handledReplyFocus.current = replyFocus;
      if (editId && motionConfig.enabled && !reducedMotion()) smoothToBottom(); else toBottom();
      const input = composerRef.current;
      if (!input) return;
      if (document.activeElement === input) input.blur();
      input.focus({ preventScroll: true });
    };
    const id = requestAnimationFrame(() => requestAnimationFrame(bring));
    return () => { cancelled = true; cancelAnimationFrame(id); };
  }, [replyFocus, editId, toBottom, smoothToBottom]);
  useEffect(() => { if (!editId) localStorage.setItem(draftKey, text); }, [text, draftKey, editId]);
  useEffect(() => { if (reply) localStorage.setItem(replyKey, reply.id); else localStorage.removeItem(replyKey); }, [reply?.id, replyKey]);
  const searchRef = useRef<HTMLInputElement>(null); const searchBtnRef = useRef<HTMLButtonElement>(null);
  const searchOpen = q !== null;
  // Focus without letting the browser scroll anything into view (that caused the jump).
  useLayoutEffect(() => {
    if (searchOpen) searchRef.current?.focus({ preventScroll: true });
    else if (refocusSearchBtn.current) { refocusSearchBtn.current = false; searchBtnRef.current?.focus({ preventScroll: true }); }
  }, [searchOpen]);
  const hits = q ? findHits(timelineMsgs.map((m) => m.body), q) : [];
  const curIdx = hits.length ? hits[Math.min(cur, hits.length - 1)] : -1;
  useEffect(() => { if (curIdx >= 0) listRef.current?.querySelector(`[data-i="${curIdx}"]`)?.scrollIntoView({ block: "center" }); }, [curIdx, q]);
  const send = async () => {
    if (sending || !plan || !text.trim() || (count(text) > cap && !retryKey)) return;
    setBusy(true); setStatus(null);
    const keyStore = `idem:${conv.id}`;
    const saved = { text, reply: reply?.id ?? null, key: retryKey ?? crypto.randomUUID() };
    localStorage.setItem(keyStore, JSON.stringify(saved));
    let r; try { r = await callFn("send-message", { conversation_id: conv.id, body: text, reply_to_id: editId ? null : (reply?.id ?? null), idempotency_key: saved.key, lang, ...(editId ? { edit_message_id: editId } : {}) }); } catch { r = { status: 0, data: null }; }
    setBusy(false);
    if (r.status === 200 && r.data?.status === "accepted") { setText(""); setReply(null); setEditId(null); localStorage.removeItem(draftKey); localStorage.removeItem(replyKey); localStorage.removeItem(keyStore); setStatus({ kind: "accepted" }); setAcceptedSeq((x) => x + 1); armFlash(r.data?.message_id); load(); }
    else showSendFailure(r, text);
  };
  // In edit mode there is no Slet button anywhere: Send is how a paused message is sent
  // (re-moderation plus a fresh delay). The only
  // way to delete while editing is to empty the field — that discards the paused message
  // with no confirm dialog.
  const onComposerText = (v: string) => {
    if (editId && text.trim() !== "" && v.trim() === "") {
      const id = editId;
      setEditId(null);
      setText("");
      void cancelHeldMessage(id);
      return;
    }
    setText(v);
  };
  // Same replies for every send-message outcome that is not "accepted" (send and edit-save).
  const showSendFailure = (r: { status: number; data: any }, shown: string) => {
    if (r.status === 200 && r.data?.status === "clarification_required") setStatus({ kind: "clarification" });
    else if (r.status === 200 && r.data?.status === "blocked") setStatus({ kind: "blocked", spans: r.data.spans ?? [], blockedText: shown, suggestion: typeof r.data.suggestion === "string" ? r.data.suggestion : "", reason: r.data.reason_code, explanation: cleanExplanation(r.data.explanation), house: cleanHouse(r.data.house) });
    else if (r.status === 200 && r.data?.status === "private_boundary") setStatus({ kind: "note", blockedText: da ? "Beskeden blev ikke sendt: Modtageren har blokeret et emne, som beskeden handler om. Ret beskeden og prøv igen." : "The message was not sent: the recipient has blocked a topic this message is about. Edit the message and try again." });
    else if (r.status === 200 && r.data?.status === "blocked_word") setStatus({ kind: "note", blockedText: da ? `Beskeden blev ikke sendt: Modtageren har blokeret ordet/sætningen "${r.data.word}". Ret beskeden og prøv igen.` : `The message was not sent: the recipient has blocked the word/phrase "${r.data.word}". Edit the message and try again.` });
    else if (r.status === 200 && r.data?.status === "rule" && smileyBlock(r.data)) { const sm = smileyBlock(r.data)!; setStatus({ kind: "blocked", spans: sm.spans, blockedText: shown, suggestion: "", reason: sm.reason, fixed: true }); }
    else if (r.status === 200 && r.data?.status === "rule") setStatus({ kind: "note", blockedText: ruleNote(da, r.data.rule) });
    else if (r.status === 200 && limitMsg(r.data)) { setStatus({ kind: "note", blockedText: limitMsg(r.data)! }); loadLim(); }
    else if (r.status === 200 && r.data?.status === "own_block") setStatus({ kind: "note", blockedText: da ? "Du har blokeret samtalen. Afblokér for at skrive." : "You blocked this conversation. Unblock it to write." });
    else if (r.status === 200 && r.data?.status === "cannot_deliver") setStatus({ kind: "note", blockedText: da ? "Beskeden kan ikke sendes i denne samtale." : "Messages cannot be sent in this conversation." });
    else if (r.data?.error === "invalid_reply") setStatus({ kind: "note", blockedText: da ? "Den valgte besked kan ikke besvares. Fjern svarvalget, og prøv igen." : "The selected message cannot be replied to. Remove the reply and try again." });
    else if (r.data?.error === "no_longer_pending") { setEditId(null); setStatus({ kind: "note", blockedText: da ? "Beskeden er allerede sendt, så den kan ikke rettes." : "The message has already been sent, so it cannot be edited." }); load(); }
    else if (r.data?.error === "read_only") setStatus({ kind: "readOnly" });
    else if (r.status === 429) setStatus({ kind: "rateLimited" });
    else setStatus({ kind: "techError" });
  };
  const receiveNow = async () => { await callFn("receive-now", { conv: conv.id }); load(); };
  const answer = async (id: string, action: "consent" | "decline") => {
    const iv = invs.find((x) => x.id === id);
    if (action === "decline") {
      const withdraw = !!iv?.mine && !!iv?.i_consented; const who = iv?.invitee_email ?? (da ? "personen" : "this person");
      const ok = await confirmDialog(withdraw
        ? { title: da ? "Træk invitationen tilbage?" : "Withdraw the invitation?", body: da ? `${who} kan ikke længere acceptere invitationen, og linket holder op med at virke. Du kan sende en ny invitation senere.` : `${who} will no longer be able to accept the invitation, and the link stops working. You can send a new invitation later.`, confirm: da ? "Træk tilbage" : "Withdraw", cancel: da ? "Annuller" : "Cancel", danger: true }
        : { title: da ? "Afvis invitationen?" : "Reject the invitation?", body: da ? `Ét afslag stopper invitationen af ${who}.` : `One rejection stops the invitation of ${who}.`, confirm: da ? "Afvis" : "Reject", cancel: da ? "Annuller" : "Cancel", danger: true });
      if (!ok) return;
    }
    const r: { status: number; data?: any } = await callFn("invite-email", { action, invitation_id: id, lang }).catch(() => ({ status: 0 }));
    load();
    if (action === "consent" && r.status === 502 && r.data?.data?.status === "mail_failed") { showToast(invText(lang).approvedMailFailed, { tone: "neutral", at: "top", ms: 9000 }); return; }
    showToast(r.status !== 200 ? (da ? "Det lykkedes ikke. Prøv igen." : "That didn't work. Try again.") : action === "consent" ? (da ? "Du har godkendt" : "You approved") : (da ? "Invitationen er stoppet" : "Invitation stopped"), { tone: r.status === 200 ? "success" : "neutral", at: "top", ms: 3000 });
  };
  /** Resend the mail, mint a link to copy, or remove an expired invitation. Returns a link when it could not be copied. */
  const manageInv = async (id: string, kind: "resend" | "link" | "remove"): Promise<string | null> => {
    const iv = invs.find((x) => x.id === id); const tx = invText(lang); const who = iv?.invitee_email ?? (da ? "personen" : "this person");
    if (kind === "remove") {
      if (!await confirmDialog({ title: tx.removeConfirmTitle, body: tx.removeConfirmBody(who), confirm: tx.remove, cancel: tx.cancel, danger: true })) return null;
      const { error } = await supabase.rpc("revoke_invitation", { inv: id });
      load(); showToast(error ? tx.failed : tx.removed, { tone: error ? "neutral" : "success", at: "top", ms: 3000 }); return null;
    }
    const r: { status: number; data?: any } = await callFn("invite-email", { action: kind, invitation_id: id, lang }).catch(() => ({ status: 0 }));
    load();
    if (r.data?.error === "rate_limited" || r.status === 429) { showToast(tx.rateLimited, { at: "top", ms: 4000 }); return null; }
    if (kind === "resend") { showToast(r.status === 200 ? tx.resent(who) : tx.sendFailed, { tone: r.status === 200 ? "success" : "neutral", at: "top", ms: r.status === 200 ? 4000 : 9000 }); return null; }
    const link = r.status === 200 ? String(r.data?.data?.link ?? "") : "";
    if (!link) { showToast(tx.failed, { at: "top", ms: 3000 }); return null; }
    const ok = await copyText(link, tx.copied, { tone: "success", at: "top", ms: 6000 });
    // On Android 13+ the system already confirms the copy; show the link field with the 72-hour note instead of a second pill.
    return ok && !(await osShowsClipboardConfirmAsync()) ? null : link;
  };
  const d = convDisplay({ others, pending_invitee: conv.pending_invitee, pending_alias: conv.pending_alias }, da, listDate(conv.pending_invited_at, lang)); const label = d.title;
  const replyWho = (m: Pick<ReplyTarget, "mine" | "sender_id" | "sender_name" | "sender_email">) => {
    if (m.mine) return da ? "dig selv" : "yourself";
    const o = (others ?? []).find((x) => x.user_id === m.sender_id);
    if (o) return labelOf(o);
    return m.sender_name || m.sender_email || (da ? "Modtageren" : "The recipient");
  };
  const sameSender = (a: Msg, b: Msg) => a.mine === b.mine && ((a.sender_id && b.sender_id) ? a.sender_id === b.sender_id : true);
  // Ret: first pause the message on the server (it must never be delivered while it is being edited,
  // even if the app is closed). If it was already delivered, say so and do not open the editor.
  const beginEdit = async (selected: Message) => {
    if (editBusy.current) return;
    editBusy.current = true;
    try {
      const { error } = await supabase.rpc("hold_delayed_message", { p_id: selected.id });
      if (error) {
        const gone = /no_longer_pending|not_found/.test(error.message ?? "");
        if (editId === selected.id) setEditId(null);
        if (gone) setStatus({ kind: "note", blockedText: da ? "Beskeden er allerede sendt, så den kan ikke rettes." : "The message has already been sent, so it cannot be edited." });
        else showToast(da ? "Beskeden kunne ikke sættes på pause. Prøv igen." : "Could not pause the message. Try again.", { at: "top", ms: 3000 });
        load();
        return;
      }
      setMsgs((cur) => cur.map((x) => x.id === selected.id ? { ...x, held: true, deliver_after: null } : x));
      setReply(null);
      setEditId(selected.id);
      startEditExit(selected.id);
      setText(selected.body);
      // The edited text is not a draft: it must not come back into the composer on reload.
      localStorage.removeItem(draftKey);
      setStatus(null);
      setReplyFocus((n) => n + 1);
      load();
    } finally { editBusy.current = false; }
  };
  // Delete a paused delayed message straight away, with no confirmation: it has not been
  // delivered yet, so there is nothing to undo — Slet just deletes it.
  const cancelHeldMessage = async (id: string) => {
    const { error } = await supabase.rpc("cancel_delayed_message", { p_id: id });
    if (error) { showToast(da ? "Beskeden kunne ikke slettes. Den er måske allerede sendt." : "The message could not be deleted. It may already have been sent.", { at: "top", ms: 3000 }); load(); return; }
    if (editId === id) { setEditId(null); setText(""); }
    setMsgs((cur) => cur.filter((x) => x.id !== id));
    showToast(da ? "Beskeden er slettet" : "Message deleted", { tone: "success", at: "top", ms: 2500 });
    load();
  };
  const beginReply = (selected: Message) => {
    if (sending) return;
    setReply({ id: selected.id, body: selected.body ?? null, mine: selected.mine, sender_id: selected.sender_id, sender_name: selected.sender_name, sender_email: selected.sender_email });
    setReplyFocus((n) => n + 1);
  };
  const toggleThumb = async (m: Message) => {
    const next = !m.i_thumbed;
    const nextCount = Math.max(0, (m.thumb_count ?? 0) + (next ? 1 : -1));
    setMsgs((list) => list.map((x) => x.id === m.id ? { ...x, i_thumbed: next, thumb_count: nextCount } : x));
    const { data, error } = await supabase.rpc("toggle_message_thumb", { p_message: m.id });
    const row = (Array.isArray(data) ? data[0] : data) as { i_thumbed?: boolean; thumb_count?: number } | undefined;
    if (error || row?.i_thumbed === undefined) {
      setMsgs((list) => list.map((x) => x.id === m.id ? { ...x, i_thumbed: m.i_thumbed, thumb_count: m.thumb_count } : x));
      const msg = String((error as { message?: string } | null)?.message ?? "");
      showToast(/read_only/.test(msg) ? t.readOnly : /own_block/.test(msg)
        ? (da ? "Du har blokeret samtalen. Afblokér for at skrive." : "You blocked this conversation. Unblock it to write.")
        : /cannot_deliver/.test(msg)
        ? (da ? "👍 kan ikke sættes i denne samtale." : "👍 cannot be added in this conversation.")
        : (da ? "Det lykkedes ikke. Prøv igen." : "That didn't work. Try again."), { at: "top", ms: 3000 });
      return;
    }
    setMsgs((list) => list.map((x) => x.id === m.id ? { ...x, i_thumbed: row.i_thumbed, thumb_count: row.thumb_count } : x));
  };
  return (
    <>
      <header className="topbar chat">
        <button className="icon" onClick={back} aria-label={t.back}><Icon d={<path d="M15 18l-6-6 6-6" />} /></button>
        <ColorDot lang={lang} conv={{ ...conv, color }} label={label} initial={d.initial} changed={setColor} />
        <div role="heading" aria-level={2} className="chattitle">{others.length ? others.map((o) => <button key={o.user_id} type="button" className="contact-heading" title={da ? "Privat kaldenavn" : "Private nickname"} onClick={() => rename([o])}>{labelOf(o)}</button>) : <>{conv.pending_invitation_id ? <button type="button" className="contact-heading" title={da ? "Privat kaldenavn" : "Private nickname"} onClick={() => rename(renameTargets(conv))}>{d.title}</button> : <span className="convname">{d.title}</span>}{d.status && <span className="meta convstatus"> · {d.status}</span>}</>}{left && <span className="meta convstatus"> · {da ? "du har forladt samtalen" : "you have left this conversation"}</span>}</div>
        <button ref={searchBtnRef} className="icon" aria-label={da ? "Søg i samtalen" : "Search conversation"} aria-pressed={q !== null} onClick={() => { setQ(q === null ? "" : null); setCur(0); }}><Icon d={<><circle cx="11" cy="11" r="7" /><path d="M21 21l-4.3-4.3" /></>} /></button>
        {conv.role === "parent" && !left && <button ref={addPersonRef} className="icon" aria-label={da ? "Invitér person til denne samtale" : "Invite person to this conversation"} aria-haspopup="dialog" aria-expanded={sheet === "addMember"} onClick={() => setSheet("addMember")}><Icon d={<><circle cx="9" cy="8" r="4" /><path d="M2 21c0-4 3-6 7-6s7 2 7 6" /><path d="M19 8v6M16 11h6" /></>} /></button>}
        {/* Conversation-only actions; app-wide settings live on the front-page menu. */}
        <Menu lang={lang} buttonRef={menuButtonRef} items={left ? [
          ...(renameTargets({ ...conv, others }).length ? [{ label: da ? "Kontaktens kaldenavn" : "Contact nickname", run: () => rename(renameTargets({ ...conv, others })) }] : []),
          { label: da ? "Eksportér samtale" : "Export conversation", run: () => setSheet("export"), divider: !!renameTargets({ ...conv, others }).length },
        ] : [
          ...(renameTargets({ ...conv, others }).length ? [{ label: da ? "Kontaktens kaldenavn" : "Contact nickname", run: () => rename(renameTargets({ ...conv, others })) }] : []),
          { label: muteMenuLabel(mute, da), run: mute ? () => { void unmute(); } : () => setMuteOpen(true), divider: !!renameTargets({ ...conv, others }).length },
          { label: da ? "Forsinkede beskeder" : "Delayed messages", checked: delayedOn, run: () => { void (async () => { const next = !delayedOn; const { error } = await supabase.rpc("set_delayed_send", { conv: conv.id, p_enabled: next }); if (error) { showToast(da ? "Kunne ikke gemme indstillingen. Prøv igen." : "Could not save the setting. Try again.", { at: "top", ms: 3000 }); return; } setDelayedOn(next); showToast(next ? (da ? "Forsinkede beskeder er slået til" : "Delayed messages are on") : (da ? "Forsinkede beskeder er slået fra" : "Delayed messages are off"), { tone: "success", at: "top", ms: 2500 }); })(); } },
          ...(pairRules ? [
            { label: t.windows, run: () => setSheet("times") },
            { label: da ? "Beskedfrekvens" : "Message frequency", run: () => setSheet("members") },
            { label: da ? "Blokeringer" : "Blocking lists", run: () => { setSheet("words"); } },
          ] : [
            { label: da ? "Deltagere" : "Participants", run: () => setSheet("members") },
          ]),
          { label: da ? "Eksportér samtale" : "Export conversation", run: () => setSheet("export"), divider: true },
          { label: da ? "Rapportér" : "Report", run: () => setSheet("report"), divider: true },
          ...(blocked ? [{ label: da ? "Afblokér samtale" : "Unblock conversation", run: () => { void askBlock(false); } }]
            : pairRules ? [{ label: da ? "Blokér samtale" : "Block conversation", run: () => { void askBlock(true); }, danger: true }]
            : []),
          { label: da ? "Forlad samtalen" : "Leave conversation", run: () => { setLeaveOpen(true); }, danger: true, divider: true },
          ...(!pairRules ? [{ label: da ? "Beskedfrekvens, Modtagetider og Blokér er kun til chats, hvor præcis to kan skrive. Gemte indstillinger huskes og bruges igen, hvis I igen bliver to der skriver." : "Message frequency, receive times and Block are only for chats where exactly two people can write. Saved settings are kept and used again if it goes back to two writers.", note: true }] : []),
        ]} />
        {/* Search overlays the header row (no layout shift: the invite card and messages stay put). */}
          {q !== null && <div className="searchbar" role="search">
          <input type="search" name="conversation-search" autoComplete="off" enterKeyHint="search" ref={searchRef} aria-label={da ? "Søg i viste beskeder" : "Search visible messages"} placeholder={da ? "Søg i viste beskeder" : "Search visible messages"} value={q} onChange={(e) => { setQ(e.target.value); setCur(0); }}
            onKeyDown={(e) => { if (e.key === "Enter" && hits.length) setCur((cur + (e.shiftKey ? hits.length - 1 : 1)) % hits.length); }} />
          <span className="meta count" aria-live="polite">{q.trim() ? (hits.length ? `${Math.min(cur, hits.length - 1) + 1}/${hits.length}` : "0/0") : ""}</span>
          <button className="icon" aria-label={da ? "Forrige" : "Previous"} disabled={!hits.length} onClick={() => setCur((cur + hits.length - 1) % hits.length)}><Icon d={<path d="M6 15l6-6 6 6" />} /></button>
          <button className="icon" aria-label={da ? "Næste" : "Next"} disabled={!hits.length} onClick={() => setCur((cur + 1) % hits.length)}><Icon d={<path d="M6 9l6 6 6-6" />} /></button>
          <button className="icon" aria-label={da ? "Luk søgning" : "Close search"} onClick={closeSearch}>✕</button>
        </div>}
      </header>
      <PendingBar lang={lang} me={session.user.id} invs={invs} answer={answer} manage={manageInv} />
      {pending > 0 && <div className="notice row"><span>{t.pending(pending)}</span><span className="spacer" /><button onClick={receiveNow}>{t.receiveNow}</button></div>}
      <div className="msgs" aria-live="polite" ref={listRef}>
        {msgs.length === 0 && <p className="meta">{t.empty}</p>}
        {groupMessagesByDay(timelineMsgs).map((g) => <section className="day-group" key={g.key}>
          <div className="day-sep" role="separator" aria-label={dayLabel(g.msgs[0].created_at, lang)}><span>{dayLabel(g.msgs[0].created_at, lang)}</span></div>
          {g.msgs.map((m, j) => { const i = g.start + j; const newDay = j === 0; return <Fragment key={m.id}>{eventsBefore(events, timelineMsgs, i).map((e) => <EventNotice key={e.id} e={e} lang={lang} />)}<MessageBubble m={m} lang={lang} index={i} hit={i === curIdx} tailed={newDay || !sameSender(timelineMsgs[i - 1], m)} flash={m.mine && m.id === flashId} slideIn={slideIds.has(m.id)} editingOut={m.id === exitingEditId} canReply={!left && conv.role !== "reader" && !sending && !blocked} canReact={!left && conv.role !== "reader" && !isPendingSend(m.deliver_after, tickNow) && !blocked} onReply={beginReply} onThumb={toggleThumb} pendingSec={pendingSeconds(m.deliver_after, tickNow)} onEdit={m.mine && (isPendingSend(m.deliver_after, tickNow) || isHeldMessage(m)) && !m.att_mime && !blocked ? beginEdit : undefined} onDelete={m.mine && (isPendingSend(m.deliver_after, tickNow) || isHeldMessage(m)) && !blocked ? (mm) => void cancelHeldMessage(mm.id) : undefined} onBlock={!m.mine ? () => { setSheet("words"); } : undefined} onReport={!m.mine ? (msg) => openFilterReport({ kind: "received", conversationId: conv.id, messageId: msg.id, messageText: (msg.body || "").trim() || (msg.att_name ? `[${msg.att_name}]` : "–"), who: replyWho(msg), sentAt: msg.created_at }) : undefined}>{q ? markAll(m.body, q, i === curIdx) : m.body}{m.att_mime && <AttachmentView lang={lang} m={m} />}</MessageBubble></Fragment>; })}
        </section>)}
        {eventsBefore(events, timelineMsgs, timelineMsgs.length).map((e) => <EventNotice key={e.id} e={e} lang={lang} />)}
        <div ref={endRef} />
      </div>
      {status?.kind === "blocked" && <BlockedNotice key={status.blockedText} lang={lang} reason={status.reason} house={status.house} explanation={status.explanation} spans={status.spans ?? []} blockedText={status.blockedText ?? ""} suggestion={status.suggestion ?? ""} onUse={() => { setText(applySuggestion(text, status.suggestion)); setStatus(null); }} onClose={() => setStatus(null)} onReport={status.fixed ? undefined : () => openFilterReport({ kind: "blocked", conversationId: conv.id, messageText: status.blockedText ?? "", who: da ? "Dig" : "You", sentAt: new Date().toISOString() })} />}
      {status?.kind === "clarification" && <div className="notice" role="alert">{da ? "Beskeden er ikke sendt. Vi er usikre på, hvad du mener. Vil du skrive det lidt tydeligere?" : "Your message was not sent. We’re not sure what you mean. Could you write it a little more clearly?"}</div>}
      {status?.kind === "note" && <div className="notice" role="alert">{status.blockedText}</div>}
      {status && status.kind !== "blocked" && status.kind !== "note" && status.kind !== "clarification" && status.kind !== "accepted" && <div className="err" role="status">{(t as any)[status.kind]}</div>}
      {/* Approval is shown visually by the bubble flash; screen readers get a polite, visually hidden announcement. */}
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">{status?.kind === "accepted" && <span key={acceptedSeq}>{t.accepted}</span>}</div>
      {blocked && !left ? (
        <div className="notice conv-blocked" role="status">
          <p>{da ? "Du har blokeret samtalen. Ingen kan skrive her." : "You blocked this conversation. No one can write here."}</p>
          <div className="conv-blocked-actions"><button type="button" onClick={() => { void askBlock(false); }}>{da ? "Afblokér" : "Unblock"}</button></div>
        </div>
      ) : !left && conv.role !== "reader" ? (
        <div className={`card composer${editId ? " is-editing" : ""}`}><fieldset className="composer-fields" disabled={sending}>
          <ComposerInput lang={lang} text={text} onText={onComposerText} textareaRef={composerRef} plan={plan} cap={cap} busy={sending} file={file} onFile={setFile} openPlans={openPlans} retry={!!retryKey} canSend={!!file || !!text.trim()} onSend={() => { if (file) attachmentSend.current?.(); else send(); }} countdownUntil={!file && !text.trim() && !editId && pendingSend ? pendingSend.deliver_after : null} onSendNow={() => { if (pendingSend) void releaseNow(pendingSend.id); }} leading={reply ? <ReplyComposer who={replyWho(reply)} body={reply.body} unavailable={reply.body == null} lang={lang} onCancel={() => { setReply(null); composerRef.current?.focus(); }} /> : null} statusSlot={<LunaIndicator checking={sending} accepted={status?.kind === "accepted"} label={t.sending} pendingText={sending ? (file ? (text.trim() || file.name) : text) : undefined} />} recipientBlocks={recipientBlocks} />
          <AttachBar lang={lang} conv={conv.id} plan={plan} openPlans={openPlans} caption={text} file={file} setFile={setFile} sendRef={attachmentSend} cap={cap} replyTo={reply?.id ?? null} onBusy={setAttachmentBusy} limitMsg={limitMsg} sent={(messageId) => { setText(""); setReply(null); localStorage.removeItem(draftKey); localStorage.removeItem(replyKey); setStatus({ kind: "accepted" }); setAcceptedSeq((x) => x + 1); armFlash(messageId); load(); loadLim(); }} />
          {(() => { const wait = lim?.next_at ? Math.ceil((new Date(lim.next_at).getTime() - Date.now()) / 1000) : 0; return wait > 0 ? <p className="meta" role="status">{da ? `Du kan sende igen ${waitText(wait, true)}.` : `You can send again ${waitText(wait, false)}.`}</p> : null; })()}
        </fieldset></div>) : <div className="notice" role="note">{t.readOnly}</div>}
      {sheet === "report" && <SheetView title={reportStep === "preview" ? (da ? "Rapportér · Tjek og send" : "Report · Check and send") : (da ? "Rapportér" : "Report")} close={() => { setSheet(null); setReportStep("edit"); }} lang={lang} anchor={menuButtonRef}><ReportForm lang={lang} conv={conv.id} msgs={msgs} who={(m) => m.mine ? (da ? "Dig" : "You") : replyWho(m)} onStep={setReportStep} done={() => { setSheet(null); setReportStep("edit"); }} /></SheetView>}
      {sheet === "filterReport" && filterReport && <SheetView title={messageReportTitle(lang)} close={closeFilterReport} lang={lang} anchor={menuButtonRef}><MessageReportForm lang={lang} draft={filterReport} done={closeFilterReport} /></SheetView>}
      {sheet === "words" && <SheetView title={da ? "Blokeringer" : "Blocking lists"} close={() => setSheet(null)} lang={lang}><BlockingLists key={`${session.user.id}:${conv.id}`} session={session} lang={lang} conv={conv.id} /></SheetView>}
      {sheet === "members" && <SheetView title={pairRules ? (da ? "Beskedfrekvens" : "Message frequency") : (da ? "Deltagere" : "Participants")} close={() => setSheet(null)} lang={lang}><Members lang={lang} conv={conv.id} isParent={conv.role === "parent"} openWords={() => setSheet("words")} /></SheetView>}
      {left && <div className="notice" role="status">{da ? "Du har forladt samtalen. Du kan læse det, der blev skrevet, mens du var med." : "You have left the conversation. You can read what was written while you were in it."}</div>}
      {leaveOpen && <LeaveCard lang={lang} group={(conv.others?.length ?? 0) > 1} hidden={sheet === "export"} busy={leaveBusy} onClose={() => { if (!leaveBusy) setLeaveOpen(false); }} onExport={() => setSheet("export")} onConfirm={(hide) => { void confirmLeave(hide); }} />}
      {sheet === "export" && <SheetView title={da ? "Udskrift af samtale" : "Conversation transcript"} close={() => setSheet(null)} lang={lang}><ConversationExport lang={lang} conv={conv.id} plan={plan} onPlan={setPlan} ownEmail={session.user.email ?? ""} openPlans={() => { setSheet(null); openPlans(); }} /></SheetView>}
      {sheet === "addMember" && <SheetView title={da ? "Invitér person til denne samtale" : "Invite person to this conversation"} close={() => setSheet(null)} lang={lang} anchor={addPersonRef}><AddMember lang={lang} conv={conv.id} done={(toast, tone = "success") => { load(); setSheet(null); showToast(toast, { tone, ms: tone === "success" ? 4000 : 9000, at: "top" }); }} openPlans={openPlans} /></SheetView>}
      {muteOpen && <MuteDialog lang={lang} done={(d) => { setMuteOpen(false); if (d) void applyMute(d); }} />}
      {sheet === "times" && <SheetView title={t.windows} close={() => setSheet(null)} lang={lang}><ReceiveSettings key={`${session.user.id}:${conv.id}`} lang={lang} conv={conv.id} onCancel={() => setSheet(null)} /></SheetView>}
    </>
  );
}

type Member = { user_id: string; label: string; role: string; me: boolean };
export const roleName = (r: string, da: boolean) => r === "parent" ? (da ? "Part" : "Party") : r === "writer" ? (da ? "Læse og skrive" : "Read and write") : (da ? "Kun læse" : "Read only");
function Members({ lang, conv, isParent, openWords }: { lang: Lang; conv: string; isParent: boolean; openWords: () => void }) {
  const da = lang === "da";
  const [ms, setMs] = useState<Member[] | null>(() => peekCard<Member[]>(`members:${conv}`) ?? null); const [err, setErr] = useState("");
  const load = useCallback(async () => { try { const data = await fetchMembers(conv); setMs(data); } catch { setErr(da ? "Kunne ikke hente deltagere." : "Could not load participants."); } }, [conv, da]);
  useEffect(() => { load(); }, [load]);
  const act = async (fn: string, args: Record<string, unknown>, c: { title: string; body?: string; confirm: string; danger?: boolean; done?: string }) => {
    if (!await confirmDialog({ ...c, cancel: da ? "Annuller" : "Cancel" })) return; setErr("");
    const done = c.done;
    const { error } = await supabase.rpc(fn, { conv, ...args });
    if (error) { setErr(da ? "Handlingen mislykkedes." : "The action failed."); return; }
    if (done) showToast(done, { tone: "success", at: "top", ms: 3000 });
    load();
  };
  if (!ms) return err ? <p className="meta" role="status">{err}</p> : <CardSkeleton lang={lang} minHeight={300} rows={[35, 25, "gap", 45, 25, "gap", 95, 90, 70]} />;
  const pairRules = ms.filter((m) => isWriterRole(m.role)).length === 2;
  return (
    <div>
      <ul className="member-list">{ms.map((m) => { const name = m.me ? (da ? "Dig" : "You") : m.label; return <li key={m.user_id}>
        <div className="member-main">
          <span className="member-text"><span className="member-name" title={m.me ? undefined : m.label}>{name}</span><span className="member-role">{roleName(m.role, da)}</span></span>
        </div>
        {isParent && !m.me && m.role !== "parent" && <div className="member-actions">
          {m.role === "writer" && <button type="button" className="ghost" onClick={() => act("set_member_role", { p_user: m.user_id, p_role: "reader" }, { title: da ? `Gør ${m.label} til "Kun læse"?` : `Make ${m.label} read only?`, body: da ? "Personen kan stadig læse med, men ikke skrive. Skriveadgang kræver en ny invitation." : "They can still read but not write. Write access needs a new invitation.", confirm: da ? "Gør til kun læse" : "Make read only", done: da ? "Rollen er ændret" : "Role changed" })}>{da ? "Gør til kun læse" : "Make read only"}</button>}
          <button type="button" className="ghost danger" onClick={() => act("remove_member", { p_user: m.user_id }, { title: da ? `Fjern ${m.label} fra samtalen?` : `Remove ${m.label}?`, body: da ? "Personen kan ikke længere se nye eller gamle beskeder her." : "They can no longer see new or old messages here.", confirm: da ? "Fjern" : "Remove", danger: true, done: da ? "Personen er fjernet" : "Person removed" })}>{da ? "Fjern" : "Remove"}</button>
        </div>}
        {pairRules && !m.me && isWriterRole(m.role) && <PersonSettings lang={lang} sender={m.user_id} label={m.label} />}
      </li>; })}</ul>
      {!pairRules && <p className="meta member-note">{da ? "Beskedfrekvens, Modtagetider og Blokér gælder kun, når præcis to kan skrive i chatten. Andre, der kun kan læse, tæller ikke. Gemte indstillinger huskes og bruges igen, hvis I igen bliver to der skriver." : "Message frequency, receive times and Block only apply when exactly two people can write in the chat. People who can only read do not count. Saved settings are kept and used again if it goes back to two writers."}</p>}
      <p className="meta member-note">{da ? "Parterne kan fjerne ekstra deltagere eller gøre en skrivende deltager til kun læse. At give skriveadgang kræver en ny invitation, som alle parter skal godkende." : "Parties can remove extra participants or make a writer read only. Granting write access needs a new invitation that all parties approve."}</p>
      {pairRules && <p className="meta member-note">{da ? "Blokerede ord og sætninger gælder for hele denne samtale: " : "Blocked words and phrases apply to this whole conversation: "}<button type="button" className="linkish" onClick={openWords}>{da ? "Blokerede ord" : "Blocked words"}</button></p>}
      {err && <p className="err" role="alert">{err}</p>}
    </div>);
}

/** Compact, collapsed-by-default bar for pending invitations (one thin line; tap to expand a short list). */
function PendingBar({ lang, me, invs, answer, manage }: { lang: Lang; me: string; invs: Pending[]; answer: (id: string, action: "consent" | "decline") => void; manage: (id: string, kind: "resend" | "link" | "remove") => Promise<string | null> }) {
  const da = lang === "da"; const tx = invText(lang);
  const [open, setOpen] = useState(false);
  const [shown, setShown] = useState<{ id: string; link: string } | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const listId = useId();
  const seeded = invs.length > 0;
  const [held, setHeld] = useState<Pending[]>(invs);
  const [inFlow, setInFlow] = useState(seeded);
  const [expanded, setExpanded] = useState(seeded);
  useLayoutEffect(() => {
    if (invs.length) {
      setHeld(invs);
      if (!inFlow) {
        setInFlow(true);
        setExpanded(false);
        const id = requestAnimationFrame(() => requestAnimationFrame(() => setExpanded(true)));
        return () => cancelAnimationFrame(id);
      }
    } else if (inFlow) {
      setExpanded(false);
    }
  }, [invs, inFlow]);
  useEffect(() => {
    if (expanded || invs.length) return;
    const reduce = typeof window !== "undefined" && window.matchMedia?.("(prefers-reduced-motion: reduce)")?.matches;
    const ms = reduce ? 0 : 280;
    const t = setTimeout(() => { setInFlow(false); setHeld([]); }, ms);
    return () => clearTimeout(t);
  }, [expanded, invs.length]);
  if (!inFlow && !held.length) return null;
  const rows = held;
  const mail = (iv: Pending) => iv.invitee_email ?? (da ? "(ukendt e-mail)" : "(unknown email)");
  const live = rows.filter((iv) => !iv.expired);
  const needMe = live.filter((iv) => !iv.i_consented).length;
  const summary = invBarTitle(lang, rows.length);
  const run = async (id: string, kind: "resend" | "link" | "remove") => {
    if (busyId) return; setBusyId(id);
    try { const link = await manage(id, kind); setShown(link ? { id, link } : null); } finally { setBusyId(null); }
  };
  const withdrawBtn = (iv: Pending, busy?: boolean) => (
    <button type="button" className="pendbar-btn" disabled={busy} onClick={() => answer(iv.id, "decline")}>{da ? "Træk tilbage" : "Withdraw"}</button>
  );
  return (
    <div className={`pendbar-slot${expanded ? " is-in" : ""}`}>
      <div className="pendbar-slot-inner">
    <div className={`pendbar${open ? " is-open" : ""}${needMe ? " needs-me" : ""}`}>
      <button type="button" className="pendbar-head" aria-expanded={open} aria-controls={listId} onClick={() => setOpen(!open)}>
        <span className="pendbar-dot" aria-hidden="true" />
        <span className="pendbar-sum">{summary}</span>
        <svg className="pendbar-chev" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 9l6 6 6-6" /></svg>
      </button>
      <div className="pendbar-body" id={listId} inert={!open} aria-hidden={!open}><div className="pendbar-inner">
        <ul className="pendbar-list">
          {rows.map((iv) => { const can = invActions(iv); const busy = busyId === iv.id; const missing = invMissing(lang, iv.missing_approvers, me); return <li key={iv.id} className="pendrow">
            <div className="pendrow-main">
              <div className="pendrow-who"><strong>{mail(iv)}</strong>{iv.expired && <span className="pend-tag">{tx.expired}</span>}</div>
              <div className="pendrow-status">
                <div className="meta">{invProgress(lang, iv.role, iv.consents, iv.required)}</div>
                {missing && <div className="meta">{missing}</div>}
              </div>
              {iv.mail_failed && !iv.expired && <div className="err pendrow-err" role="status">{tx.mailFailed}</div>}
            </div>
            {can.approve ? <div className="pendrow-act"><button type="button" className="textbtn" onClick={() => answer(iv.id, "decline")}>{da ? "Afvis" : "Reject"}</button><button type="button" className="textbtn strong" onClick={() => answer(iv.id, "consent")}>{da ? "Godkend" : "Approve"}</button></div>
              : can.withdraw && !can.resend ? <div className="pendrow-act">{withdrawBtn(iv)}</div> : null}
            {(can.resend || can.copyLink || can.remove) && <div className="pendrow-act pendrow-act-wide">
              {can.remove && <button type="button" className="textbtn" disabled={busy} onClick={() => run(iv.id, "remove")}>{tx.remove}</button>}
              {can.withdraw && can.resend && withdrawBtn(iv, busy)}
              {can.copyLink && <button type="button" className="textbtn" disabled={busy} onClick={() => run(iv.id, "link")}>{tx.copyLink}</button>}
              {can.resend && <button type="button" className="textbtn strong" disabled={busy} onClick={() => run(iv.id, "resend")}>{tx.resend}</button>}
            </div>}
            {shown?.id === iv.id && <div className="pendrow-link"><label className="meta" htmlFor={`invlink-${iv.id}`}>{tx.copyFallback}</label><input id={`invlink-${iv.id}`} readOnly value={shown.link} aria-label={tx.linkLabel} onFocus={(e) => e.currentTarget.select()} ref={(el) => { el?.focus(); el?.select(); }} /></div>}
          </li>; })}
        </ul>
        {live.some((iv) => !iv.i_consented) && <p className="meta pendbar-note">{da ? "Ét afslag stopper invitationen." : "One rejection stops the invitation."}</p>}
      </div></div>
    </div>
      </div>
    </div>
  );
}

function AddMember({ lang, conv, done, openPlans }: { lang: Lang; conv: string; done: (toast: string, tone?: "success" | "neutral") => void; openPlans: () => void }) {
  const da = lang === "da";
  const [email, setEmail] = useState(() => getInviteEmailDraft("member")); const [role, setRole] = useState("reader"); const [busy, setBusy] = useState(false); const [msg, setMsg] = useState<{ ok: boolean; text: string; plan?: boolean } | null>(null);
  const pick = useInviteContactPick(lang, (addr) => { setEmail(addr); if (msg && !msg.ok) setMsg(null); }, "member");
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); if (busy || shouldIgnoreInviteSubmit()) return;
    const addr = email.trim();
    if (!EMAIL_RE.test(addr)) { setMsg({ ok: false, text: da ? "Skriv en gyldig e-mailadresse, fx navn@eksempel.dk." : "Enter a valid email address, e.g. name@example.com." }); return; }
    setBusy(true); setMsg(null);
    let r; try { r = await callFn("invite-email", { action: "member", conversation_id: conv, email: addr, role, lang }); } catch { r = { status: 0, data: null as any }; }
    setBusy(false);
    if (r.status === 200) { blurActive(); setInviteEmailDraft("member", ""); done(r.data?.data?.status === "sent" ? (da ? `Invitation sendt til ${addr}.` : `Invitation sent to ${addr}.`) : (da ? `Anmodning sendt for ${addr} – afventer godkendelse.` : `Request sent for ${addr} – awaiting approval.`)); }
    else if (r.status === 502 && r.data?.data?.status === "mail_failed") { blurActive(); done(invText(lang).sendFailed, "neutral"); }
    else if (r.data?.error === "plan_required") setMsg({ ok: false, text: da ? "Kun brugere på Premium-planen (79 kr./md.) kan tilføje ekstra personer. Du kan skifte plan under Abonnement (testfunktion – ingen betaling)." : "Only users on Premium (79 DKK/month) can add extra people. You can switch under Plan (test feature – no payment).", plan: true });
    else setMsg({ ok: false, text: r.data?.error === "own_block" ? (da ? "Du har blokeret samtalen. Afblokér for at invitere." : "You blocked this conversation. Unblock it to invite.") : r.data?.error === "rate_limited" ? (da ? "Du har sendt mange invitationer i dag." : "Too many invitations today.") : r.data?.error === "bad_input" ? (da ? "Tjek e-mailadressen. Personen må ikke allerede være med." : "Check the email. The person must not already be a member.") : (da ? "Invitationen kunne ikke oprettes." : "The invitation could not be created.") });
  };
  return (
    <form onSubmit={submit} noValidate>
      <p className="meta">{da ? "Fx advokat eller sagsbehandler. Personen får først adgang, når alle i samtalen har godkendt. Ét afslag stopper det. Personen ser ingen beskeder fra før." : "E.g. a lawyer or caseworker. Access only after everyone approves. One rejection stops it. No earlier history is shown."}</p>
      <div className="invite-email-head"><label htmlFor="me">{da ? "E-mail" : "Email"}</label>{pick.button}</div>
      <input id="me" {...inviteEmailProps} required aria-invalid={msg && !msg.ok ? true : undefined} aria-describedby={msg && !msg.ok ? "me-err" : undefined} value={email} onChange={(e) => { setEmail(e.target.value); if (msg && !msg.ok) setMsg(null); }} />
      {msg && !msg.plan && <p id="me-err" ref={(el) => el?.scrollIntoView?.({ block: "nearest" })} className={msg.ok ? "meta field-msg" : "err field-msg"} role={msg.ok ? "status" : "alert"}>{msg.text}</p>}
      {pick.panel}
      <label>{da ? "Rolle" : "Role"}</label>
      <Choice name="role" value={role} set={setRole} opts={[["reader", da ? "Kun læse" : "Read only"], ["writer", da ? "Læse og skrive" : "Read and write"]]} />
      <div className="row end"><button type="submit" disabled={busy}>{busy ? (da ? "Sender…" : "Sending…") : (da ? "Send til godkendelse" : "Send for approval")}</button></div>
      {msg?.plan && <><p className="err" role="alert">{msg.text}</p><div className="row end"><button type="button" onClick={openPlans}>{da ? "Se planer" : "See plans"}</button></div></>}
    </form>
  );
}


function NewPassword({ lang, done }: { lang: Lang; done: () => void }) {
  const da = lang === "da";
  const [email, setEmail] = useState("");
  useEffect(() => { supabase.auth.getUser().then(({ data }) => setEmail(data.user?.email ?? "")); }, []);
  const [pw, setPw] = useState(""); const [pw2, setPw2] = useState(""); const [msg, setMsg] = useState(""); const [ok, setOk] = useState(false);
  const pair = passwordPairState(pw, pw2);
  const ready = passwordMeetsRules(pw, email) && passwordsMatch(pw, pw2);
  const submit = async (e: React.FormEvent) => {
    e.preventDefault(); if (!ready) return;
    const r = await supabase.auth.updateUser({ password: pw });
    if (r.error) setMsg(da ? "Adgangskoden kunne ikke gemmes." : "The password could not be saved.");
    else { setOk(true); setMsg(da ? "Ny adgangskode gemt." : "New password saved."); }
  };
  if (ok) return <><p className="notice" role="status">{msg}</p><div className="row end"><button type="button" onClick={done}>OK</button></div></>;
  return (<form onSubmit={submit}>
    <label htmlFor="np">{da ? "Ny adgangskode" : "New password"}</label><PasswordInput id="np" lang={lang} value={pw} onChange={setPw} minLength={8} autoComplete="new-password" describedBy="nprules" />
    <PasswordRulesList lang={lang} password={pw} email={email} id="nprules" />
    <label htmlFor="np2">{pwText[lang].repeat}</label>
    <PasswordInput id="np2" lang={lang} value={pw2} onChange={(v) => { setPw2(v); setMsg(""); }} minLength={8} autoComplete="new-password" invalid={pair === "mismatch"} describedBy="nperr" />
    <PasswordPairStatus lang={lang} a={pw} b={pw2} id="nperr" />
    {msg && <p className="err" role="alert">{msg}</p>}
    <div className="row end"><button type="submit" disabled={!ready}>{da ? "Gem" : "Save"}</button></div>
  </form>);
}

function AccountPanel({ lang, openPlans, onForgot }: { lang: Lang; openPlans: () => void; onForgot: (email: string) => void }) {
  const da = lang === "da";
  const [email, setEmail] = useState("");
  useEffect(() => { supabase.auth.getUser().then(({ data }) => setEmail(data.user?.email ?? "")); }, []);
  const [cur, setCur] = useState(""); const [pw, setPw] = useState(""); const [pw2, setPw2] = useState(""); const [pwMsg, setPwMsg] = useState<[boolean, string] | null>(null);
  const [ne, setNe] = useState(""); const [ep, setEp] = useState(""); const [eMsg, setEMsg] = useState<[boolean, string] | null>(null); const [busy, setBusy] = useState(false);
  const changePw = async (e: React.FormEvent) => {
    e.preventDefault(); setPwMsg(null);
    if (!passwordsMatch(pw, pw2) || !passwordMeetsRules(pw, email)) return;
    setBusy(true);
    const re = await supabase.auth.signInWithPassword({ email, password: cur });
    if (re.error) { setBusy(false); setPwMsg([false, wrongPasswordLabel(lang)]); return; }
    const r = await supabase.auth.updateUser({ password: pw }); setBusy(false);
    setPwMsg(r.error ? [false, da ? "Kunne ikke gemme. Den skal være ny og opfylde kravene." : "Could not save. It must be new and meet the requirements."] : [true, da ? "Adgangskoden er skiftet." : "Password changed."]);
    if (!r.error) { setCur(""); setPw(""); setPw2(""); }
  };
  const changeEmail = async (e: React.FormEvent) => {
    e.preventDefault(); setEMsg(null); setBusy(true);
    let r; try { r = await callFn("account-mail", { action: "change_email", password: ep, new_email: ne, lang }); } catch { r = { status: 0, data: null as any }; }
    setBusy(false);
    const err = r.data?.error;
    setEMsg(r.status === 200 ? [true, da ? `Vi har sendt et bekræftelseslink til ${ne}. E-mailen skiftes, når du trykker på linket. ${email} får besked om ændringen.` : `We sent a confirmation link to ${ne}. The email changes when you open it. ${email} is notified.`]
      : [false, err === "wrong_password" ? wrongPasswordLabel(lang)
        : err === "rate_limited" ? (da ? "For mange forsøg. Prøv igen om en time." : "Too many attempts. Try again in an hour.")
        : err === "email_taken" ? (da ? "Den e-mail kan ikke bruges." : "That email cannot be used.")
        : err === "address_rejected" ? (da ? "Denne e-mailadresse kan ikke bruges i Rolff, fordi den kan opfattes som sårende. Vælg en anden." : "This e-mail address cannot be used in Rolff because it may be seen as hurtful. Please choose another one.")
        : err === "check_unavailable" ? (da ? "E-mailadressen kunne ikke tjekkes lige nu. Prøv igen senere." : "The e-mail address could not be checked right now. Please try again later.")
        : err === "test_mail_blocked" ? (da ? "I testversionen kan der kun sendes til godkendte testadresser." : "In the test version mail only goes to approved test addresses.")
        : (da ? "Noget gik galt. Prøv igen." : "Something went wrong. Try again.")]);
    if (r.status === 200) setEp("");
  };
  return (<>
    <p className="account-email">{da ? "Din e-mail: " : "Your email: "}<strong>{email}</strong></p>
    <form onSubmit={changePw}>
      <h2>{da ? "Skift adgangskode" : "Change password"}</h2>
      <label htmlFor="cp">{da ? "Nuværende adgangskode" : "Current password"}</label>
      <CurrentPasswordField id="cp" lang={lang} value={cur} onChange={(v) => { setCur(v); if (pwMsg && !pwMsg[0]) setPwMsg(null); }} email={email} onForgot={onForgot} wrong={!!(pwMsg && !pwMsg[0] && /forkert|wrong/i.test(pwMsg[1]))} errorId="cp-err" />
      <label htmlFor="cp1">{da ? "Ny adgangskode" : "New password"}</label><PasswordInput id="cp1" lang={lang} value={pw} onChange={setPw} minLength={8} autoComplete="new-password" describedBy="cprules" />
      <PasswordRulesList lang={lang} password={pw} email={email} id="cprules" />
      <label htmlFor="cp2">{pwText[lang].repeat}</label>
      <PasswordInput id="cp2" lang={lang} value={pw2} onChange={setPw2} minLength={8} autoComplete="new-password" invalid={passwordPairState(pw, pw2) === "mismatch"} describedBy="cperr" />
      <PasswordPairStatus lang={lang} a={pw} b={pw2} id="cperr" />
      {pwMsg && !(!pwMsg[0] && /forkert|wrong/i.test(pwMsg[1])) && <p className={pwMsg[0] ? "notice" : "err"} role={pwMsg[0] ? "status" : "alert"}>{pwMsg[1]}</p>}
      <div className="row end"><button type="submit" disabled={busy || !passwordMeetsRules(pw, email) || !passwordsMatch(pw, pw2)}>{da ? "Skift adgangskode" : "Change password"}</button></div>
    </form>
    <form onSubmit={changeEmail} style={{ marginTop: 24 }}>
      <h2>{da ? "Skift e-mail" : "Change email"}</h2>
      <label htmlFor="ne">{da ? "Ny e-mail" : "New email"}</label><input id="ne" type="email" required autoComplete="email" value={ne} onChange={(e) => setNe(e.target.value)} />
      <label htmlFor="ep">{da ? "Din adgangskode" : "Your password"}</label>
      <CurrentPasswordField id="ep" lang={lang} value={ep} onChange={(v) => { setEp(v); if (eMsg && !eMsg[0]) setEMsg(null); }} email={email} onForgot={onForgot} wrong={!!(eMsg && !eMsg[0] && /forkert|wrong/i.test(eMsg[1]))} errorId="ep-err" />
      <p className="meta">{da ? "Vi sender et bekræftelseslink til den nye adresse og en besked til den nuværende. Din e-mail er dit navn over for andre, så den nye adresse tjekkes først for sårende indhold, og de andre i dine samtaler får en lille besked, når skiftet er bekræftet." : "We send a confirmation link to the new address and a notice to the current one. Your e-mail is your name towards others, so the new address is checked for hurtful content first, and the others in your conversations get a small notice once the change is confirmed."}</p>
      {eMsg && !(!eMsg[0] && /forkert|wrong/i.test(eMsg[1])) && <p className={eMsg[0] ? "notice" : "err"} role={eMsg[0] ? "status" : "alert"}>{eMsg[1]}</p>}
      <div className="row end"><button type="submit" disabled={busy}>{da ? "Skift e-mail" : "Change email"}</button></div>
    </form>
    <SubscriptionManage lang={lang} openPlans={openPlans} />
    <DeleteAccountSection lang={lang} email={email} onForgot={onForgot} />
  </>);
}

// ---------- Plans (TEST FEATURE: no payment) ----------
// Display names are Standard (49) and Premium (79) in da and en. Internal ids stay text / text_attachments.
const PLAN_TOAST_MS = 3500;
export const PLANS = [
  { id: "text", price: 49, da: ["Standard", [
    "Beskeder på op til 160 tegn",
    "Tonetjek af dine beskeder",
    "Skriv med den anden forælder",
    "Se billeder og filer, du får",
    "Vær med, når andre tilføjer dig",
  ]], en: ["Standard", [
    "Messages of up to 160 characters",
    "Tone check of your messages",
    "Write with the other parent",
    "See pictures and files you receive",
    "Join when others add you",
  ]] },
  { id: "text_attachments", price: 79, da: ["Premium", [
    "Beskeder på op til 480 tegn",
    "Send billeder, screenshots og PDF'er (tjekkes før afsendelse)",
    "Tilføj flere personer til en samtale",
    "Brug Rolff på flere enheder (sky-synk)",
  ]], en: ["Premium", [
    "Messages of up to 480 characters",
    "Send pictures, screenshots and PDFs (checked before sending)",
    "Add more people to a conversation",
    "Use Rolff on several devices (cloud sync)",
  ]] },
] as const;
const PAID_PLANS = new Set(["text", "text_attachments"]);
export const planName = (id: string, da: boolean) => id === "free" ? (da ? "Ingen betalt plan" : "No paid plan") : ((PLANS.find((x) => x.id === id)?.[da ? "da" : "en"] ?? [id])[0]);
const planEndLabel = (iso: string, da: boolean) => new Date(iso).toLocaleDateString(da ? "da-DK" : "en-GB", { dateStyle: "long" });
type MyPlan = { plan: string; pending_plan: string | null; period_end: string | null; test_switch: boolean };

function SubscriptionManage({ lang, openPlans, plan, onChange, ready = true, hideTitle = false, quietCancel = false }: { lang: Lang; openPlans?: () => void; plan?: MyPlan | null; onChange?: () => void; ready?: boolean; hideTitle?: boolean; quietCancel?: boolean }) {
  const da = lang === "da";
  // Shows the last known plan at once (cardCache); cancelling/resuming waits for a fresh server read (fail-strict).
  const [own, setOwn] = useState<MyPlan | null>(() => peekCard<MyPlan | null>("plan") ?? null);
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false); const [ownFresh, setOwnFresh] = useState(false);
  const load = () => loadMyPlan().then((v) => { setOwn(v); setOwnFresh(true); onChange?.(); }, () => { setOwnFresh(false); setErr(da ? "Planen kunne ikke hentes. Prøv igen." : "Could not load the plan. Try again."); });
  useEffect(() => { if (!plan) load(); }, [plan]); // eslint-disable-line react-hooks/exhaustive-deps
  const p = plan ?? own;
  const canAct = plan ? ready : ownFresh;
  const cancelling = p?.pending_plan === "free";
  const paid = !!p && PAID_PLANS.has(p.plan);
  const cancel = async () => {
    if (!p || busy || !canAct) return;
    const when = p.period_end ? planEndLabel(p.period_end, da) : (da ? "periodens slut" : "the end of the period");
    const onPremium = p.plan === "text_attachments";
    const choice = await confirmDialog({
      title: da ? "Opsig abonnement?" : "Cancel subscription?",
      body: da
        ? `Konto og data bliver. ${planName(p.plan, true)} løber til ${when}. Opsiger du, har du derefter ingen betalt plan (samme muligheder som Standard). Du kan fortryde med “Genoptag abonnement” indtil den dato. Der er endnu ingen betaling via App Store eller Google Play. Når der er, opsiges et butiks-abonnement typisk i butikkens indstillinger.`
        : `The account and data are kept. ${planName(p.plan, false)} runs until ${when}. If you cancel, you then have no paid plan (the same capabilities as Standard). You can undo with “Resume subscription” until that date. There is not yet any App Store or Google Play billing. When there is, a store subscription is typically cancelled in the store’s settings.`,
      confirm: da ? "Opsig abonnement" : "Cancel subscription",
      secondary: onPremium ? (da ? "Skift til Standard i stedet" : "Switch to Standard instead") : undefined,
    });
    if (!choice) return;
    if (choice === "secondary") {
      const copy = downgradeConfirmCopy(lang, { periodEndLabel: p.period_end ? planEndLabel(p.period_end, da) : null });
      const ok = await confirmDialog({ title: copy.title, body: copy.body, points: copy.points, dismiss: copy.dismiss, confirm: copy.confirm, actionsEnd: true });
      if (ok !== true) return;
      setBusy(true); setErr("");
      const r = await supabase.rpc("set_my_plan_test", { p_plan: "text", p_now: false }); setBusy(false);
      if (r.error) { setErr(da ? "Planen kunne ikke skiftes. Prøv igen." : "Could not change plan. Try again."); return; }
      const d = r.data?.[0]; await load();
      showToast(d?.pending_plan ? (da ? `Skiftet er planlagt og gælder fra ${planEndLabel(d.period_end, da)}.` : `The change is scheduled from ${planEndLabel(d.period_end, da)}.`)
        : (da ? "Planen er skiftet." : "Plan changed."), { tone: "success", ms: PLAN_TOAST_MS });
      return;
    }
    setBusy(true); setErr("");
    const r = await supabase.rpc("cancel_my_subscription"); setBusy(false);
    if (r.error) { setErr(da ? "Abonnementet kunne ikke opsiges. Prøv igen." : "Could not cancel the subscription. Try again."); return; }
    const d = r.data?.[0]; await load();
    const end = d?.period_end ? planEndLabel(d.period_end, da) : when;
    showToast(da ? `Dit abonnement udløber ${end}.` : `Your subscription ends on ${end}.`, { tone: "success", ms: PLAN_TOAST_MS });
  };
  const resume = async () => {
    if (busy || !canAct) return;
    setBusy(true); setErr("");
    const r = await supabase.rpc("resume_my_subscription"); setBusy(false);
    if (r.error) { setErr(da ? "Abonnementet kunne ikke genoptages. Prøv igen." : "Could not resume the subscription. Try again."); return; }
    await load();
    showToast(da ? "Abonnementet er genoptaget." : "The subscription has been resumed.", { tone: "success", ms: PLAN_TOAST_MS });
  };
  if (!p) return null;
  if (!paid && !cancelling) {
    return openPlans ? <div className="sub-manage"><p className="meta">{da ? "Du har intet betalt abonnement." : "You have no paid subscription."} {openPlans && <button type="button" className="textbtn strong" onClick={openPlans}>{da ? "Vælg en plan" : "Choose a plan"}</button>}</p></div> : null;
  }
  return (
    <div className={quietCancel ? "sub-manage quiet" : "sub-manage"}>
      {!hideTitle && <h2>{da ? "Abonnement" : "Subscription"}</h2>}
      {cancelling && p.period_end && <p className="notice" role="status">{da ? `Dit abonnement udløber ${planEndLabel(p.period_end, da)}.` : `Your subscription ends on ${planEndLabel(p.period_end, da)}.`}</p>}
      {cancelling && <button type="button" className="ghost" disabled={busy || !canAct} onClick={resume}>{da ? "Genoptag abonnement" : "Resume subscription"}</button>}
      {paid && !cancelling && <button type="button" className={quietCancel ? "plan-cancel" : undefined} disabled={busy || !canAct} onClick={() => void cancel()}>{da ? "Opsig abonnement" : "Cancel subscription"}</button>}
      {err && <p className="err" role="alert">{err}</p>}
    </div>
  );
}
/** Fresh plan read; also refreshes the card cache (prefetched when the app opens, so Abonnement opens at once). */
const loadMyPlan = () => fetchCard<MyPlan | null>("plan", async () => { const { data, error } = await supabase.rpc("get_my_plan"); if (error) throw error; return (data?.[0] as MyPlan) ?? null; });
/** Participants of a conversation; cached per conversation so Beskedfrekvens opens at once. */
const fetchMembers = (conv: string) => fetchCard<Member[]>(`members:${conv}`, async () => { const { data, error } = await supabase.rpc("list_conversation_members", { conv }); if (error) throw error; return (data as Member[]) ?? []; });

function Plans({ lang }: { lang: Lang }) {
  const da = lang === "da";
  // Last known plan shows at once (cardCache); switching waits for the fresh read (fail-strict).
  const [p, setP] = useState<MyPlan | null>(() => peekCard<MyPlan | null>("plan") ?? null);
  const [err, setErr] = useState(""); const [busy, setBusy] = useState(false); const [fresh, setFresh] = useState(false);
  const load = () => loadMyPlan().then((v) => { setP(v); setFresh(true); }, () => { setFresh(false); setErr(da ? "Planen kunne ikke hentes. Prøv igen." : "Could not load the plan. Try again."); });
  useEffect(() => { load(); }, []);
  const change = async (plan: string, now = false) => {
    if (!fresh) return;
    if (p && p.plan === "text_attachments" && plan === "text") {
      const copy = downgradeConfirmCopy(lang, { immediate: now, periodEndLabel: !now && p.period_end ? planEndLabel(p.period_end, da) : null });
      const ok = await confirmDialog({ title: copy.title, body: copy.body, points: copy.points, dismiss: copy.dismiss, confirm: copy.confirm, actionsEnd: true });
      if (ok !== true) return;
    }
    setBusy(true); setErr("");
    const r = await supabase.rpc("set_my_plan_test", { p_plan: plan, p_now: now }); setBusy(false);
    if (r.error) { setErr(da ? "Planen kunne ikke skiftes. Prøv igen." : "Could not change plan. Try again."); return; }
    const d = r.data?.[0]; await load();
    // Confirmation is a short floating pill (same as "Kopieret"), not a warning box.
    showToast(d?.pending_plan ? (da ? `Skiftet er planlagt og gælder fra ${new Date(d.period_end).toLocaleDateString("da-DK", { dateStyle: "long" })}.` : `The change is scheduled from ${new Date(d.period_end).toLocaleDateString("en-GB", { dateStyle: "long" })}.`)
      : (da ? "Planen er skiftet." : "Plan changed."), { tone: "success", ms: PLAN_TOAST_MS });
  };
  if (!p) return err ? <p className="err" role="alert">{err}</p> : <CardSkeleton lang={lang} minHeight={560} rows={[95, 85, "gap", 40, 30, 90, 90, 80, "gap", "button", "gap", 90, 70]} />;
  const name = (id: string) => planName(id, da);
  return (<div>
    <div className="notice" role="note"><strong>{da ? "TESTFUNKTION – ingen betaling." : "TEST FEATURE – no payment."}</strong> {da ? "Du kan skifte frit for at prøve planerne. Der trækkes ingen penge, og der er ikke koblet betaling på endnu." : "Switch freely to try the plans. Nothing is charged; no payment is connected yet."}</div>
    <div className="plans" role="list">
      {PLANS.map((x) => { const cur = p.plan === x.id; const [title, points] = x[da ? "da" : "en"]; const action = x.id === "text_attachments" ? (da ? "Opgradér til Premium" : "Upgrade to Premium") : p.plan === "free" ? (da ? "Vælg Standard" : "Choose Standard") : (da ? "Nedgradér til Standard" : "Downgrade to Standard"); return (
        <section key={x.id} role="listitem" className={`card plan${cur ? " current" : ""}`} aria-current={cur ? "true" : undefined} aria-labelledby={`plan-${x.id}`}>
          {/* Quiet label, not a button. The other card gets an invisible spacer so the titles line up. */}
          {cur ? <span className="plan-badge">{da ? "Din plan" : "Your plan"}</span> : <span className="plan-badge plan-badge-spacer" aria-hidden="true">{da ? "Din plan" : "Your plan"}</span>}
          <h3 id={`plan-${x.id}`}>{title}</h3>
          <p className="price"><strong>{x.price} kr.</strong> / {da ? "md." : "month"}</p>
          <BulletList variant="check" className="plan-features" items={points} />
          <div className="plan-foot">
            {p.pending_plan === x.id && <p className="meta">{da ? "Skifter hertil ved næste periode." : "Switches here next period."}</p>}
            {!cur && <button disabled={!fresh || busy || !p.test_switch} onClick={() => change(x.id)}>{action}</button>}
          </div>
        </section>); })}
    </div>
    {p.pending_plan && p.pending_plan !== "free" && <div className="row end"><button className="ghost" disabled={!fresh || busy} onClick={() => change(p.plan)}>{da ? `Behold ${name(p.plan)}` : `Keep ${name(p.plan)}`}</button>
      <button className="ghost" disabled={!fresh || busy} onClick={() => change(p.pending_plan!, true)}>{da ? "Skift straks (kun test)" : "Switch now (test only)"}</button></div>}
    <p className="meta plan-rule">{da ? "Opgradering gælder med det samme. Nedgradering gælder fra næste periode." : "Upgrades apply right away. Downgrades apply from the next period."}</p>
    <p className="meta plan-rule">{da ? "Planen gælder kun dig – den anden forælder kan have en anden plan, og alle kan altid se vedhæftninger, de modtager." : "The plan only applies to you – the other parent may have a different plan, and everyone can always see attachments they receive."}</p>
    {p.pending_plan && p.pending_plan !== "free" && p.period_end && <p className="meta">{da ? "Periode slutter" : "Period ends"}: {planEndLabel(p.period_end, da)}</p>}
    {err && <p className="notice" role="alert">{err}</p>}
    <SubscriptionManage lang={lang} plan={p} onChange={load} ready={fresh} hideTitle quietCancel />
  </div>);
}

// ---------- Attachments ----------
function AttachBar({ lang, conv, plan, openPlans, caption, file, setFile, sendRef, cap, replyTo, onBusy, sent, limitMsg }: { lang: Lang; conv: string; plan: string | null; openPlans: () => void; caption: string; file: File | null; setFile: (file: File | null) => void; sendRef: React.MutableRefObject<(() => void) | null>; cap: number; replyTo: string | null; onBusy: (value: boolean) => void; sent: (messageId?: string) => void; limitMsg: (d: any) => string | null }) {
  const da = lang === "da";
  const [alt, setAlt] = useState(""); const [busy, setBusy] = useState(false);
  const [out, setOut] = useState<{ ok: boolean; text: string } | null>(null);
  useEffect(() => { setOut(null); setAlt(""); }, [file]);
  const errs: Record<string, string> = da ? { too_large: "Filen er for stor (højst 4 MB).", bad_type: "Kun PNG, JPG, WebP, GIF (ikke animeret) og PDF.", animated: "Animerede billeder kan ikke sendes.", too_many_pages: "PDF'en må højst have 5 sider.", encrypted_pdf: "Krypterede PDF'er kan ikke sendes.", empty: "Filen er tom.", read_only: "Du har rollen “Kun læse” og kan ikke sende.", rate_limited: "Du har sendt mange filer. Vent lidt og prøv igen.", daily_attachment_limit: "Du kan højst sende 5 vedhæftninger i døgnet. Prøv igen senere.", plan_required: "Vedhæftninger kræver Premium-planen (79 kr./md.).", length: "Teksten er for lang (højst 480 tegn med vedhæftning)." }
    : { too_large: "File too large (max 4 MB).", bad_type: "Only PNG, JPG, WebP, GIF (not animated) and PDF.", animated: "Animated images cannot be sent.", too_many_pages: "PDF max 5 pages.", encrypted_pdf: "Encrypted PDFs cannot be sent.", empty: "The file is empty.", read_only: "You are read-only.", rate_limited: "Too many files. Wait and try again.", daily_attachment_limit: "You can send at most 5 attachments per 24 hours. Try again later.", plan_required: "Attachments require the Premium plan (79 DKK/month).", length: "Text too long (max 480 characters with an attachment)." };
  const send = async () => {
    if (!file || busy || count(caption) > cap) return;
    if (plan !== "text_attachments") { openPlans(); return; }
    setBusy(true); onBusy(true); setOut(null);
    let buf: Uint8Array;
    try { buf = new Uint8Array(await file.arrayBuffer()); } catch { setBusy(false); onBusy(false); setOut({ ok: false, text: da ? "Filen kunne ikke læses. Vælg den igen." : "Could not read the file. Please select it again." }); return; }
    let bin = ""; for (let i = 0; i < buf.length; i += 0x8000) bin += String.fromCharCode(...buf.subarray(i, i + 0x8000));
    let r; try { r = await callFn("send-attachment", { conversation_id: conv, idempotency_key: crypto.randomUUID(), file_b64: btoa(bin), file_name: file.name, reply_to_id: replyTo, caption: caption.trim(), alt: alt.trim(), lang }); } catch { r = { status: 0, data: null as any }; }
    setBusy(false); onBusy(false); const d = r.data ?? {};
    if (r.status === 200 && d.status === "accepted") { setFile(null); setAlt(""); setOut({ ok: true, text: da ? "Vedhæftningen er sendt." : "Attachment sent." }); sent(typeof d.message_id === "string" ? d.message_id : undefined); }
    else if (limitMsg(d)) setOut({ ok: false, text: limitMsg(d)! });
    else if (d.status === "clarification_required") setOut({ ok: false, text: da ? "Filen er ikke sendt. Vi er usikre på, hvad du mener. Vil du gøre teksten i filen eller din billedtekst lidt tydeligere?" : "Your file was not sent. We’re not sure what you mean. Could you make the text in the file or your caption a little clearer?" });
    else if (d.status === "blocked") setOut({ ok: false, text: blockedNoticeText({ lang, media: attachmentMedia(file), house: cleanHouse(d.house), reason: d.reason_code, spans: d.spans, suggestion: typeof d.suggestion === "string" ? d.suggestion : "", explanation: cleanExplanation(d.explanation), includeTry: true }) });
    else if (d.status === "private_boundary") setOut({ ok: false, text: da ? "Filen blev ikke sendt, fordi modtageren har blokeret et emne, den handler om." : "The file was not sent because the recipient has blocked a topic it is about." });
    else if (d.status === "blocked_word") setOut({ ok: false, text: da ? `Filen blev ikke sendt, fordi den indeholder et blokeret ord: “${d.word}” (i ${d.where === "caption" ? "din tekst" : "filen"}).` : `The file was not sent because it contains a blocked word: “${d.word}” (in ${d.where === "caption" ? "your text" : "the file"}).` });
    else if (d.status === "blocked_photos") setOut({ ok: false, text: blockedAttachmentNotice(lang, "photos") });
    else if (d.status === "blocked_files") setOut({ ok: false, text: blockedAttachmentNotice(lang, "files") });
    else if (d.status === "rule" && smileyBlock(d)) { const sm = smileyBlock(d)!; setOut({ ok: false, text: blockedNoticeText({ lang, media: attachmentMedia(file), reason: sm.reason, spans: sm.spans }) }); }
    else if (d.status === "rule") setOut({ ok: false, text: da ? "Filen blev ikke sendt, fordi teksten bryder reglerne (store bogstaver eller gentagelse)." : "The file was not sent because the text breaks the rules (all caps or repetition)." });
    else if (d.status === "own_block") setOut({ ok: false, text: da ? "Du har blokeret samtalen. Afblokér for at skrive." : "You blocked this conversation. Unblock it to write." });
    else if (d.status === "cannot_deliver") setOut({ ok: false, text: da ? "Der kan ikke sendes i denne samtale." : "Cannot send in this conversation." });
    else if (d.error && errs[d.error]) { setOut({ ok: false, text: errs[d.error] }); if (d.error === "plan_required") openPlans(); }
    else setOut({ ok: false, text: da ? "Teknisk fejl: Filen blev ikke tjekket og derfor ikke sendt. Prøv igen senere." : "Technical error: the file was not checked and therefore not sent." });
  };
  useEffect(() => { sendRef.current = send; return () => { sendRef.current = null; }; });
  return (<div className="attach">
    {file && <div>
      <p className="meta" style={{ margin: "4px 0" }}>{file.name} · {Math.ceil(file.size / 1024)} kB</p>
      <label htmlFor={`alt-${conv}`}>{da ? "Kort beskrivelse (alt-tekst til skærmlæsere)" : "Short description (alt text for screen readers)"}</label>
      <input id={`alt-${conv}`} maxLength={300} value={alt} onChange={e => setAlt(e.target.value)} />
      <p className="meta">{da ? "Filen og teksten i den tjekkes af AI før afsendelse. I testen må du kun bruge opdigtet indhold. Beskedfeltet sendes med som billedtekst." : "The file and its text are checked by AI before sending. Use synthetic content only in the test. The message is sent as its caption."}</p>
      <button type="button" className="ghost" disabled={busy} onClick={() => { setFile(null); setAlt(""); setOut(null); }}>{da ? "Fjern fil" : "Remove file"}</button>
    </div>}
    {out && <div className="notice" role={out.ok ? "status" : "alert"}>{out.text}</div>}
  </div>);
}
function AttachmentView({ lang, m }: { lang: Lang; m: Msg }) {
  const da = lang === "da"; const [url, setUrl] = useState<string | null>(null); const [err, setErr] = useState(false);
  useEffect(() => () => { if (url) URL.revokeObjectURL(url); }, [url]);
  const isPdf = m.att_mime === "application/pdf"; const alt = m.att_alt || (da ? `Vedhæftet billede: ${m.att_name}` : `Attached image: ${m.att_name}`);
  const open = async () => {
    const { data, error } = await supabase.rpc("get_attachment", { p_message: m.id });
    if (error || !data?.[0]) { setErr(true); return; }
    const bin = atob(data[0].data_b64); const b = new Uint8Array(bin.length); for (let i = 0; i < bin.length; i++) b[i] = bin.charCodeAt(i);
    // No window.open: popups are blocked after an await and inside a wrapped app.
    // The PDF gets explicit "Open" / "Save" links that the user taps themselves.
    const u = URL.createObjectURL(new Blob([b], { type: data[0].mime })); setUrl(u);
  };
  return (<div className="att">
    {url && isPdf ? <p className="row att-pdf" style={{ margin: "4px 0" }}>
        <a className="button ghost" href={url} target="_blank" rel="noopener noreferrer">{da ? `Åbn PDF: ${m.att_name}` : `Open PDF: ${m.att_name}`}</a>
        <a className="button ghost" href={url} download={m.att_name || "rolff.pdf"}>{da ? "Gem PDF" : "Save PDF"}</a></p>
      : url ? <img src={url} alt={alt} style={{ maxWidth: "100%", borderRadius: 8 }} />
      : <button className="ghost" onClick={open}>{isPdf ? (da ? `Åbn PDF: ${m.att_name} (${m.att_pages} s.)` : `Open PDF: ${m.att_name} (${m.att_pages} p.)`) : (da ? `Vis billede: ${m.att_name}` : `Show image: ${m.att_name}`)}</button>}
    {err && <p className="meta" role="alert">{da ? "Vedhæftningen kunne ikke hentes." : "Could not load the attachment."}</p>}
  </div>);
}

type SendLimits = { max_chars: number | null; chars_by: string | null; next_at: string | null; next_by: string | null; multi: boolean };
function waitText(secs: number, da: boolean) {
  if (secs < 60) return da ? `om ${secs} sek.` : `in ${secs} s`;
  const m = Math.ceil(secs / 60); if (m < 120) return da ? `om ${m} min` : `in ${m} min`;
  const h = Math.floor(m / 60), r = m % 60; return da ? `om ${h} t${r ? ` ${r} min` : ""}` : `in ${h} h${r ? ` ${r} min` : ""}`;
}
export const FREQ_MAX = 1440;
export const FREQ_AUTOSAVE_MS = 700;
const FREQ_TOAST_MS = 2500;
let freqToastTimer = 0;
let freqToastKind: "saved" | "error" | null = null;
function announceFreqClose(kind: "saved" | "error", lang: Lang) {
  if (kind === "error") freqToastKind = "error";
  else if (freqToastKind !== "error") freqToastKind = "saved";
  window.clearTimeout(freqToastTimer);
  freqToastTimer = window.setTimeout(() => {
    const tClose = strings[lang];
    if (freqToastKind === "error") showToast(tClose.freqSaveFailed, { ms: FREQ_TOAST_MS });
    else if (freqToastKind === "saved") showToast(tClose.freqSaved, { tone: "success", ms: FREQ_TOAST_MS });
    freqToastKind = null;
  }, 20);
}

// The fixed choices are the only ones offered. A value stored earlier, when any
// number of minutes could be typed in ("custom"), is kept as-is and passed through
// via fr === "legacy" until the user actively picks one of the fixed choices.
function parseFreq(fr: string, legacyMin: number | null): number | null | "invalid" {
  if (fr === "none") return null;
  if (fr === "legacy") return legacyMin;
  const iv = Number(fr);
  if (!Number.isInteger(iv) || iv < 1 || iv > FREQ_MAX) return "invalid";
  return iv;
}

// Short answer-style label for a stored interval, used by the "Now:" line and by the
// extra choice shown while a preserved custom value is still in effect.
function freqAnswer(iv: number | null, da: boolean): string {
  if (iv == null) return da ? "Altid" : "Always";
  if (iv === 1) return da ? "Højest 1 hvert minut" : "At most 1 every minute";
  if (iv === 5) return da ? "Højest 1 hvert 5. minut" : "At most 1 every 5 minutes";
  if (iv === 60) return da ? "Højest 1 i timen" : "At most 1 an hour";
  if (iv === 1440) return da ? "Højest 1 i døgnet" : "At most 1 a day";
  return da ? `Højest 1 hvert ${iv}. minut` : `At most 1 every ${iv} minutes`;
}

function PersonSettings({ lang, sender, label }: { lang: Lang; sender: string; label: string }) {
  const da = lang === "da"; const id = sender.slice(0, 8); const titleId = `freq-title-${id}`;
  const [fr, setFr] = useState("none"); const [legacyMin, setLegacyMin] = useState<number | null>(null);
  const [cur, setCur] = useState<{ interval_min: number | null } | null>(null);
  const [invalid, setInvalid] = useState("");
  const dirty = useRef(false);
  const loaded = useRef(false);
  const saving = useRef(false);
  const savePromise = useRef<Promise<"saved" | "error" | "skipped"> | null>(null);
  const lastSave = useRef<"saved" | "error" | "skipped">("skipped");
  const latest = useRef({ fr, legacyMin, cur, sender, label });
  latest.current = { fr, legacyMin, cur, sender, label };
  const langRef = useRef(lang); langRef.current = lang;
  const timer = useRef(0);
  const mounted = useRef(true);
  const apply = (r: { interval_min: number | null }) => {
    setCur(r); const f = r.interval_min;
    // Fixed choices: none, 1, 5, 60, 1440 (a day). Any other stored value is an old
    // custom interval: keep it exactly (shown as its own choice) until the user
    // picks a fixed one — it is never silently rounded or lost.
    if (f == null) { setFr("none"); setLegacyMin(null); }
    else if ([1, 5, 60, 1440].includes(f)) { setFr(String(f)); setLegacyMin(null); }
    else { setFr("legacy"); setLegacyMin(f); }
  };
  const desc = (r: { interval_min: number | null }) => `${da ? "Frekvens" : "Frequency"}: ${freqAnswer(r.interval_min, da)}.`;
  const saveNow = async (): Promise<"saved" | "error" | "skipped"> => {
    if (saving.current && savePromise.current) return savePromise.current;
    const run = (async (): Promise<"saved" | "error" | "skipped"> => {
      const s = latest.current;
      if (!loaded.current || !dirty.current) return "skipped";
      const iv = parseFreq(s.fr, s.legacyMin);
      if (iv === "invalid") {
        if (mounted.current) setInvalid(da ? "Ugyldigt valg." : "Invalid choice.");
        return "skipped";
      }
      if ((s.cur?.interval_min ?? null) === iv) { dirty.current = false; return "skipped"; }
      saving.current = true;
      dirty.current = false;
      try {
        const { error } = await supabase.rpc("set_person_limit", { p_sender: s.sender, p_max_chars: null, p_interval_min: iv });
        if (error) throw error;
        lastSave.current = "saved";
        if (mounted.current) { if (!dirty.current) apply({ interval_min: iv }); else setCur({ interval_min: iv }); setInvalid(""); }
        return "saved";
      } catch {
        dirty.current = true;
        lastSave.current = "error";
        return "error";
      } finally {
        saving.current = false;
        if (dirty.current && mounted.current) {
          window.clearTimeout(timer.current);
          timer.current = window.setTimeout(() => { void saveNowRef.current(); }, FREQ_AUTOSAVE_MS);
        }
      }
    })();
    savePromise.current = run;
    try { return await run; }
    finally { if (savePromise.current === run) savePromise.current = null; }
  };
  const saveNowRef = useRef(saveNow); saveNowRef.current = saveNow;
  const schedule = () => { window.clearTimeout(timer.current); timer.current = window.setTimeout(() => { void saveNowRef.current(); }, FREQ_AUTOSAVE_MS); };
  const changeFr = (v: string) => { dirty.current = true; setInvalid(""); setFr(v); schedule(); };
  useEffect(() => {
    mounted.current = true; loaded.current = false; dirty.current = false;
    supabase.from("person_limits").select("interval_min").eq("sender_id", sender).maybeSingle().then(({ data }) => {
      if (!mounted.current) return;
      apply(data && !Array.isArray(data) ? data as { interval_min: number | null } : { interval_min: null });
      loaded.current = true;
    });
    return () => {
      window.clearTimeout(timer.current);
      const finish = async () => {
        let result: "saved" | "error" | "skipped" = "skipped";
        if (savePromise.current) result = await savePromise.current;
        if (dirty.current) result = await saveNowRef.current();
        const outcome = result === "skipped" ? lastSave.current : result;
        if (outcome === "error" || outcome === "saved") announceFreqClose(outcome, langRef.current);
      };
      mounted.current = false;
      void finish();
    };
  }, [sender]);
  return (
    <div className="person-settings" aria-label={(da ? "Beskedfrekvens for " : "Message frequency for ") + label}>
      <h3 className="freq-title" id={titleId}>{da ? `Hvor ofte må ${label} kunne sende beskeder til dig?` : `How often may ${label} send messages to you?`}</h3>
      <p className="meta" style={{ marginTop: 0 }}>{da ? `Når grænsen er nået, kan ${label} se, hvornår der kan sendes igen.` : `When the limit is reached, ${label} can see when sending is possible again.`}</p>
      {cur && <p className="freq-now" role="status"><strong>{da ? "Nu: " : "Now: "}</strong>{desc(cur)}</p>}
      <Choice name={`fr-${id}`} value={fr} set={changeFr} labelledBy={titleId} opts={[["none", da ? "Altid" : "Always"], ["1", da ? "Højest 1 hvert minut" : "At most 1 every minute"], ["5", da ? "Højest 1 hvert 5. minut" : "At most 1 every 5 minutes"], ["60", da ? "Højest 1 i timen" : "At most 1 an hour"], ["1440", da ? "Højest 1 i døgnet" : "At most 1 a day"], ...(legacyMin != null ? [["legacy", `${freqAnswer(legacyMin, da)} (${da ? "nuværende indstilling" : "current setting"})`] as [string, string]] : [])]} />
      {invalid && <p className="err" role="alert">{invalid}</p>}
    </div>
  );
}

// ---------- Add to home screen (PWA). No service worker → nothing cached. ----------
let deferredPrompt: any = null; const a2hsListeners = new Set<() => void>();
if (typeof window !== "undefined") {
  window.addEventListener("beforeinstallprompt", (e) => { e.preventDefault(); deferredPrompt = e; a2hsListeners.forEach((f) => f()); });
  window.addEventListener("appinstalled", () => { localStorage.setItem(A2HS_KEY, "installed"); deferredPrompt = null; a2hsListeners.forEach((f) => f()); });
}
/** Front-page "Download webapp" pill. Android/Chrome: the browser's own install prompt.
 *  iOS Safari and other browsers: a short in-app guide. In the installed webapp the pill
 *  stays visible and explains that Rolff is already on the home screen. Hidden in the native app. */
function DownloadWebApp({ lang }: { lang: Lang }) {
  const da = lang === "da"; const [, re] = useState(0); const [guide, setGuide] = useState<null | "ios" | "other" | "installed">(null);
  useEffect(() => { const f = () => re((x) => x + 1); a2hsListeners.add(f); const mq = window.matchMedia?.("(display-mode: standalone)"); mq?.addEventListener?.("change", f); return () => { a2hsListeners.delete(f); mq?.removeEventListener?.("change", f); }; }, []);
  const standalone = window.matchMedia?.("(display-mode: standalone)").matches || (navigator as any).standalone === true;
  if (isNative()) return null;
  const kind = a2hsPlatform(navigator.userAgent, false, !!deferredPrompt);
  const install = async () => {
    if (standalone) { setGuide("installed"); return; }
    const p = deferredPrompt;
    if (!p) { setGuide(kind === "ios" ? "ios" : "other"); return; }
    p.prompt(); const r = await p.userChoice.catch(() => null); deferredPrompt = null;
    if (r?.outcome === "accepted") localStorage.setItem(A2HS_KEY, "installed");
    re((x) => x + 1);
  };
  const title = da ? "Download webapp" : "Download web app";
  return <>
    <button type="button" className="invite-btn webapp-btn" aria-haspopup={(standalone || !deferredPrompt) ? "dialog" : undefined} aria-label={standalone ? (da ? "Download webapp – Rolff er allerede installeret på din hjemmeskærm" : "Download web app – Rolff is already installed on your home screen") : (da ? "Download webapp – installér Rolff på hjemmeskærmen" : "Download web app – install Rolff on your home screen")} onClick={() => void install()}>
      <svg width="18" height="18" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d="M12 4v11M7 10l5 5 5-5M5 20h14" /></svg>{da ? "Download webapp" : "Download web app"}</button>
    {guide === "installed" && <SheetView title={title} close={() => setGuide(null)} lang={lang}>
      <p className="push-lead">{da ? "Rolff er allerede installeret på din hjemmeskærm." : "Rolff is already installed on your home screen."}</p>
      <div className="sheet-actions"><button type="button" onClick={() => setGuide(null)}>OK</button></div>
    </SheetView>}
    {guide && guide !== "installed" && <SheetView title={title} close={() => setGuide(null)} lang={lang}>
      <p className="push-lead">{da ? "Læg Rolff på hjemmeskærmen, så den åbner som en app." : "Add Rolff to your home screen so it opens like an app."}</p>
      {guide === "ios"
        ? <ol className="install-steps"><li>{da ? "Tryk på Del-knappen (firkant med pil op) i Safari." : "Tap the Share button (square with an arrow) in Safari."}</li><li>{da ? "Vælg “Føj til hjemmeskærm”." : "Choose “Add to Home Screen”."}</li><li>{da ? "Tryk “Tilføj”." : "Tap “Add”."}</li></ol>
        : <ol className="install-steps"><li>{da ? "Åbn browserens menu (⋮ eller ⋯)." : "Open the browser menu (⋮ or ⋯)."}</li><li>{da ? "Vælg “Installér app” eller “Føj til startskærm”." : "Choose “Install app” or “Add to Home screen”."}</li><li>{da ? "Findes punktet ikke, så åbn Rolff i Chrome eller Safari." : "If it is missing, open Rolff in Chrome or Safari."}</li></ol>}
      <div className="sheet-actions"><button type="button" onClick={() => setGuide(null)}>OK</button></div>
    </SheetView>}
  </>;
}
