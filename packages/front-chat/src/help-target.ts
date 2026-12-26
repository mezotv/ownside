/** A page of the help center. */
export interface HelpTarget {
  id: string;
  kind: "article" | "category";
}

const path = /\/(?<kind>articles|categories)\/(?<id>\d+)/u;
export const targetOf = (address: string): HelpTarget | undefined => {
  const { id, kind } = path.exec(address)?.groups ?? {};
  return id
    ? { id, kind: kind === "articles" ? "article" : "category" }
    : undefined;
};
/** Whether a link leads into the help center of this account. */
export const articleTarget = (address: string, home: string | undefined) =>
  home &&
  URL.canParse(address) &&
  URL.canParse(home) &&
  new URL(address).host === new URL(home).host
    ? targetOf(address)
    : undefined;
/** The language is part of the address of a category or article. */
export const localeIn = (address: string) =>
  /\/(?<locale>[a-z]{2}(?:-[A-Za-z]{2,4})?)\/(?:articles|categories)\//u.exec(
    address
  )?.groups?.locale;
