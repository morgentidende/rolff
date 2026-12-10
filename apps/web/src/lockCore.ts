// App lock ("Lås Rolff"): a screen lock on this device, opened with the phone's own fingerprint, face or code.
//
// What is stored, and where: only on this device, in localStorage, one small record: which account the lock belongs to,
// the id of the passkey the phone made for Rolff, and the chosen delay. No biometric data ever reaches Rolff (the phone
// does the check and only says yes or no), and nothing is sent to the server: no migration, no function.
//
// This is deliberately a LOCAL lock. It keeps people out who pick up an unlocked phone. It does not protect against
// someone who can run code inside the page (they could edit the record). The server never learns about the lock, so it
// cannot be bypassed from outside, and cannot be used to lock anyone out of their account either.

export const LOCK_KEY = "rolff.appLock";
export type LockDelay = 0 | 1 | 5;
export const LOCK_DELAYS: readonly LockDelay[] = [0, 1, 5];
export const DEFAULT_LOCK_DELAY: LockDelay = 5;
export type LockRecord = { v: 1; uid: string; cred: string; delay: LockDelay };
export type LockSupport = "yes" | "no-api" | "no-authenticator";
export type LockFailure = "cancelled" | "failed" | "unsupported";
export class LockError extends Error { constructor(readonly code: LockFailure) { super(code); this.name = "LockError"; } }

export function readLock(): LockRecord | null {
  try {
    const raw = localStorage.getItem(LOCK_KEY); if (!raw) return null;
    const r = JSON.parse(raw);
    if (r && r.v === 1 && typeof r.uid === "string" && r.uid && typeof r.cred === "string" && r.cred && LOCK_DELAYS.includes(r.delay)) return { v: 1, uid: r.uid, cred: r.cred, delay: r.delay };
  } catch { /* unreadable record counts as no lock */ }
  return null;
}
export function writeLock(r: LockRecord): void { try { localStorage.setItem(LOCK_KEY, JSON.stringify({ v: 1, uid: r.uid, cred: r.cred, delay: r.delay })); } catch { /* private mode */ } }
export function clearLock(): void { try { localStorage.removeItem(LOCK_KEY); } catch { /* private mode */ } }

/** True when the app has been in the background long enough. A clock that moved backwards counts as long enough. */
export function lockDue(hiddenAt: number | null, now: number, delay: LockDelay): boolean {
  if (hiddenAt === null) return false;
  const gone = now - hiddenAt;
  return gone < 0 || gone >= delay * 60_000;
}

/**
 * Class on <html> that hides the app (#root) while the lock is on. It is applied synchronously, with plain DOM, the
 * moment the app is hidden — not through React state. The phone may freeze the page before React has re-rendered and
 * the lock dialog has painted; the frame it keeps would otherwise show the chat list when the app is opened again,
 * for a fraction of a second before the lock screen appears. The lock dialog itself sets `visibility: visible`, so it
 * still shows while this class is on; with no dialog open the page is just the blank app background. See styles.css.
 */
export const LOCK_COVER_CLASS = "rolff-lock-cover";
export function applyLockCover(on: boolean): void {
  try {
    if (typeof document === "undefined") return;
    document.documentElement.classList.toggle(LOCK_COVER_CLASS, on);
  } catch { /* no DOM / private mode */ }
}

const b64u = (b: ArrayBuffer | Uint8Array) => { const a = b instanceof Uint8Array ? b : new Uint8Array(b); let s = ""; for (const x of a) s += String.fromCharCode(x); return btoa(s).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, ""); };
const unb64u = (s: string) => { const p = s.replace(/-/g, "+").replace(/_/g, "/"), bin = atob(p + "=".repeat((4 - p.length % 4) % 4)); return Uint8Array.from(bin, c => c.charCodeAt(0)); };
const challenge = () => crypto.getRandomValues(new Uint8Array(32));

// While the phone's own prompt is open the page may lose focus or look "hidden" for a moment on some phones.
// That must not count as "left the app".
let prompts = 0;
export const isPrompting = () => prompts > 0;
async function prompting<T>(fn: () => Promise<T>): Promise<T> { prompts++; try { return await fn(); } finally { setTimeout(() => { prompts--; }, 400); } }

export async function lockSupport(): Promise<LockSupport> {
  try {
    if (typeof window === "undefined" || !window.isSecureContext || !window.PublicKeyCredential || !navigator.credentials?.create || !navigator.credentials?.get) return "no-api";
    const fn = window.PublicKeyCredential.isUserVerifyingPlatformAuthenticatorAvailable;
    if (typeof fn !== "function") return "no-api";
    return (await fn.call(window.PublicKeyCredential)) ? "yes" : "no-authenticator";
  } catch { return "no-api"; }
}

const fail = (e: unknown): LockError => e instanceof LockError ? e : new LockError(e && typeof e === "object" && (e as { name?: string }).name === "NotAllowedError" ? "cancelled" : "failed");
// authenticatorData: 32 bytes rpIdHash, then one flags byte. Bit 0x04 = the phone checked who the user is (not just presence).
const userVerified = (authData: ArrayBuffer | undefined) => !authData || (authData.byteLength > 32 && (new Uint8Array(authData)[32] & 0x04) !== 0);

/** Registers a passkey held by this phone for Rolff. The phone asks for fingerprint, face or code once. Returns the credential id. */
export async function enrollLock(uid: string, email: string): Promise<string> {
  if ((await lockSupport()) !== "yes") throw new LockError("unsupported");
  return prompting(async () => {
    try {
      const made = await navigator.credentials.create({ publicKey: {
        rp: { name: "Rolff" },
        user: { id: new TextEncoder().encode(uid), name: email || "Rolff", displayName: email || "Rolff" },
        challenge: challenge(),
        pubKeyCredParams: [{ type: "public-key", alg: -7 }, { type: "public-key", alg: -257 }],
        authenticatorSelection: { authenticatorAttachment: "platform", userVerification: "required", residentKey: "preferred" },
        attestation: "none", timeout: 60_000,
      } }) as PublicKeyCredential | null;
      if (!made) throw new LockError("failed");
      const res = made.response as AuthenticatorAttestationResponse;
      if (!userVerified(res.getAuthenticatorData?.())) throw new LockError("failed");
      return b64u(made.rawId);
    } catch (e) { throw fail(e); }
  });
}

/** Asks the phone to check the user (fingerprint, face or code). Resolves only when the right passkey answered with a verified user. */
export async function verifyLock(cred: string): Promise<void> {
  if (!window.PublicKeyCredential || !navigator.credentials?.get) throw new LockError("unsupported");
  return prompting(async () => {
    try {
      const nonce = challenge();
      const got = await navigator.credentials.get({ publicKey: {
        challenge: nonce, allowCredentials: [{ type: "public-key", id: unb64u(cred), transports: ["internal"] }],
        userVerification: "required", timeout: 60_000,
      } }) as PublicKeyCredential | null;
      if (!got || b64u(got.rawId) !== cred) throw new LockError("failed");
      const res = got.response as AuthenticatorAssertionResponse;
      const data = JSON.parse(new TextDecoder().decode(res.clientDataJSON));
      if (data.type !== "webauthn.get" || data.challenge !== b64u(nonce) || data.origin !== location.origin) throw new LockError("failed");
      if (!res.authenticatorData || !(res.authenticatorData.byteLength > 32 && (new Uint8Array(res.authenticatorData)[32] & 0x04) !== 0)) throw new LockError("failed");
    } catch (e) { throw fail(e); }
  });
}
