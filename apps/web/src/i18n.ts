export type Lang = "da" | "en";
const da = {
  tagline: "Rolig, saglig kommunikation mellem mennesker i konflikt.",
  intro: "Til skilsmisser, arvesager, ekskærester, venskaber, retssager og andre situationer, hvor det er svært at tale sammen. Rolff tjekker hver besked før afsendelse og stopper sårende formuleringer. Du bestemmer selv, hvornår du modtager nye beskeder.",
  ai: "AI-behandling: Din besked og korte uddrag af op til 5 nyere beskeder sendes til en AI-tjeneste. Uden en aftale om nul-opbevaring kan tjenesten gemme indholdet i op til 30 dage til misbrugskontrol; det bruges ikke til træning.",
  aiAccept: "Jeg forstår og accepterer", email: "E-mail", password: "Adgangskode",
  login: "Log ind", signup: "Opret konto", logout: "Log ud", authError: "Login mislykkedes. Tjek oplysningerne og prøv igen.",
  conversations: "Samtaler", newConv: "Ny samtale", title: "Titel (valgfri)", create: "Opret", join: "Tilslut med invitationskode", code: "Invitationskode",
  invite: "Inviter den anden part", inviteHint: "Del koden privat. Den udløber", copy: "Kopiér", invalidInvite: "Invitationen er ugyldig eller udløbet.",
  write: "Skriv en besked…", send: "Send", sending: "Tjekker…", accepted: "Rolff har accepteret beskeden.",
  blocked: "Beskeden blev ikke sendt, fordi tonen kan opfattes som sårende. Ret den og prøv igen.", flagged: "Markeret tekst",
  blockedLead: "Beskeden blev ikke sendt.", blockedRetry: "Ret den og prøv igen.",
  uncertainExplanation: "Rolff er lidt i tvivl om, hvordan beskeden vil blive opfattet. Prøv at skrive den lidt anderledes.",
  suggestionLabel: "Forslag", useSuggestion: "Brug forslag",
  guidanceLabel: "Vejledning", blockGuidance: "Skriv, hvad der skete, og hvad du gerne vil have anderledes – uden at kritisere den anden.",
  techError: "Teknisk fejl – beskeden er ikke sendt. Din tekst er gemt; prøv igen.", readOnly: "Du har rollen “Kun læse”: Du kan læse beskederne, men ikke skrive her.", rateLimited: "For mange forsøg. Vent et øjeblik.",
  pending: (n: number) => `${n} ny(e) besked(er) venter til din modtagetid.`, receiveNow: "Modtag beskeder nu",
  windows: "Modtagetider", windowsOn: "Slå modtagetider til", tz: "Tidszone", add: "Tilføj", remove: "Fjern", save: "Gem", saved: "Gemt", windowsSaved: "Indstillinger for Modtagetider er gemt", windowsSaveFailed: "Kunne ikke gemme Modtagetider – prøv igen", freqSaved: "Indstillinger for Beskedfrekvens er gemt", freqSaveFailed: "Kunne ikke gemme Beskedfrekvens – prøv igen",
  days: ["Man", "Tir", "Ons", "Tor", "Fre", "Lør", "Søn"], from: "Fra", to: "Til", back: "Tilbage", empty: "Ingen beskeder endnu.", you: "Dig",
  settings: "Indstillinger", lang: "App-sprog", members: "Medlemmer",
  testNotice: "TESTVERSION – skriv ikke rigtige eller følsomme oplysninger.",
  demoWarn: "Testversion: Skriv ikke rigtige eller følsomme oplysninger. Beskeder tjekkes før de sendes. Kun korte uddrag sendes. Ingen garanti for drift. Data kan blive slettet.",
  demoAccept: "Jeg forstår, at det er en testversion",
  age18: "Jeg er fyldt 18 år",
  privacyPolicy: "Privatlivspolitik",
  signupChecks: "Sæt alle flueben for at oprette kontoen.",
};
const en: typeof da = {
  tagline: "Calm, factual communication between people in conflict.",
  intro: "For divorces, inheritance disputes, ex-partners, friendships, lawsuits and other situations where talking is hard. Rolff checks every message before it is sent and stops hurtful wording. You decide when new messages reach you.",
  ai: "AI processing: Your message and short excerpts of up to 5 recent messages are sent to an AI service. Without a zero-retention agreement the service may keep the content for up to 30 days for abuse monitoring; it is not used for training.",
  aiAccept: "I understand and accept", email: "Email", password: "Password",
  login: "Log in", signup: "Create account", logout: "Log out", authError: "Sign-in failed. Check your details and try again.",
  conversations: "Conversations", newConv: "New conversation", title: "Title (optional)", create: "Create", join: "Join with invitation code", code: "Invitation code",
  invite: "Invite the other party", inviteHint: "Share the code privately. It expires", copy: "Copy", invalidInvite: "The invitation is invalid or expired.",
  write: "Write a message…", send: "Send", sending: "Checking…", accepted: "Rolff accepted the message.",
  blocked: "The message was not sent because its tone may come across as hurtful. Edit it and try again.", flagged: "Flagged text",
  blockedLead: "The message was not sent.", blockedRetry: "Edit it and try again.",
  uncertainExplanation: "Rolff isn't quite sure how this will come across. Try rephrasing it.",
  suggestionLabel: "Suggestion", useSuggestion: "Use suggestion",
  guidanceLabel: "Guidance", blockGuidance: "Write what happened and what you would like done differently – without criticizing the other person.",
  techError: "Technical error – the message was not sent. Your text is kept; please retry.", readOnly: "Your role is “Read only”: you can read the messages but not write here.", rateLimited: "Too many attempts. Please wait.",
  pending: (n: number) => `${n} new message(s) waiting for your receive time.`, receiveNow: "Receive messages now",
  windows: "Receive times", windowsOn: "Turn on receive times", tz: "Time zone", add: "Add", remove: "Remove", save: "Save", saved: "Saved", windowsSaved: "Receive time settings saved", windowsSaveFailed: "Could not save receive times – try again", freqSaved: "Message frequency settings saved", freqSaveFailed: "Could not save message frequency – try again",
  days: ["Mon", "Tue", "Wed", "Thu", "Fri", "Sat", "Sun"], from: "From", to: "To", back: "Back", empty: "No messages yet.", you: "You",
  settings: "Settings", lang: "App language", members: "Members",
  testNotice: "TEST VERSION – do not enter real or sensitive information.",
  demoWarn: "Test version: Do not enter real or sensitive information. Messages are checked before they are sent. Only short excerpts are sent. No uptime guarantee. Data may be deleted.",
  demoAccept: "I understand this is a test version",
  age18: "I am 18 or older",
  privacyPolicy: "Privacy policy",
  signupChecks: "Tick every box to create the account.",
};
export const strings = { da, en };
export const detectLang = (): Lang => {
  try { const saved = localStorage.getItem("lang"); if (saved === "da" || saved === "en") return saved; } catch { /* private mode */ }
  return navigator.language.startsWith("da") ? "da" : "en";
};

/** Copy for the front-page “Log ud” confirmation card. */
export function logoutConfirmCopy(lang: Lang): { title: string; body: string; dismiss: string; confirm: string } {
  const da = lang === "da";
  return {
    title: da ? "Sikker på, at du vil logge ud?" : "Are you sure you want to log out?",
    body: da ? "Dine beskeder bliver. Du kan logge ind igen." : "Your messages are kept. You can log in again.",
    dismiss: da ? "Forbliv logget ind" : "Stay logged in",
    confirm: da ? "Log ud" : "Log out",
  };
}
