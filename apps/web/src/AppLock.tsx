import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react";
import { applyLockCover, clearLock, enrollLock, isPrompting, LOCK_DELAYS, LOCK_KEY, lockDue, lockSupport, LockError, readLock, verifyLock, writeLock, DEFAULT_LOCK_DELAY, type LockDelay, type LockRecord, type LockSupport } from "./lockCore";
import type { Lang } from "./i18n";

/**
 * Lock state for the whole app. `uid` is the signed-in user (null when signed out); `authReady` is true once the first
 * session read has finished (before that we cannot tell whose lock it is, so the lock simply stays closed over everything).
 * The lock is read from the device synchronously in the first render: on a cold start the lock screen is part of the very
 * first paint, so no chat content can flash before it. The same idea applies when the app is left: the chat list is hidden
 * synchronously (a plain class on <html>, see lockCore.applyLockCover) the moment the app is hidden, because the phone
 * may freeze the page before React has re-rendered and the lock dialog has painted — the frame it keeps would otherwise
 * show the chat list for a fraction of a second when the app is opened again, before the lock screen appears.
 */
export function useAppLock(uid: string | null, authReady: boolean) {
  const [rec, setRec] = useState<LockRecord | null>(() => readLock());
  const [locked, setLocked] = useState(() => !!readLock());
  const [covered, setCovered] = useState(false);
  const recRef = useRef(rec); recRef.current = rec;
  const lockedRef = useRef(locked); lockedRef.current = locked;
  const hiddenAt = useRef<number | null>(null);
  // Signed out (session expired, logged out) or a different account than the one the lock was made for: the lock has
  // nothing left to protect on this device, so it is removed. Turning it on again is a normal setting.
  useEffect(() => {
    if (!authReady || !rec || uid === rec.uid) return;
    clearLock(); setRec(null); setLocked(false); setCovered(false);
  }, [authReady, uid, rec]);
  // Lock when the app has been in the background long enough. While hidden, the screen is covered (best effort for the
  // phone's app switcher); with "straight away" the lock itself is raised at that moment. The chats are hidden
  // synchronously first (applyLockCover), before any React state: that is what keeps the frozen frame blank.
  useEffect(() => {
    const onVis = () => {
      const r = recRef.current;
      if (document.visibilityState === "hidden") {
        hiddenAt.current = Date.now();
        if (r) applyLockCover(true);
        if (!r || isPrompting()) return;
        setCovered(true); if (r.delay === 0) setLocked(true);
      } else {
        const willLock = !!r && !isPrompting() && lockDue(hiddenAt.current, Date.now(), r.delay);
        hiddenAt.current = null;
        setCovered(false);
        if (willLock) setLocked(true);
        else if (!lockedRef.current) applyLockCover(false);
      }
    };
    document.addEventListener("visibilitychange", onVis); return () => document.removeEventListener("visibilitychange", onVis);
  }, []);
  // Keep the synchronous cover in step with the lock state, whatever path set it (cold start, unlock, turning the lock
  // off, another account). The visibility handler sets it first; this is the backstop that also removes it again.
  useEffect(() => { applyLockCover(locked || covered); }, [locked, covered]);
  // Another tab turned the lock on or off.
  useEffect(() => {
    const onStorage = (e: StorageEvent) => { if (e.key === LOCK_KEY || e.key === null) setRec(readLock()); };
    window.addEventListener("storage", onStorage); return () => window.removeEventListener("storage", onStorage);
  }, []);
  const unlock = useCallback(async () => { const r = recRef.current; if (!r) { setLocked(false); return; } await verifyLock(r.cred); setLocked(false); setCovered(false); }, []);
  const turnOn = useCallback(async (email: string) => {
    if (!uid) throw new LockError("failed");
    const cred = await enrollLock(uid, email);
    const next: LockRecord = { v: 1, uid, cred, delay: DEFAULT_LOCK_DELAY };
    writeLock(next); setRec(next); setLocked(false);
  }, [uid]);
  const turnOff = useCallback(async () => { const r = recRef.current; if (r) await verifyLock(r.cred); clearLock(); setRec(null); setLocked(false); setCovered(false); }, []);
  const setDelay = useCallback((delay: LockDelay) => { const r = recRef.current; if (!r) return; const next = { ...r, delay }; writeLock(next); setRec(next); }, []);
  const forget = useCallback(() => { clearLock(); setRec(null); setLocked(false); setCovered(false); }, []);
  return { enabled: !!rec, delay: rec?.delay ?? DEFAULT_LOCK_DELAY, locked: !!rec && locked, covered: !!rec && covered, unlock, turnOn, turnOff, setDelay, forget };
}
export type AppLockApi = ReturnType<typeof useAppLock>;

const failText = (code: string, da: boolean, off: boolean) =>
  code === "cancelled" ? (off ? (da ? "Låsen er stadig slået til. Du skal låse op for at slå den fra." : "The lock is still on. You need to unlock to turn it off.") : (da ? "Det blev afbrudt. Låsen er ikke slået til." : "That was cancelled. The lock is not on."))
  : code === "unsupported" ? (da ? "Låsen kan ikke bruges her." : "The lock cannot be used here.")
  : (off ? (da ? "Det lykkedes ikke at låse op. Prøv igen." : "Unlocking did not work. Try again.") : (da ? "Det lykkedes ikke at slå låsen til. Prøv igen." : "Turning the lock on did not work. Try again."));
const unlockFailText = (code: string, da: boolean) =>
  code === "cancelled" ? (da ? "Det blev afbrudt. Tryk på Lås op for at prøve igen." : "That was cancelled. Press Unlock to try again.")
  : (da ? "Det lykkedes ikke at låse op. Prøv igen, eller log ud og ind igen nedenfor." : "Unlocking did not work. Try again, or log out and in again below.");

export function unsupportedText(s: Exclude<LockSupport, "yes">, da: boolean) {
  return s === "no-authenticator"
    ? (da ? "Telefonen har ingen skærmlås (fingeraftryk, ansigt eller kode), som Rolff kan bruge. Slå en skærmlås til i telefonens indstillinger, og kom så tilbage hertil." : "This phone has no screen lock (fingerprint, face or code) that Rolff can use. Turn on a screen lock in the phone's settings, then come back here.")
    : (da ? "Her kan Rolff ikke bruge fingeraftryk, ansigt eller telefonens kode. Prøv at åbne Rolff i den almindelige browser eller fra hjemmeskærmen." : "Rolff cannot use fingerprint, face or the phone's code here. Try opening Rolff in your regular browser or from the Home Screen.");
}

/** The "Lås Rolff" card content: the switch, the delay, and plain-word explanations. */
export function AppLockSettings({ lang, lock, email }: { lang: Lang; lock: AppLockApi; email: string }) {
  const da = lang === "da";
  const [support, setSupport] = useState<LockSupport | null>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState("");
  useEffect(() => { let live = true; void lockSupport().then(s => { if (live) setSupport(s); }); return () => { live = false; }; }, []);
  const on = lock.enabled;
  const toggle = async () => {
    if (busy) return; setBusy(true); setError("");
    try { if (on) await lock.turnOff(); else await lock.turnOn(email); }
    catch (e) { setError(failText(e instanceof LockError ? e.code : "failed", da, on)); }
    finally { setBusy(false); }
  };
  const canToggle = on || support === "yes";
  const delayLabel = (d: LockDelay) => d === 0 ? (da ? "Med det samme" : "Straight away") : d === 1 ? (da ? "Efter 1 minut" : "After 1 minute") : (da ? "Efter 5 minutter" : "After 5 minutes");
  return <section className="push-settings app-lock-settings" aria-label={da ? "Lås Rolff" : "Lock Rolff"}>
    <div className="setting-row">
      <div className="setting-text"><span className="setting-title" id="app-lock-label">{da ? "Lås Rolff" : "Lock Rolff"}</span></div>
      <button type="button" role="switch" className="toggle-switch" aria-checked={on} aria-labelledby="app-lock-label" disabled={!canToggle} aria-busy={busy || undefined} onClick={() => void toggle()}><span className="switch-knob" aria-hidden="true" /></button>
    </div>
    <p className="push-lead" role="status">{support && support !== "yes" && !on ? unsupportedText(support, da)
      : da ? "Du låser Rolff op med fingeraftryk, ansigt eller telefonens kode, når du åbner appen, og når den har været i baggrunden et stykke tid." : "You unlock Rolff with your fingerprint, face or the phone's code when you open the app, and after it has been in the background for a while."}</p>
    {on && <div className="app-lock-delay">
      <label htmlFor="app-lock-delay">{da ? "Lås igen" : "Lock again"}</label>
      <select id="app-lock-delay" value={lock.delay} onChange={e => lock.setDelay(Number(e.target.value) as LockDelay)}>{LOCK_DELAYS.map(d => <option key={d} value={d}>{delayLabel(d)}</option>)}</select>
    </div>}
    {error && <p className="err" role="alert">{error}</p>}
    <p className="meta app-lock-note">{da ? "Låsen gælder kun på denne enhed. Rolff gemmer hverken dit fingeraftryk eller dit ansigt – det er telefonen, der tjekker. Kan du ikke låse op, kan du logge ud og ind igen med e-mail og adgangskode." : "The lock only applies on this device. Rolff does not store your fingerprint or your face – the phone does the check. If you cannot unlock, you can log out and in again with your email and password."}</p>
  </section>;
}

/**
 * Full-screen lock. A native modal <dialog>: it sits above every other card and dialog, makes everything behind it inert,
 * and CSS hides the app itself while it is open (styles.css, ".app-lock"), so no conversation shows through.
 * `covered` (app hidden but not yet locked) shows the same screen without buttons, as a cover for the app switcher.
 */
export function AppLockScreen({ lang, locked, unlock, signOut }: { lang: Lang; locked: boolean; unlock: () => Promise<void>; signOut: () => Promise<void> }) {
  const da = lang === "da";
  const ref = useRef<HTMLDialogElement>(null), unlockBtn = useRef<HTMLButtonElement>(null);
  const [busy, setBusy] = useState(false), [error, setError] = useState(""), [asking, setAsking] = useState(false), [leaving, setLeaving] = useState(false);
  useLayoutEffect(() => {
    const d = ref.current; if (!d) return;
    if (!d.open) { try { d.showModal(); } catch { d.setAttribute("open", ""); } }
    return () => { if (d.open) d.close(); };
  }, []);
  useEffect(() => { if (locked) unlockBtn.current?.focus({ preventScroll: true }); }, [locked]);
  const doUnlock = async () => {
    if (busy) return; setBusy(true); setError("");
    try { await unlock(); } catch (e) { setError(unlockFailText(e instanceof LockError ? e.code : "failed", da)); }
    finally { setBusy(false); }
  };
  const leave = async () => { setLeaving(true); try { await signOut(); } finally { setLeaving(false); setAsking(false); } };
  return <dialog ref={ref} className="app-lock" aria-labelledby="app-lock-title" onCancel={e => e.preventDefault()}>
    <div className="app-lock-body">
      <img src="./favicon.svg" alt="" width={64} height={64} className="app-lock-logo" />
      <h1 id="app-lock-title" className="app-lock-title">{locked ? (da ? "Rolff er låst" : "Rolff is locked") : "Rolff"}</h1>
      {locked && !asking && <>
        <p className="app-lock-text">{da ? "Lås op med fingeraftryk, ansigt eller telefonens kode." : "Unlock with your fingerprint, face or the phone's code."}</p>
        {error && <p className="err app-lock-err" role="alert">{error}</p>}
        <button type="button" ref={unlockBtn} className="app-lock-unlock" disabled={busy} onClick={() => void doUnlock()}>{da ? "Lås op" : "Unlock"}</button>
        <button type="button" className="ghost app-lock-leave" onClick={() => { setError(""); setAsking(true); }}>{da ? "Log ud og log ind igen" : "Log out and log in again"}</button>
      </>}
      {locked && asking && <>
        <p className="app-lock-text">{da ? "Du bliver logget ud af Rolff på denne enhed. For at komme ind igen skal du bruge din e-mail og adgangskode." : "You will be logged out of Rolff on this device. To get back in, you need your email and password."}</p>
        <div className="row end app-lock-actions">
          <button type="button" className="ghost" disabled={leaving} onClick={() => setAsking(false)}>{da ? "Annullér" : "Cancel"}</button>
          <button type="button" className="danger" disabled={leaving} onClick={() => void leave()}>{da ? "Log ud" : "Log out"}</button>
        </div>
      </>}
    </div>
  </dialog>;
}
