type CookiePage = Pick<Document, "cookie">;

// Preserve repeated names in browser order. Providers have different precedence rules.
export const cookieEntries = (page: CookiePage = document) => {
  const pairs: [string, string][] = [];
  try {
    for (const raw of page.cookie.split(";")) {
      const pair = raw.trim();
      const index = pair.indexOf("=");
      if (index > 0) {
        pairs.push([pair.slice(0, index), pair.slice(index + 1)]);
      }
    }
  } catch {
    // Embedded documents can deny access to cookies.
  }
  return pairs;
};

export const readCookie = (name: string, page: CookiePage = document) => {
  const value = cookieEntries(page).find(([key]) => key === name)?.[1];
  try {
    return value === undefined ? undefined : decodeURIComponent(value);
  } catch {
    // The browser may withhold or reject this value.
  }
};

const invalid = /[;\r\n]/u;
export const writeCookie = (
  name: string,
  value: string,
  attributes: string,
  page: CookiePage = document
) => {
  if (
    !name ||
    name.includes("=") ||
    invalid.test(name) ||
    invalid.test(value)
  ) {
    return false;
  }
  try {
    // Domain discovery requires a synchronous read after each attempted write.
    page.cookie = `${name}=${value}; ${attributes}`;
    return true;
  } catch {
    return false;
  }
};

export const cookieDomains = (hostname: string, minimum = 2) => {
  const labels = hostname.split(".");
  return labels
    .slice(minimum - 1)
    .map((_, index) => labels.slice(-minimum - index).join("."));
};
