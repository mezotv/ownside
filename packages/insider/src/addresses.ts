/** Read a parameter from the query or the fragment, without markup. */
export const parameterFrom = (address: string, name: string) => {
  for (const part of address.split(/[?&#]/u).slice(1)) {
    const index = part.indexOf("=");
    if (index > 0 && part.slice(0, index) === name) {
      try {
        return decodeURIComponent(
          part.slice(index + 1).replaceAll("+", " ")
        ).replaceAll(/<[^>]+>/gu, "");
      } catch {
        return "";
      }
    }
  }
  return "";
};

export const pageParameter = (name: string) =>
  parameterFrom(location.href, name);

/** Whether the address of the page contains a name anywhere. */
export const isInAddress = (name: string) => location.href.includes(name);

/** Match a name also when some of its letters are percent-encoded. */
const spelled = (name: string) =>
  [...name]
    .map((letter) => {
      const codes = [letter.toLowerCase(), letter.toUpperCase()].map(
        (form) => `%${(form.codePointAt(0) ?? 0).toString(16)}`
      );
      return `(?:${letter}|${codes.join("|")})`;
    })
    .join("");
const token = new RegExp(`(?<name>[?&#]${spelled("token")}=)[^&#]*`, "giu");

/** Hide tokens in an address before it is sent. */
export const withoutTokens = (address: string) =>
  address.replaceAll(token, "$<name>***");

/** The address of the page as it may be sent or stored. */
export const pageLocation = () => withoutTokens(location.href);
export const pageReferrer = () => withoutTokens(document.referrer);

type Pairs = [string, string | number | boolean][];

/** Write values as the query of an address or as the body of a form. */
export const joinPairs = (values: Pairs) =>
  values
    .map((pair) => pair.map((item) => encodeURIComponent(item)).join("="))
    .join("&");
export const addQuery = (address: string, values: Pairs) =>
  `${address}${address.includes("?") ? "&" : "?"}${joinPairs(values)}`;
