const domains = new Set([
  "logrocket.com",
  "logrocket.io",
  "lr-ingest.io",
  "lr-in.com",
  "lr-in-prod.com",
  "lr-ingest.com",
  "ingest-lr.com",
  "lr-intake.com",
  "intake-lr.com",
  "logr-ingest.com",
  "lrkt-in.com",
  "lgrckt-in.com",
  "logr-in.com",
]);

/** The ingestion server that belongs to the address of a LogRocket script. */
export const ingestServerFor = (scriptUrl: string) => {
  if (!URL.canParse(scriptUrl, location.href)) {
    return;
  }
  const { hostname } = new URL(scriptUrl, location.href);
  const [name = "", ...rest] = hostname.split(".");
  const domain = rest.join(".");
  if (!domains.has(domain)) {
    return;
  }
  if (name === "cdn-staging") {
    return `https://staging-i.${domain}`;
  }
  if (name !== "cdn") {
    return;
  }
  return `https://r.${domain === "logrocket.com" ? "logrocket.io" : domain}`;
};
