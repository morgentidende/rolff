import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Lang } from "./i18n";
import { beginContactPick, getContactEmailPicker, getInviteEmailDraft, setInviteEmailDraft, subscribeInviteEmailDraft, type InviteDraftKey } from "./native/contactPicker";
import { formatContactPickReport, getContactPickReport, noteContactPickField, noteContactPickRaw, noteContactPickUnmount, seedContactPickCapabilities, showContactPickDebug, subscribeContactPickReport, type ContactPickReport } from "./contactPickDiag";

/** Button by the invite email field, plus a chooser if the contact has several emails. Hidden when no picker is available. */
export function useInviteContactPick(lang: Lang, onPick: (email: string) => void, draftKey: InviteDraftKey): { button: ReactNode; panel: ReactNode } {
  const da = lang === "da";
  const picker = getContactEmailPicker();
  const [choices, setChoices] = useState<string[]>([]);
  const [err, setErr] = useState("");
  const [diag, setDiag] = useState<ContactPickReport | null>(() => getContactPickReport());
  const alive = useRef(true);
  const supported = picker.supported();
  useEffect(() => {
    alive.current = true;
    const already = getInviteEmailDraft(draftKey);
    if (already) onPick(already);
    return subscribeInviteEmailDraft((key, email) => { if (key === draftKey && email) onPick(email); });
    // onPick is recreated each render; subscribe once per card.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftKey]);
  useEffect(() => {
    if (showContactPickDebug() && !getContactPickReport()) seedContactPickCapabilities();
    const off = subscribeContactPickReport(() => { if (alive.current) setDiag(getContactPickReport()); });
    setDiag(getContactPickReport());
    return () => { alive.current = false; off(); noteContactPickUnmount(); };
  }, []);
  const apply = (email: string) => { setInviteEmailDraft(draftKey, email); noteContactPickField(email); if (alive.current) onPick(email); };
  const run = async () => {
    setErr("");
    setChoices([]);
    const stop = beginContactPick(draftKey);
    try {
      const emails = await picker.pickEmails();
      const current = getContactPickReport();
      if (current && !current.raw) noteContactPickRaw(emails, emails);
      if (emails.length === 0) { noteContactPickField(getInviteEmailDraft(draftKey)); return; }
      // Always fill the first valid address. A contact with two emails used to
      // leave the field empty until a second tap, and a leftover tap from the
      // system "Del en kontakt" sheet then submitted the empty form.
      apply(emails[0]);
      if (alive.current) setChoices(emails.length > 1 ? emails : []);
    } catch (e) {
      const noEmail = e instanceof Error && e.message === "no_email";
      if (alive.current) setErr(noEmail
        ? (da ? "Kontakten har ingen e-mail. Skriv den selv." : "This contact has no email. Type it instead.")
        : (da ? "Kontakten kunne ikke åbnes. Skriv e-mailen selv." : "Could not open contacts. Type the email instead."));
      noteContactPickField(getInviteEmailDraft(draftKey));
    } finally {
      stop();
    }
  };
  const button = supported
    ? <button type="button" className="textbtn strong contact-pick" onClick={() => void run()}>{da ? "Vælg fra kontakter" : "Choose from contacts"}</button>
    : null;
  const showDiag = diag && (diag.startedAt || showContactPickDebug());
  const panel = (
    <>
      {choices.length > 1 && (
        <div className="contact-emails" role="group" aria-label={da ? "Vælg en e-mail" : "Choose an email"}>
          <p className="meta">{da ? "Kontakten har flere e-mails. Vælg en." : "This contact has several emails. Choose one."}</p>
          {choices.map((email) => (
            <button type="button" key={email} className="ghost contact-email-opt" onClick={() => { apply(email); setChoices([]); }}>{email}</button>
          ))}
        </div>
      )}
      {err && <p className="err" role="alert">{err}</p>}
      {showDiag && (
        <pre className="contact-diag" data-testid="contact-diag">{formatContactPickReport(diag, da ? "da" : "en")}</pre>
      )}
    </>
  );
  return { button, panel };
}
