import { useState } from "react";
import { supabase } from "./supabase";

export const MESSAGE_REPORT_COMMENT_MAX = 500;

export type MessageReportKind = "received" | "blocked";

export type MessageReportDraft = {
  kind: MessageReportKind;
  conversationId: string;
  messageId?: string;
  messageText: string;
  who: string;
  sentAt?: string;
};

const copy = {
  da: {
    title: "Rapportér til Rolff-teamet",
    send: "Rapportér",
    sending: "Sender…",
    thanks: "Tak. Rolff-teamet kigger på det.",
    ok: "OK",
    intro: "Det her sendes til Rolff-teamet:",
    received: "Modtaget besked",
    blocked: "Ikke sendt (blokeret)",
    comment: "Kommentar (valgfrit)",
    commentHintReceived: "Skriv gerne, hvorfor du mener, at denne besked burde være blevet blokeret af Rolff.",
    commentHintBlocked: "Skriv gerne, hvorfor du mener, at denne besked ikke burde være blevet blokeret af Rolff.",
    err: "Kunne ikke sende. Prøv igen senere.",
    limit: "Du kan højst sende 20 indberetninger pr. døgn.",
  },
  en: {
    title: "Report to the Rolff team",
    send: "Report",
    sending: "Sending…",
    thanks: "Thanks. The Rolff team will look at it.",
    ok: "OK",
    intro: "This is what is sent to the Rolff team:",
    received: "Received message",
    blocked: "Not sent (blocked)",
    comment: "Comment (optional)",
    commentHintReceived: "Feel free to explain why you think this message should have been blocked by Rolff.",
    commentHintBlocked: "Feel free to explain why you think this message should not have been blocked by Rolff.",
    err: "Could not send. Try again later.",
    limit: "You can send at most 20 reports per day.",
  },
};

function reportTime(iso: string | undefined, da: boolean) {
  if (!iso) return da ? "Nu" : "Now";
  return new Intl.DateTimeFormat(da ? "da-DK" : "en-GB", {
    day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", hourCycle: "h23",
  }).format(new Date(iso));
}

function isRateLimited(error: { code?: string; message?: string } | null) {
  const msg = (error?.message ?? "").toLowerCase();
  return error?.code === "P0001" || msg.includes("rate_limited");
}

/** Sheet for sending one message (received or a blocked attempt) to the Rolff team. */
export function MessageReportForm({
  lang, draft, done,
}: {
  lang: "da" | "en";
  draft: MessageReportDraft;
  done: () => void;
}) {
  const t = copy[lang];
  const da = lang === "da";
  const [comment, setComment] = useState("");
  const [busy, setBusy] = useState(false);
  const [ok, setOk] = useState(false);
  const [err, setErr] = useState<"" | "err" | "limit">("");

  const send = async (e: React.FormEvent) => {
    e.preventDefault();
    if (busy) return;
    setBusy(true); setErr("");
    const { error } = await supabase.rpc("submit_message_report", {
      conv: draft.conversationId,
      p_kind: draft.kind,
      p_reason: draft.kind === "received" ? "too_harsh" : "blocked_by_mistake",
      p_comment: comment.trim(),
      p_message_id: draft.messageId ?? null,
      p_message_text: draft.kind === "blocked" ? draft.messageText : null,
    });
    setBusy(false);
    if (!error) { setOk(true); return; }
    setErr(isRateLimited(error) ? "limit" : "err");
  };

  if (ok) {
    return (
      <div className="msg-report">
        <p className="notice" role="status">{t.thanks}</p>
        <div className="row end"><button type="button" onClick={done}>{t.ok}</button></div>
      </div>
    );
  }

  return (
    <form className="msg-report" onSubmit={send}>
      <p className="meta">{t.intro}</p>
      <div className="msg-report-quote">
        <p className="msg-report-meta">
          <span>{draft.who}</span>
          <span aria-hidden="true"> · </span>
          <time dateTime={draft.sentAt}>{reportTime(draft.sentAt, da)}</time>
          <span aria-hidden="true"> · </span>
          <span>{draft.kind === "received" ? t.received : t.blocked}</span>
        </p>
        <p className="msg-report-body">{draft.messageText || "–"}</p>
      </div>
      <label htmlFor="mrc">{t.comment}</label>
      <p className="meta" id="mrc-hint">{draft.kind === "received" ? t.commentHintReceived : t.commentHintBlocked}</p>
      <textarea
        id="mrc"
        name="message-report-comment"
        className="fixed-text"
        autoComplete="off"
        maxLength={MESSAGE_REPORT_COMMENT_MAX}
        rows={4}
        aria-describedby="mrc-hint mrc-count"
        value={comment}
        onChange={(e) => setComment(e.target.value.slice(0, MESSAGE_REPORT_COMMENT_MAX))}
      />
      <p id="mrc-count" className="meta char-count" aria-live="polite">{comment.length}/{MESSAGE_REPORT_COMMENT_MAX}</p>
      {err === "limit" && <p className="err" role="alert">{t.limit}</p>}
      {err === "err" && <p className="err" role="alert">{t.err}</p>}
      <div className="row end">
        <button type="submit" disabled={busy} aria-busy={busy || undefined}>
          {busy ? t.sending : t.send}
        </button>
      </div>
    </form>
  );
}

export const messageReportTitle = (lang: "da" | "en") => copy[lang].title;
