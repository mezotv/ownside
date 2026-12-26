const bannerId = "pi_tracking_opt_in_div";
const choiceCall =
  /pdt\s*\(\s*["']hideConsentBanner["']\s*(?:,\s*(?<choice>true|false|null)\s*)?\)/u;
const tags = new Set(
  "A ABBR B BR BUTTON CENTER DIV EM FONT FOOTER H1 H2 H3 H4 H5 H6 HR I IMG LI OL P SECTION SMALL SPAN STRONG STYLE SUB SUP TABLE TBODY TD TH THEAD TR U UL".split(
    " "
  )
);
const attributes =
  /^(?:align|alt|aria-[a-z]+|bgcolor|border|cellpadding|cellspacing|class|color|dir|height|href|id|lang|name|rel|role|src|style|tabindex|target|title|type|valign|width)$/u;

const allowedAddress = (value: string) => {
  try {
    return /^(?:https?|mailto|tel):$/u.test(
      new URL(value, document.baseURI).protocol
    );
  } catch {
    return false;
  }
};

/** The visitor's answer, or null to hide the banner without one. */
export type BannerChoice = boolean | null;
type Choose = (choice: BannerChoice) => void;

const parseChoice = (code: string | null): BannerChoice | undefined => {
  const match = code === null ? null : choiceCall.exec(code);
  if (!match) {
    return;
  }
  const choice = match.groups?.choice;
  return choice === undefined || choice === "null" ? null : choice === "true";
};

const clean = (element: Element, signal: AbortSignal, choose: Choose) => {
  const choice = [element.getAttribute("onclick"), element.getAttribute("href")]
    .map(parseChoice)
    .find((value) => value !== undefined);
  for (const name of element.getAttributeNames()) {
    const value = element.getAttribute(name) ?? "";
    const address = name === "href" || name === "src";
    if (!attributes.test(name) || (address && !allowedAddress(value))) {
      element.removeAttribute(name);
    }
  }
  if (choice !== undefined) {
    if (element.tagName === "A") {
      element.setAttribute("href", "#");
    }
    element.addEventListener(
      "click",
      (event) => {
        event.preventDefault();
        choose(choice);
      },
      { signal }
    );
  }
};

/** Move the account's banner into the page without its scripts and handlers. */
export const renderBanner = (
  html: string,
  signal: AbortSignal,
  choose: Choose
) => {
  const parsed = new DOMParser().parseFromString(html, "text/html");
  for (const element of parsed.querySelectorAll("*")) {
    if (["BODY", "HEAD", "HTML"].includes(element.tagName)) {
      continue;
    }
    if (tags.has(element.tagName)) {
      clean(element, signal, choose);
    } else {
      element.remove();
    }
  }
  const nodes = [...parsed.head.childNodes, ...parsed.body.childNodes];
  document.body.append(...nodes);
  return nodes;
};

export const findBanner = () =>
  document.querySelector<HTMLElement>(`#${bannerId}`);
