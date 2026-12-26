export type Rules = Readonly<Record<string, string>>;

/** Names of variables stay as they are. */
const kebab = (name: string) =>
  name.startsWith("--")
    ? name
    : name.replaceAll(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`);
export const rule = (selector: string, rules: Rules) =>
  `${selector}{${Object.entries(rules)
    .map(([name, value]) => `${kebab(name)}:${value}`)
    .join(";")}}`;
export const onlyIf = (condition: string, ...rules: readonly string[]) =>
  `@media ${condition}{${rules.join("")}}`;
/**
 * A value that accounts and pages can change. The names of these variables are HubSpot's,
 * because accounts write CSS with them. The first variable with a value wins.
 */
export const themed = (names: readonly string[], fallback = "") => {
  let value = fallback;
  for (const name of names.toReversed()) {
    value = `var(--hsf-${name}${value && `,${value}`})`;
  }
  return value;
};
/** A property of a part, or what other parts say about it, or else its default. */
export const theme = (
  part: string,
  property: string,
  ...others: readonly string[]
) =>
  themed([`${part}__${property}`, ...others, `default-${part}__${property}`]);
const boxProperties = [
  "background-color",
  "border-color",
  "border-radius",
  "border-style",
  "border-width",
];
export const boxOf = (part: string) =>
  Object.fromEntries(
    boxProperties.map((property) => [property, theme(part, property)])
  );
export const fontOf = (part: string) => ({
  fontFamily: theme(part, "font-family", "global__font-family"),
  fontSize: theme(part, "font-size", "global__font-size"),
});
export const wrapping = { overflowWrap: "break-word", wordBreak: "break-word" };
/** A control glows a bit more with every step towards it. */
export const glow = (selector: string, color: string) =>
  [
    ["hover", 2],
    ["focus", 3],
    ["active", 4],
  ].map(([state, size]) =>
    rule(`${selector}:${state}`, { boxShadow: `0 0 ${size}px ${color}` })
  );
/** A drawing that takes the background color of its element. */
export const mask = (drawing: string, size: string) => ({
  maskImage: `url("data:image/svg+xml,${encodeURIComponent(
    `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 16 16">${drawing}</svg>`
  )}")`,
  maskPosition: "center",
  maskRepeat: "no-repeat",
  maskSize: size,
});
export const rowGap = theme("row", "vertical-spacing");
export const columnGap = theme("row", "horizontal-spacing");
