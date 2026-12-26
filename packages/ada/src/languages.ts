/** Codes in the form that the service writes them. */
export const languageCode = (language: string) =>
  language.trim().toLowerCase().replaceAll("_", "-");

const aliases = new Map([
  ["fil", "tl"],
  ["in", "id"],
  ["nb", "no"],
  ["nn", "no"],
  ["zh-hans", "zh"],
  ["zh-hant", "zh-tw"],
  ["zh-hk", "zh-tw"],
  ["zh-tw", "zh-tw"],
]);
const region = /-(?:[a-z]{2}|\d{3})$/u;
const portugal = "pt-pt";

/** Codes that name the same texts become the same code. */
const shared = (language: string) => {
  let code = languageCode(language);
  while (!aliases.has(code) && region.test(code)) {
    code = code.replace(region, "");
  }
  return aliases.get(code) ?? code;
};

/** Choose the language of the account that fits best, such as "fr" for "fr-CA". */
export const matchLanguage = (language: string, offered: readonly string[]) => {
  const code = languageCode(language);
  const exact = offered.find((item) => languageCode(item) === code);
  // Portugal has texts of its own, so another variant does not get them by accident.
  const close = offered.find(
    (item) =>
      item.trim() !== "" &&
      languageCode(item) !== portugal &&
      shared(item) === shared(language)
  );
  return exact ?? close ?? language.trim();
};

const longest = 32;
const pattern = /^[a-z]{2,3}(?:-[a-z\d]{2,8})*$/u;

/** The file with the texts of a language, and the one that replaces it if it is missing. */
export const textFilesOf = (language: string): readonly string[] => {
  const code = languageCode(language);
  if (code.length > longest || !pattern.test(code)) {
    return ["en"];
  }
  if (code === portugal) {
    return [portugal, "pt"];
  }
  const same = shared(code);
  return [same === "zh-tw" ? same : (same.split("-")[0] ?? "en")];
};
