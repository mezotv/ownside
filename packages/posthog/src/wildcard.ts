const escapePattern = (text: string) =>
  text.replaceAll(/[\\^$.*+?()[\]{}|/-]/gu, String.raw`\$&`);

/** Compare text with a pattern in which `*` stands for any text. */
export const matchesWildcard = (text: string, pattern: string) =>
  new RegExp(
    `^${pattern.split("*").map(escapePattern).join(".*")}$`,
    "su"
  ).test(text);
