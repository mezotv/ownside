const list = (codes: string) => new Set(codes.split(" "));

const european = list(
  "AD AL AT BA BE BG BY CH CY CZ DE DK EE ES FI FR GB GR HR HU IE IS IT LI LT LU LV MC MD ME MK MT NL NO PL PT RO RS RU SE SI SK SM UA UK VA"
);
/** Countries whose events go to the European endpoint. */
export const isEuropean = (code: string | undefined) =>
  code !== undefined && european.has(code.toUpperCase());

// The European Economic Area with its territories, and the United Kingdom.
const consentFirst = list(
  "AT BE BG HR CY CZ DK EE FI FR DE GR HU IE IT LV LT LU MT NL PL PT RO SK SI ES SE IS LI NO GF GP RE MQ YT MF PF TF NC BL PM WF AW BQ CW SX GL FO AX GB UK EL EU IC EA"
);
const placeholders = list("XX ZZ AP");
const code = /^[A-Z]{2}$/u;

export type Area = "consent-first" | "other" | "unknown";
/** Tell whether storage needs an explicit grant in any of the reported countries. */
export const areaOf = (reported: (string | undefined)[]): Area => {
  const known = reported
    .map((entry) => entry?.trim().toUpperCase() ?? "")
    .filter((entry) => code.test(entry) && !placeholders.has(entry));
  if (known.some((entry) => consentFirst.has(entry))) {
    return "consent-first";
  }
  return known.length > 0 ? "other" : "unknown";
};
