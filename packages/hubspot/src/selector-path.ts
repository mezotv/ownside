/** Classes that only describe the moment, such as `is-open`. */
const passing = new RegExp(
  `^(?:${[
    "(?:(?:is|has)-?)?(?:enable|disable|collapse|require|close)d?",
    "(?:(?:is|has)-?)?(?:expand|select|visit|check|focus|press)(?:ed)?",
    "(?:(?:is|has)-?)?(?:active|hidden|open|(?:in)?(?:visible|valid)|optional|read-only)",
    "(?:(?:is|has)-?)?(?:fade|slide|zoom|bounce|flip)-(?:in|out|up|down|left|right)",
    "hover|target|outline|show|hide|autofill|sfhover",
    "(?:aria|sr)-(?:expanded|selected|checked|pressed|current|hidden|live)",
    String.raw`(?:hover|focus|focus-within|focus-visible|active|target|visited|disabled|enabled|empty|open|closed):[\w-]+`,
    "(?:btn|form|nav|dropdown|modal|tooltip|popover)-(?:active|disabled|focus|hover)",
    "(?:mui|uk)-(?:active|checked|disabled|error|expanded|focused|required|selected)",
  ].join("|")})$`,
  "iu"
);
const lastingClasses = (element: Element) =>
  [...element.classList].filter((name) => !passing.test(name));

/** Form IDs end in random text, so only their beginning is used. */
const idPart = (id: string, classes: string[]) => {
  if (!id) {
    return "";
  }
  if (!id.includes("hsForm") && !classes.includes("hs-input")) {
    return `#${id}`;
  }
  return `[id*="${/^\D+[-_].+_/u.exec(id)?.[0] ?? id}"]`;
};
const step = (element: Element) => {
  const tag = element.tagName.toLowerCase();
  const id = element.getAttribute("id") ?? "";
  const classes = lastingClasses(element);
  const siblings = [...(element.parentElement?.children ?? [])];
  const alike = siblings.filter(({ tagName }) => tagName === element.tagName);
  if (
    !id &&
    alike.length > 1 &&
    alike.some(
      (other) =>
        other !== element &&
        lastingClasses(other).join(",") === classes.join(",")
    )
  ) {
    return `${tag}:nth-of-type(${alike.indexOf(element) + 1})`;
  }
  const isForm = classes.includes("hs-form");
  const list = isForm ? '[class*="hs-form"]' : `.${classes.join(".")}`;
  return `${tag}${idPart(id, classes)}${classes.length > 0 ? list : ""}`;
};

/** Describe where an element is, from the nearest ID or from the body. */
export const selectorPath = (element: Element) => {
  const steps: string[] = [];
  let current = element;
  while (
    !current.getAttribute("id") &&
    current.parentElement &&
    current.parentElement.tagName !== "HTML"
  ) {
    steps.unshift(`> ${step(current)}`);
    current = current.parentElement;
  }
  steps.unshift(step(current));
  return steps.join(" ");
};
