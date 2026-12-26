interface Letter {
  sender: string;
  subject: string;
  user: string;
}

const domains = {
  google: ["gmail.com", "google.com", "googlemail.com"],
  icloud: ["icloud.com"],
  microsoft: [
    "hotmail.com",
    "live.com",
    "msn.com",
    "outlook.com",
    "passport.com",
    "passport.net",
  ],
  proton: ["proton.me", "protonmail.com"],
  yahoo: [
    "rocketmail.com",
    "yahoo.co.uk",
    "yahoo.com",
    "yahoo.fr",
    "yahoo.it",
    "yahoomail.com",
    "ymail.com",
  ],
};
type Provider = keyof typeof domains;

/** Klaviyo reports these addresses as they are, so the text goes in without encoding. */
const links: Record<Provider, (letter: Letter) => string> = {
  google: ({ sender, subject }) =>
    `https://mail.google.com/mail/#search/${subject}+from%3A(${sender})+in%3Aanywhere+newer_than%3A1d`,
  icloud: () => "https://www.icloud.com/mail/",
  microsoft: ({ user }) => `https://outlook.live.com/mail/?login_hint=${user}`,
  proton: ({ sender, subject }) =>
    `https://mail.proton.me/u/0/all-mail#from=${sender}&${subject}`,
  yahoo: ({ sender, subject }) =>
    `https://mail.yahoo.com/d/search/keyword=from%253A${sender}+${subject}`,
};
const providers: readonly Provider[] = [
  "google",
  "icloud",
  "microsoft",
  "proton",
  "yahoo",
];

/** Which mail service an address belongs to. */
export const providerOf = (email: string) => {
  const domain = email.slice(email.lastIndexOf("@") + 1).toLowerCase();
  return providers.find((name) => domains[name].includes(domain));
};

/** The page of the mail service that finds one letter. */
export const findInbox = (letter: Letter) => {
  const provider = providerOf(letter.user);
  return provider && { link: links[provider](letter), provider };
};
