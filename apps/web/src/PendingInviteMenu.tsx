import { useEffect, useRef } from "react";
import { useBackLayer } from "./backNavigation";
import { CardHeader } from "./CardHeader";
import { onCardScroll } from "./cardScroll";
import type { Lang } from "./i18n";
import { chatDialogStyle, useBackdropDismiss, useModalLayer, useUnderChatHeader } from "./modalLayer";

/** The only thing a pending invitation row offers (tap, long press or the keyboard menu key): two choices.
 * There is no chat to open until the invitee has accepted. All explanations live in the FAQ. */
export function PendingInviteMenu({ lang, title, rename, cancelInvite, close }: { lang: Lang; title: string; rename: () => void; cancelInvite: () => void; close: () => void }) {
  const da = lang === "da", ref = useRef<HTMLDialogElement>(null), first = useRef<HTMLButtonElement>(null);
  useBackLayer(true, close);
  useModalLayer(true, ref, { native: true });
  const backdrop = useBackdropDismiss(close, undefined, { outsideBox: true });
  const underHeader = useUnderChatHeader();
  useEffect(() => { const d = ref.current; if (d && !d.open) { try { d.showModal(); } catch { d.setAttribute("open", ""); } } first.current?.focus(); }, []);
  return (
    <dialog ref={ref} className="contact-alias-dialog pending-invite-menu" aria-label={title} style={chatDialogStyle(underHeader)} onCancel={(e) => { e.preventDefault(); close(); }} {...backdrop}>
      <CardHeader title={title} lang={lang} onClose={close} />
      <div className="card-scroll" onScroll={onCardScroll}>
      <div className="pending-invite-actions">
        <button type="button" ref={first} className="ghost" onClick={rename}>{da ? "Ændr kaldenavn" : "Change nickname"}</button>
        <button type="button" className="ghost pending-invite-cancel" onClick={cancelInvite}>{da ? "Annullér invitation" : "Cancel invitation"}</button>
      </div>
      </div>
    </dialog>
  );
}
