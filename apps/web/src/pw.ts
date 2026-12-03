// Pure helpers for password fields (unit-tested with deno in CI).
export type PwLang = "da" | "en";
export const pwText = {
  da: { show: "Vis kodeord", hide: "Skjul kodeord", repeat: "Gentag adgangskode", mismatch: "Koderne er ikke ens", match: "Koderne er ens" },
  en: { show: "Show password", hide: "Hide password", repeat: "Repeat password", mismatch: "Passwords do not match", match: "Passwords match" },
};
/** Signup may only submit when both fields are non-empty and identical. */
export const passwordsMatch = (a: string, b: string) => a.length > 0 && a === b;
/** Live status under a new-password + repeat pair. Empty until the repeat field has text. */
export type PasswordPairState = "empty" | "match" | "mismatch";
export const passwordPairState = (a: string, b: string): PasswordPairState =>
  b.length === 0 ? "empty" : passwordsMatch(a, b) ? "match" : "mismatch";
export const toggleLabel = (lang: PwLang, visible: boolean) => visible ? pwText[lang].hide : pwText[lang].show;

/** Minimum length when setting a new password. Login does not use this. */
export const PASSWORD_MIN_LENGTH = 8;

/**
 * Symbols accepted as "specialtegn". Same set as Supabase Auth's
 * lower_upper_letters_digits_symbols option, so a later server-side match will not reject
 * a password the checklist already approved.
 */
export const PASSWORD_SYMBOLS = "!@#$%^&*()_+-=[]{};':\"|<>?,./`~";
const HAS_UPPER = /\p{Lu}/u;
const HAS_LOWER = /\p{Ll}/u;
const HAS_DIGIT = /[0-9]/;
const HAS_SPECIAL = /[!@#$%^&*()_+\-=[\]{};':"\\|<>?,./`~]/;

/** Small, case-insensitive list of very common passwords. Keep exact-match (after lowercasing). */
export const COMMON_PASSWORDS = new Set([
  "password", "password1", "password12", "password123",
  "123456", "1234567", "12345678", "123456789", "1234567890",
  "qwerty", "qwerty123", "qwertyuiop", "abc123", "abcd1234",
  "111111", "11111111", "000000", "123123", "654321", "12345", "1234",
  "iloveyou", "admin", "admin123", "letmein", "welcome", "welcome1", "welcome123",
  "monkey", "dragon", "football", "princess", "login", "passw0rd",
  "starwars", "master", "freedom", "whatever", "qazwsx", "trustno1",
  "baseball", "superman", "hello", "hello123", "pass123", "pass1234", "1q2w3e4r",
  "adgangskode", "kodeord", "kodeord1", "sommer123", "vinter123", "danmark", "denmark",
  "hemmelig", "hemmelig1",
]);

export type PasswordRuleId =
  | "length"
  | "upper"
  | "lower"
  | "digit"
  | "special"
  | "notEmail"
  | "notCommon";

export const PASSWORD_RULE_IDS: readonly PasswordRuleId[] = [
  "length", "upper", "lower", "digit", "special", "notEmail", "notCommon",
];

export const passwordRuleText: Record<PwLang, Record<PasswordRuleId, string>> = {
  da: {
    length: "Mindst 8 tegn",
    upper: "Mindst ét stort bogstav",
    lower: "Mindst ét lille bogstav",
    digit: "Mindst ét tal",
    special: "Mindst ét specialtegn (fx ! ? #)",
    notEmail: "Må ikke være eller indeholde din e-mail",
    notCommon: "Må ikke være et almindeligt kodeord som 123456",
  },
  en: {
    length: "At least 8 characters",
    upper: "At least one uppercase letter",
    lower: "At least one lowercase letter",
    digit: "At least one number",
    special: "At least one special character (e.g. ! ? #)",
    notEmail: "Must not be or include your email",
    notCommon: "Must not be a common password such as 123456",
  },
};

/** True when the password is the email, or contains the local part (3+ characters). */
export const passwordUsesEmail = (password: string, email: string): boolean => {
  const pw = password.toLowerCase();
  const em = email.trim().toLowerCase();
  if (!pw || !em) return false;
  if (pw === em) return true;
  const local = em.split("@")[0] ?? "";
  return local.length >= 3 && pw.includes(local);
};

export const isCommonPassword = (password: string): boolean =>
  COMMON_PASSWORDS.has(password.toLowerCase());

const ruleMet = (id: PasswordRuleId, password: string, email: string): boolean => {
  switch (id) {
    case "length": return password.length >= PASSWORD_MIN_LENGTH;
    case "upper": return HAS_UPPER.test(password);
    case "lower": return HAS_LOWER.test(password);
    case "digit": return HAS_DIGIT.test(password);
    case "special": return HAS_SPECIAL.test(password);
    case "notEmail": return !passwordUsesEmail(password, email);
    case "notCommon": return !isCommonPassword(password);
  }
};

export type PasswordRuleState = { id: PasswordRuleId; met: boolean };

/** Live checklist state. An empty field leaves every rule unmet, so the list does not start with ticks. */
export const evaluatePasswordRules = (password: string, email = ""): PasswordRuleState[] =>
  PASSWORD_RULE_IDS.map((id) => ({
    id,
    met: password.length === 0 ? false : ruleMet(id, password, email),
  }));

export const passwordMeetsRules = (password: string, email = ""): boolean =>
  password.length > 0 && evaluatePasswordRules(password, email).every((r) => r.met);
