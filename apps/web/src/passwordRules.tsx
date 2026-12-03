import { BulletList } from "./bulletList";
import { evaluatePasswordRules, passwordRuleText, type PwLang } from "./pw";

/** Live checklist under a new-password field. Not used on login or current-password fields. */
export function PasswordRulesList({
  lang,
  password,
  email = "",
  id,
}: {
  lang: PwLang;
  password: string;
  email?: string;
  id?: string;
}) {
  const rules = evaluatePasswordRules(password, email);
  const done = lang === "da" ? "Opfyldt" : "Met";
  const missing = lang === "da" ? "Ikke opfyldt endnu" : "Not met yet";
  const headingId = id ? `${id}-label` : undefined;
  return (
    <div className="pw-rules-wrap">
      <p className="sr-only" id={headingId}>{lang === "da" ? "Krav til adgangskoden" : "Password requirements"}</p>
      <BulletList
        id={id}
        variant="check"
        className="pw-rules"
        live
        labelledBy={headingId}
        items={rules.map((r) => ({
          text: passwordRuleText[lang][r.id],
          met: r.met,
          status: r.met ? done : missing,
        }))}
      />
    </div>
  );
}
