import { bookOrigin, originsOf, parseUrl } from "./protocol.js";

const mark = "data-default-preconnect";

/** Connect early to the hosts that the first requests go to. */
export const preconnect = (
  addresses: (string | undefined)[],
  signal: AbortSignal
) => {
  const origins = new Set(
    addresses
      .map((address) => (address ? parseUrl(address)?.origin : undefined))
      .filter((origin) => origin !== undefined)
  );
  for (const origin of origins) {
    for (const rel of ["dns-prefetch", "preconnect"]) {
      const selector = `link[${mark}="1"][rel="${rel}"][href="${origin}"]`;
      if (!document.head.querySelector(selector)) {
        const link = document.createElement("link");
        link.rel = rel;
        link.href = origin;
        link.setAttribute(mark, "1");
        if (rel === "preconnect") {
          link.crossOrigin = "anonymous";
        }
        document.head.append(link);
        signal.addEventListener("abort", () => link.remove(), { once: true });
      }
    }
  }
};
export const earlyHosts = (endpoint: string) => [
  bookOrigin,
  ...originsOf(endpoint),
];
