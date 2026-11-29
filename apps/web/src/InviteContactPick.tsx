import { useEffect, useRef, useState, type ReactNode } from "react";
import type { Lang } from "./i18n";
import { beginContactPick, emailsFromVCard, getContactEmailPicker, getInviteEmailDraft, setInviteEmailDraft, subscribeInviteEmailDraft, type InviteDraftKey } from "./native/contactPicker";
import { formatContactPickReport, getContactPickReport, isImmediateEmptyPick, noteContactPickField, noteContactPickRaw, noteContactPickUnmount, recordPickEvent, seedContactPickCapabilities, showContactPickDebug, subscribeContactPickReport, type ContactPickReport } from "./contactPickDiag";

/** Button by the invite email field, plus a chooser if the contact has several emails. The .vcf fallback is always shown. */
export function useInviteContactPick(lang: Lang, onPick: (email: string) => void, draftKey: InviteDraftKey): { button: ReactNode; panel: ReactNode } {
  const da = lang === "da";
  const picker = getContactEmailPicker();
  const [choices, setChoices] = useState<string[]>([]);
  const [err, setErr] = useState("");
  const [hint, setHint] = useState("");
  const [diag, setDiag] = useState<ContactPickReport | null>(() => getContactPickReport());
  const alive = useRef(true);
  const fileRef = useRef<HTMLInputElement>(null);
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
  const emptyHint = da
    ? "Kontaktlisten lukkede, før der blev valgt nogen. Skriv e-mailen, eller vælg et visitkort (.vcf) fra Kontakter."
    : "The contact list closed before anyone was chosen. Type the email, or choose a contact card (.vcf).";
  const run = async () => {
    setErr("");
    setHint("");
    setChoices([]);
    const stop = beginContactPick(draftKey);
    try {
      const emails = await picker.pickEmails();
      const current = getContactPickReport();
      if (current && !current.raw) noteContactPickRaw(emails, emails);
      if (emails.length === 0) {
        noteContactPickField(getInviteEmailDraft(draftKey));
        if (alive.current && isImmediateEmptyPick()) setHint(emptyHint);
        return;
      }
      // Always fill the first valid address. A contact with two emails used to
      // leave the field empty until a second tap, and a leftover tap from the
      // system "Del en kontakt" sheet then submitted the empty form.
      apply(emails[0]);
      if (alive.current) setChoices(emails.length > 1 ? emails : []);
    } catch (e) {
      const noEmail = e instanceof Error && e.message === "no_email";
      if (alive.current) setErr(noEmail
        ? (da ? "Kontakten har ingen e-mail. Skriv den selv, eller vælg et visitkort (.vcf)." : "This contact has no email. Type it, or choose a contact card (.vcf).")
        : (da ? "Kontakten kunne ikke åbnes. Skriv e-mailen, eller vælg et visitkort (.vcf)." : "Could not open contacts. Type the email, or choose a contact card (.vcf)."));
      noteContactPickField(getInviteEmailDraft(draftKey));
    } finally {
      stop();
    }
  };
  const onVcf = async (file: File | undefined) => {
    if (!file) return;
    setErr("");
    setHint("");
    recordPickEvent("vcf-file", file.name.replace(/[^\w.\-]+/g, "_"));
    try {
      const text = typeof file.text === "function"
        ? await file.text()
        : await new Promise<string>((resolve, reject) => {
            const r = new FileReader();
            r.onload = () => resolve(String(r.result || ""));
            r.onerror = () => reject(r.error);
            r.readAsText(file);
          });
      const emails = emailsFromVCard(text);
      noteContactPickRaw({ vcf: true, name: file.name }, emails, emails.length === 0 ? "vcf_no_email" : "");
      if (emails.length === 0) {
        if (alive.current) setErr(da ? "Visitkortet har ingen e-mail. Skriv den selv." : "This contact card has no email. Type it instead.");
        return;
      }
      apply(emails[0]);
      if (alive.current) setChoices(emails.length > 1 ? emails : []);
    } catch {
      if (alive.current) setErr(da ? "Visitkortet kunne ikke læses. Skriv e-mailen selv." : "Could not read that contact card. Type the email instead.");
    } finally {
      if (fileRef.current) fileRef.current.value = "";
    }
  };
  const button = supported
    ? <button type="button" className="textbtn strong contact-pick" onClick={() => void run()}>{da ? "Vælg fra kontakter" : "Choose from contacts"}</button>
    : null;
  const showDiag = diag && (diag.startedAt || showContactPickDebug());
  const panel = (
    <>
      <div className="contact-vcf-row">
        <input ref={fileRef} className="sr-only" type="file" accept=".vcf,text/vcard,text/x-vcard,text/directory" aria-hidden="true" tabIndex={-1} onChange={(e) => void onVcf(e.target.files?.[0])} />
        <button type="button" className="textbtn contact-vcf" onClick={() => fileRef.current?.click()}>{da ? "Vælg visitkort (.vcf)" : "Choose contact card (.vcf)"}</button>
      </div>
      {choices.length > 1 && (
        <div className="contact-emails" role="group" aria-label={da ? "Vælg en e-mail" : "Choose an email"}>
          <p className="meta">{da ? "Kontakten har flere e-mails. Vælg en." : "This contact has several emails. Choose one."}</p>
          {choices.map((email) => (
            <button type="button" key={email} className="ghost contact-email-opt" onClick={() => { apply(email); setChoices([]); }}>{email}</button>
          ))}
        </div>
      )}
      {err && <p className="err" role="alert">{err}</p>}
      {hint && !err && <p className="meta contact-empty-hint" role="status">{hint}</p>}
      {showDiag && (
        <pre className="contact-diag" data-testid="contact-diag">{formatContactPickReport(diag, da ? "da" : "en")}</pre>
      )}
    </>
  );
  return { button, panel };
}
