import type { UIEvent } from "react";

/** Shared scroll container for rounded cards: the outer shell clips to the
 *  corner radius; this inner element is the scroller, so the bar stays inside
 *  the curve (including Android Chrome overlay scrollbars). */
export function markShellScrolled(scroller: HTMLElement, shell: HTMLElement | null) {
  if (!shell) return;
  if (scroller.scrollTop > 2) shell.dataset.scrolled = "";
  else delete shell.dataset.scrolled;
}

export function onCardScroll(e: UIEvent<HTMLElement>) {
  const el = e.currentTarget;
  markShellScrolled(el, el.closest(".sheet, .confirm-card, dialog, .message-panel") as HTMLElement | null);
}

export function cardScroller(from: HTMLElement | null): HTMLElement | null {
  if (!from) return null;
  if (from.classList.contains("card-scroll")) return from;
  return (from.querySelector(".card-scroll") as HTMLElement | null)
    ?? (from.closest(".card-scroll") as HTMLElement | null)
    ?? from;
}

export function resetCardScroll(from: HTMLElement | null) {
  const scroller = cardScroller(from?.closest(".sheet, .confirm-card, dialog") as HTMLElement | null ?? from);
  if (scroller) scroller.scrollTop = 0;
}
