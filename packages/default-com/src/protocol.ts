/** The published build whose behavior this package follows. */
export const build = "010d3d4db6238be909622888ebb5cf7f20a22155";
export const mainEndpoint = "https://api.default.com";
export const bookOrigin = "https://book.default.com";
export const scriptOrigin = "https://handshake.default.com";

/** Requests about forms. They go to `formsEndpoint` if the account has one. */
export const formRoutes = {
  catalog: "/api/form-catalog",
  clickable: "/api/pixel/scheduler-clickable",
  interaction: "/api/form-interaction",
  knownForms: "/api/pixel/known-forms",
  loadingModal: "/api/pixel/loading-modal",
  picture: "/api/form-catalog/image",
  pictureFailure: "/api/form-catalog/image/failure",
  reject: "/api/pixel/scheduler-handoff-reject",
  release: "/api/pixel/native-submit-release",
  skip: "/api/form-catalog/skip",
  style: "/api/pixel/scheduler-style",
  submission: "/api/form-submission",
} as const;
export const visitRoutes = {
  filterSkip: "/api/pixel/capture-filter-skip",
  hostFailure: "/api/pixel/form-host-failure",
  intent: "/api/pixel/website-intent",
  intentIdentified: "/api/pixel/website-intent-vector-identified",
  intentSkip: "/api/pixel/website-intent-client-skip",
  page: "/api/events/pageview",
  reveal: "/api/session/reveal",
  sessionEnd: "/api/session/end",
  sessionStart: "/api/session/start",
} as const;

export const campaignNames = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_term",
  "utm_content",
] as const;
export const clickName = "gclid";

/** Submissions and loading screens give up after this time. */
export const patience = 60_000;
const longestReport = 600_000;
/** Durations in reports are whole milliseconds between zero and ten minutes. */
export const duration = (value: number) =>
  Number.isFinite(value)
    ? Math.min(longestReport, Math.max(0, Math.round(value)))
    : 0;

const parse = (text: string, base?: string) => {
  try {
    return new URL(text, base);
  } catch {
    return null;
  }
};
export { parse as parseUrl };

/** An endpoint without credentials, query or trailing slash. */
export const cleanEndpoint = (text: string | undefined) => {
  const url = parse(text?.trim() ?? "");
  const isUsable =
    url && /^https?:$/u.test(url.protocol) && !url.username && !url.password;
  return isUsable
    ? `${url.origin}${url.pathname}`.replace(/\/+$/u, "") || undefined
    : undefined;
};

/** The endpoint's origin, and the host of its scheduler. */
export const originsOf = (endpoint: string) => {
  const url = parse(endpoint);
  if (!url) {
    return [];
  }
  const { hostname, origin, protocol } = url;
  return hostname.startsWith("api.")
    ? [origin, `${protocol}//book.${hostname.slice(4)}`]
    : [origin];
};
