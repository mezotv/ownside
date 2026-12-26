import type { Fields } from "@ownside/core/values";

/** Match a name also when some of its letters are percent-encoded. */
const spelled = (name: string) =>
  [...name]
    .map((letter) => {
      const code = (letter.codePointAt(0) ?? 0).toString(16);
      return `(?:${letter}|%${code.replace("f", "[fF]")})`;
    })
    .join("");
const sessionLink = new RegExp(`${spelled("crisp_sid")}=[^&=]+&?`, "gu");

/** Remove the parameter that opens somebody's conversation. */
export const withoutSession = (href: string) => {
  const [page = "", ...query] = href.split("?");
  return [page, ...query.map((part) => part.replaceAll(sessionLink, ""))]
    .join("?")
    .replace(/[&?]$/u, "");
};

/** Describe the page, at most once every three seconds and only when it changed. */
export const createDevice = () => {
  let lastUrl: string | undefined;
  let lastTime = 0;
  return (): Fields | undefined => {
    const { href } = document.location;
    if (href === lastUrl) {
      return;
    }
    lastUrl = href;
    const now = Date.now();
    if (now - lastTime < 3000) {
      return;
    }
    lastTime = now;
    const title =
      document.title.length > 80
        ? `${document.title.slice(0, 77)}...`
        : document.title;
    let url = withoutSession(href);
    if (url.length > 240) {
      [url = ""] = url.split("?");
    }
    const [referrer = ""] = document.referrer.split("?");
    return url && title && url.length <= 240
      ? {
          page_title: title,
          page_url: url,
          ...(referrer &&
            referrer.length <= 240 && { page_referrer: referrer }),
        }
      : undefined;
  };
};
