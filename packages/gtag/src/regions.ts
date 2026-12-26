/** Where the visitor is. The original learns this from the server that serves it. */
export interface Place {
  /** ISO 3166-1 code, such as GB. */
  country?: string;
  /** ISO 3166-2 code, such as GB-ENG. */
  region?: string;
}

const economicArea = new Set(
  "AT BE BG CY CZ DE DK EE ES FI FR GR HR HU IE IS IT LI LT LU LV MT NL NO PL PT RO SE SI SK".split(
    " "
  )
);
export const inEconomicArea = (country = "") =>
  economicArea.has(country.toUpperCase());

const secondLevel = new Map([
  ...["GB", "IL", "IN", "JP", "KE", "KR", "NZ", "TH", "ZA"].map(
    (country) => [country, "co"] as const
  ),
  ...[
    "AR",
    "AU",
    "BR",
    "CO",
    "EG",
    "HK",
    "MX",
    "MY",
    "NG",
    "PE",
    "PH",
    "PK",
    "SA",
    "SG",
    "TR",
    "TW",
    "UA",
    "VN",
  ].map((country) => [country, "com"] as const),
  ["ID", "co"] as const,
]);

/** The Google domain for a country. The United States uses google.com. */
export const googleDomain = (country = "US") => {
  const code = country.toUpperCase();
  if (code === "US" || code.length !== 2) {
    return "google.com";
  }
  const suffix = code === "GB" ? "uk" : code.toLowerCase();
  const middle = secondLevel.get(code);
  return middle ? `google.${middle}.${suffix}` : `google.${suffix}`;
};
