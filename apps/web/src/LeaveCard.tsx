import type React from "react";
import { useEffect, useRef, useState } from "react";
import { useBackLayer } from "./backNavigation";
import { CardHeader, closeLabel } from "./CardHeader";
import { useBackdropDismiss, useModalLayer, useUnderChatHeader } from "./modalLayer";
import { onCardScroll } from "./cardScroll";

/** Leave-conversation card: transcript shortcut, required understanding, optional hide-from-my-Rolff. */
export function LeaveCard({ lang, group, hidden, busy, onClose, onExport, onConfirm }: {
  lang: "da" | "en";
  group: boolean;
  /** Stay mounted under the export sheet so checkboxes are kept. */
  hidden?: boolean;
  busy?: boolean;
  onClose: () => void;
  onExport: () => void;
  onConfirm: (hide: boolean) => void;
}) {
  const da = lang === "da";
  const [understood, setUnderstood] = useState(false);
  const [hide, setHide] = useState(false);
  const [hint, setHint] = useState(false);
  const box = useRef<HTMLDivElement>(null);
  const layer = useRef<HTMLDivElement>(null);
  const prev = useRef<Element | null>(typeof document !== "undefined" ? document.activeElement : null);
  const active = !hidden;
  useBackLayer(active, onClose);
  useModalLayer(active, layer);
  const backdrop = useBackdropDismiss(onClose);
  const underHeader = useUnderChatHeader();
  useEffect(() => {
    if (!active) return;
    const x = box.current?.querySelector<HTMLButtonElement>(`button[aria-label="${closeLabel(lang)}"]`);
    x?.focus({ preventScroll: true });
    const back = prev.current;
    return () => { if (back instanceof HTMLElement && back.isConnected) back.focus({ preventScroll: true }); };
  }, [active, lang]);
  const trap = (e: React.KeyboardEvent) => {
    if (e.key !== "Tab") return;
    const f = Array.from(box.current?.querySelectorAll<HTMLElement>("button:not([disabled]), input:not([disabled])") ?? []);
    if (!f.length) return;
    const i = f.indexOf(document.activeElement as HTMLElement);
    const next = e.shiftKey ? (i <= 0 ? f.length - 1 : i - 1) : (i === f.length - 1 ? 0 : i + 1);
    e.preventDefault(); f[next].focus();
  };
  const understand = da
    ? (group
      ? "Jeg forstår, at jeg skal starte en ny samtale, hvis jeg vil skrive med personerne igen."
      : "Jeg forstår, at jeg skal starte en ny samtale, hvis jeg vil skrive med personen igen.")
    : (group
      ? "I understand that I will need to start a new conversation if I want to write to these people again."
      : "I understand that I will need to start a new conversation if I want to write to this person again.");
  const hideLabel = da ? "Fjern samtalen helt fra min Rolff" : "Remove the conversation completely from my Rolff";
  const hideNote = da
    ? (group
      ? "Modparterne har stadig adgang til samtalen og kan skrive til hinanden, også efter du har forladt den."
      : "Modparten har stadig adgang til samtalen og kan blive ved med at skrive, også efter du har forladt den.")
    : (group
      ? "The other parties still have access to the conversation and can keep writing to each other, even though you have left."
      : "The other party still has access to the conversation and can keep writing, even though you have left.");
  const leave = da ? "Forlad samtalen" : "Leave conversation";
  const ask = () => {
    if (!understood) { setHint(true); box.current?.querySelector<HTMLInputElement>("#leave-understand")?.focus(); return; }
    if (busy) return;
    onConfirm(hide);
  };
  return (
    <div
      className={underHeader !== null ? "overlay confirm-overlay top-overlay" : "overlay confirm-overlay"}
      ref={layer}
      style={{ ...(underHeader !== null ? { paddingTop: underHeader } : {}), ...(hidden ? { visibility: "hidden", pointerEvents: "none" } as React.CSSProperties : {}) }}
      hidden={hidden}
      {...(active ? backdrop : {})}
    >
      <div className="confirm-card leave-card" role="alertdialog" aria-modal="true" aria-labelledby="leave-title" aria-describedby="leave-body" ref={box} onKeyDown={trap}>
        <CardHeader title={da ? "Forlad samtalen?" : "Leave the conversation?"} titleId="leave-title" lang={lang} onClose={onClose} />
        <div className="card-scroll" onScroll={onCardScroll}>
        <p id="leave-body">{da ? "Du kan kun komme ind igen via en ny invitation. Det, du har skrevet, bliver hos de andre." : "You can only return with a new invitation. What you wrote stays with the others."}</p>
        <button type="button" className="ghost leave-export" onClick={onExport}>{da ? "Udskriv samtalen" : "Export the conversation"}</button>
        <label className={"check-row" + (hint && !understood ? " needs-attention" : "")}>
          <input id="leave-understand" className="check" type="checkbox" checked={understood} onChange={(e) => { setUnderstood(e.target.checked); if (e.target.checked) setHint(false); }} />
          <span>{understand}</span>
        </label>
        {hint && !understood && <p id="leave-understand-hint" className="field-hint" role="alert">{da ? "Sæt flueben i ”Jeg forstår …” for at forlade." : "Tick “I understand …” to leave."}</p>}
        <label className="check-row">
          <input id="leave-hide" className="check" type="checkbox" checked={hide} onChange={(e) => setHide(e.target.checked)} />
          <span>{hideLabel}</span>
        </label>
        <p className="meta leave-hide-note" id="leave-hide-note">{hideNote}</p>
        <div className="confirm-actions end">
          <button type="button" className="danger" aria-disabled={!understood || busy ? "true" : undefined} onClick={ask}>{leave}</button>
        </div>
        </div>
      </div>
    </div>
  );
}
