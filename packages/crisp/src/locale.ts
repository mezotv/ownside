const available = new Set(
  "af ar-ae ar-sa ar-ye ar az bg bn ca ckb cs da de el en eo es et eu fa fi fo fr ga gu he hi hr hu hy id is it ja ka ko lt lv ml mn ms nl-be nl no pl ps pt-br pt ro ru sk sl sr-cyrl-cs sr sv ta th tr uk uz-cyrl uz vi zh-hk zh-tw zh".split(
    " "
  )
);
const rightToLeft = /^(?:ar|ckb|fa|he|ps)\b/u;

/** Browser languages in order, with a preferred one first. */
export const listLocales = (preferred?: string) => [
  ...new Set([preferred, ...navigator.languages].filter(Boolean)),
];

/** Choose the language of the chat. A preferred one wins when it exists. */
export const detectLocale = (preferred?: string) => {
  const chosen = preferred?.toLowerCase();
  if (chosen && available.has(chosen)) {
    return chosen;
  }
  const candidates = navigator.languages.flatMap((locale) => {
    const lower = locale.toLowerCase();
    return [lower, lower.split("-")[0] ?? lower];
  });
  return candidates.find((locale) => available.has(locale)) ?? "en";
};

export const directionOf = (locale: string) =>
  rightToLeft.test(locale) ? "rtl" : "ltr";
