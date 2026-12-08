// Texts and state for pending invitations (resend, copy link, expired, mail failures). da + en.
export type InvLang = "da" | "en";
export type MissingApprover = { user_id: string; label: string };
export type PendingInv = { id: string; role: string; invitee_email: string | null; expires_at?: string; consents: number; required: number; i_consented: boolean; mine: boolean; expired?: boolean; mail_failed?: boolean; can_manage?: boolean; missing_approvers?: MissingApprover[] };

/** What a row can offer. Resend/copy need everyone's approval and a parent caller. */
export function invActions(iv: PendingInv) {
  const ready = iv.consents >= iv.required;
  const manage = !!iv.can_manage;
  return {
    resend: ready && manage,
    copyLink: ready && manage,
    remove: !!iv.expired && manage,
    approve: !iv.expired && !iv.i_consented,
    withdraw: !iv.expired && iv.i_consented && iv.mine,
  };
}

/** Collapsed bar title: the e-mail stays in the expanded rows, so it is not repeated here. */
export function invBarTitle(lang: InvLang, n: number): string {
  return lang === "en" ? `Pending approval (${n})` : `Afventer godkendelse (${n})`;
}

/** One-line status under the invitee e-mail. */
export function invProgress(lang: InvLang, role: string, consents: number, required: number): string {
  const da = lang !== "en";
  if (consents >= required) return da ? "Alle har godkendt – venter på, at personen tager imod." : "Everyone approved – awaiting acceptance.";
  const n = da ? `${consents} af ${required}` : `${consents} of ${required}`;
  if (role === "writer") return da ? `Kan læse og skrive, når alle har godkendt (${n})` : `Can read and write once everyone has approved (${n})`;
  return da ? `Kan læse med, når alle har godkendt (${n})` : `Can read along once everyone has approved (${n})`;
}

/** Comma-separated names, with "og"/"and" before the last. */
export function joinNames(lang: InvLang, names: string[]): string {
  const conj = lang === "en" ? "and" : "og";
  if (names.length <= 1) return names[0] ?? "";
  if (names.length === 2) return `${names[0]} ${conj} ${names[1]}`;
  return `${names.slice(0, -1).join(", ")} ${conj} ${names[names.length - 1]}`;
}

/** Who still needs to approve. Hidden when no one is left. The viewer is "dig"/"you". */
export function invMissing(lang: InvLang, missing: MissingApprover[] | null | undefined, me: string): string | null {
  if (!missing?.length) return null;
  const da = lang !== "en";
  const names = missing.map((p) => p.user_id === me ? (da ? "dig" : "you") : (p.label?.trim() || "?"));
  const list = joinNames(da ? "da" : "en", names);
  return da ? `Mangler at godkende: ${list}` : `Waiting for approval from: ${list}`;
}


const T = {
  da: {
    expired: "Udløbet",
    mailFailed: "Mailen kunne ikke sendes.",
    resend: "Send igen",
    copyLink: "Kopiér invitationslink",
    remove: "Fjern",
    resent: (who: string) => `Invitationen er sendt igen til ${who}.`,
    copied: "Linket er kopieret. Det gælder i 72 timer, og tidligere links virker ikke længere.",
    copyFallback: "Kopiér linket herunder og send det selv. Det gælder i 72 timer.",
    rateLimited: "Vent lidt, før du prøver igen.",
    sendFailed: "Mailen kunne ikke sendes. Prøv igen om lidt, eller kopiér invitationslinket og send det selv.",
    removed: "Invitationen er fjernet.",
    failed: "Det lykkedes ikke. Prøv igen.",
    approvedMailFailed: "Du har godkendt, men mailen til personen kunne ikke sendes. Brug Send igen eller Kopiér invitationslink.",
    createdMailFailed: "Samtalen er oprettet, men mailen kunne ikke sendes. Åbn samtalen og tryk Send igen, eller kopiér invitationslinket og send det selv.",
    expiredSummary: (who: string) => `Invitationen er udløbet: ${who}`,
    failedSummary: (who: string) => `Mailen kom ikke frem: ${who}`,
    removeConfirmTitle: "Fjern invitationen?",
    removeConfirmBody: (who: string) => `${who} bliver fjernet fra listen. Du kan invitere igen senere.`,
    cancel: "Annuller",
    linkLabel: "Invitationslink",
  },
  en: {
    expired: "Expired",
    mailFailed: "The email could not be sent.",
    resend: "Send again",
    copyLink: "Copy invitation link",
    remove: "Remove",
    resent: (who: string) => `The invitation was sent again to ${who}.`,
    copied: "Link copied. It is valid for 72 hours, and earlier links no longer work.",
    copyFallback: "Copy the link below and send it yourself. It is valid for 72 hours.",
    rateLimited: "Please wait a moment before trying again.",
    sendFailed: "The email could not be sent. Try again shortly, or copy the invitation link and send it yourself.",
    removed: "The invitation was removed.",
    failed: "That didn't work. Try again.",
    approvedMailFailed: "You approved, but the email to the person could not be sent. Use Send again or Copy invitation link.",
    createdMailFailed: "The conversation was created, but the email could not be sent. Open the conversation and tap Send again, or copy the invitation link and send it yourself.",
    expiredSummary: (who: string) => `The invitation has expired: ${who}`,
    failedSummary: (who: string) => `The email did not arrive: ${who}`,
    removeConfirmTitle: "Remove the invitation?",
    removeConfirmBody: (who: string) => `${who} will be removed from the list. You can invite again later.`,
    cancel: "Cancel",
    linkLabel: "Invitation link",
  },
} as const;
export const invText = (lang: InvLang) => T[lang === "en" ? "en" : "da"];

/** Facts that used to sit as bullets on the invite card. They now live in the FAQ (and still match the sign-up notes). Kept so tests can check the wording. */
export type InvitePoint = { lead?: string; text: string };
export function invitePoints(lang: InvLang): InvitePoint[] {
  return lang === "en"
    ? [
      { lead: "Important:", text: "Rolff can be used as a record. What you write and receive stays with the others in the conversation – even if you later delete your account." },
      { text: "You can delete your own copy, but you cannot require the others' copy to be deleted." },
      { text: "A new conversation is created for the two of you. The invitee only sees messages from after joining." },
      { text: "The others in the conversation see your email. You always log in with your email." },
    ]
    : [
      { lead: "Vigtigt:", text: "Rolff kan bruges som dokumentation. Det, du skriver og modtager, bliver hos de andre i samtalen – også hvis du senere sletter din konto." },
      { text: "Du kan slette din egen kopi, men ikke kræve de andres slettet." },
      { text: "Der oprettes en ny samtale mellem jer to. Den inviterede ser kun beskeder fra efter, vedkommende er kommet med." },
      { text: "De andre i samtalen ser din e-mail. Du logger altid ind med din e-mail." },
    ];
}
