import { useEffect, useRef, useState } from "react";

// Android-SMS-style transient toast: one floating pill above the composer.
// It never takes part in layout, so it cannot shift or scroll the chat.
const EVENT = "rolff:toast";
export const TOAST_MS = 2000;

export type ToastTone = "neutral" | "success";
export type ToastPlace = "bottom" | "top";
type ToastDetail = { text: string; tone: ToastTone; ms: number; at: ToastPlace };
/** tone "success" adds a small green check; ms = how long the pill stays (default TOAST_MS);
 *  at "top" places it just below the header (visible even while a keyboard is closing). */
export function showToast(text: string, opts: { tone?: ToastTone; ms?: number; at?: ToastPlace } = {}): void {
  window.dispatchEvent(new CustomEvent<ToastDetail>(EVENT, { detail: { text, tone: opts.tone ?? "neutral", ms: opts.ms ?? TOAST_MS, at: opts.at ?? "bottom" } }));
}

/** Android 13 and later shows its own confirmation when something is copied (in Danish often "Kopieret." with a full stop). A web app cannot hide that system pill, so we skip ours in that case and keep it on other phones and computers. */
export function osShowsClipboardConfirm(ua = typeof navigator !== "undefined" ? navigator.userAgent : ""): boolean {
  const m = /Android\s+(\d+)/i.exec(ua);
  return !!m && Number(m[1]) >= 13;
}

type UserAgentDataLike = {
  /** Low-entropy platform name, e.g. "Android", "Windows", "macOS". */
  platform?: string;
  getHighEntropyValues?: (hints: string[]) => Promise<{ platformVersion?: string }>;
};
type NavigatorLike = { userAgent?: string; userAgentData?: UserAgentDataLike };

/** Real Android major version per browser, asked only once. Chrome has frozen the Android version in the user-agent string to "Android 10" since v110, so the UA alone can never say 13+ in Chrome. */
const platformVersionCache = new WeakMap<object, Promise<number | null>>();
function realAndroidVersion(nav: NavigatorLike | undefined): Promise<number | null> {
  if (!nav || typeof nav !== "object") return Promise.resolve(null);
  const cached = platformVersionCache.get(nav);
  if (cached) return cached;
  const asked: Promise<number | null> = (async () => {
    const get = nav.userAgentData?.getHighEntropyValues;
    if (typeof get !== "function") return null;
    try {
      const data = await get.call(nav.userAgentData, ["platformVersion"]);
      const major = parseInt(data?.platformVersion ?? "", 10);
      return Number.isFinite(major) ? major : null;
    } catch {
      return null;
    }
  })();
  platformVersionCache.set(nav, asked);
  return asked;
}

/** Same question as osShowsClipboardConfirm, but asks the browser for the real platform version first and falls back to the user-agent parse when userAgentData is missing or the call fails. The optional nav is for tests; callers use the real navigator. */
export async function osShowsClipboardConfirmAsync(nav: NavigatorLike | undefined = typeof navigator !== "undefined" ? (navigator as NavigatorLike) : undefined): Promise<boolean> {
  // platformVersion is the OS version on every platform, and on desktop Chrome it is often 13 or higher (Windows 11, macOS 13+) — but desktops show no system clipboard pill, so only Android may suppress ours. The frozen UA still contains the word "Android", and userAgentData.platform says "Android" on phones.
  const ua = nav?.userAgent ?? "";
  if (!/Android/i.test(ua) && nav?.userAgentData?.platform !== "Android") return false;
  const v = await realAndroidVersion(nav);
  if (v !== null) return v >= 13;
  return osShowsClipboardConfirm(ua);
}

/** Copy text and, when the OS will not already confirm, show the shared success pill. Returns false if the copy itself failed (caller shows the error pill, or a fallback field). */
export async function copyText(text: string, ok: string, opts: { tone?: ToastTone; ms?: number; at?: ToastPlace } = {}): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    if (!(await osShowsClipboardConfirmAsync())) showToast(ok, opts);
    return true;
  } catch {
    return false;
  }
}

/** Distance from the top of the visible viewport to just below the app header. */
function topOffset(): number {
  const v = window.visualViewport;
  const header = document.querySelector(".topbar");
  const b = header?.getBoundingClientRect().bottom;
  return Math.round((v?.offsetTop ?? 0) + (b && b > 0 ? b + 8 : 64));
}

/** Distance from the bottom of the visible viewport to just above the composer. */
function bottomOffset(): number {
  const v = window.visualViewport;
  const visibleBottom = v ? v.offsetTop + v.height : window.innerHeight;
  const composer = document.querySelector(".card.composer");
  const top = composer?.getBoundingClientRect().top;
  if (top === undefined || !(top > 0) || top > visibleBottom) return 96;
  return Math.max(16, visibleBottom - top + 12);
}

export function Toast() {
  const [text, setText] = useState("");
  const [tone, setTone] = useState<ToastTone>("neutral");
  const [shown, setShown] = useState(false);
  const [nonce, setNonce] = useState(0);
  const [pos, setPos] = useState<{ top?: number; bottom?: number }>({ bottom: 96 });
  const hide = useRef<number | undefined>(undefined), clear = useRef<number | undefined>(undefined);
  useEffect(() => {
    const on = (e: Event) => {
      const d = (e as CustomEvent<ToastDetail>).detail;
      const t = d?.text;
      if (!t) return;
      window.clearTimeout(hide.current); window.clearTimeout(clear.current);
      setPos(d.at === "top" ? { top: topOffset() } : { bottom: bottomOffset() }); setText(t); setTone(d.tone); setShown(true); setNonce(n => n + 1);
      hide.current = window.setTimeout(() => {
        setShown(false);
        clear.current = window.setTimeout(() => setText(""), 250);
      }, d.ms);
    };
    window.addEventListener(EVENT, on);
    return () => { window.removeEventListener(EVENT, on); window.clearTimeout(hide.current); window.clearTimeout(clear.current); };
  }, []);
  // The live region is always mounted so screen readers announce each new text.
  return <div className="toast-region" data-modal-exempt="" role="status" aria-live="polite" aria-atomic="true" style={pos}>
    {text && <div key={nonce} className={`toast-pill${tone === "success" ? " is-success" : ""}${shown ? " is-shown" : ""}`}>{text}</div>}
  </div>;
}
