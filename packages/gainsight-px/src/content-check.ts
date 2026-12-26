import type { Settings } from "./settings.js";
import { matchesName } from "./text.js";

const tags = new Set(
  "A ABBR AUDIO B BIG BLOCKQUOTE BODY BR BUTTON CAPTION CENTER CODE COL COLGROUP DEL DIV EM FONT FORM H1 H2 H3 H4 H5 H6 HR I IFRAME IMG INS LABEL LI META O OL P PRE S SCRIPT SECTION SMALL SOURCE SPAN STRIKE STRONG SUB SUP TABLE TBODY TD TFOOT TH THEAD TR TT U UL VIDEO".split(
    " "
  )
);
const attributes = new Set(
  "accept accept-charset accesskey action align allowfullscreen alt async autocomplete autofocus autoplay bgcolor border charset checked cite class color cols colspan content contenteditable controls coords data data-apt-element data-aptr data-px-style-id datetime default defer dir dirname disabled download draggable enctype form formaction frameborder headers height hidden high href hreflang http-equiv id ismap kind label lang list loop low max maxlength media method min multiple muted name novalidate open optimum pattern placeholder poster preload readonly rel required reversed rows rowspan sandbox scope selected shape size sizes span spellcheck src srcdoc srclang srcset start step style tabindex target title translate type usemap value width wrap".split(
    " "
  )
);
const addresses = new Set(["action", "href", "src"]);
const storage = "https://storage.googleapis.com";
const ownFiles = [
  "aptrinsic-cloud-public-assets",
  "froala-upload-default",
  "froala-upload-prod",
  "froala-upload-dev",
  "app-demo-public-bucket",
].map((name) => `${storage}/${name}/*`);

export interface CheckResult {
  errors: string[];
  /** Whether there was nothing to check. */
  isEmpty?: boolean;
  isValid: boolean;
  /** The kind of each error. */
  types: string[];
}
const markupError = "DISALLOWED_HTML_TAG_OR_ATTRIBUTE";
export const passed: CheckResult = { errors: [], isValid: true, types: [] };
export const joined = (...results: CheckResult[]): CheckResult => ({
  errors: results.flatMap(({ errors }) => errors),
  isValid: results.every(({ isValid }) => isValid),
  types: results.flatMap(({ types }) => types),
});
const schemesOf = (settings: Settings) => {
  const given = settings
    .list("htmlSanitizationAllowedSchemes")
    .map((name) => (name.endsWith(":") ? name : `${name}:`));
  return given.length > 0 ? given : ["http:", "https:", "data:"];
};
/** Say why an address may not be used. */
const refusalOf = (address: string, domains: string[], settings: Settings) => {
  const isKnown =
    !address.includes(":") ||
    schemesOf(settings).some((scheme) => address.startsWith(scheme));
  if (!isKnown) {
    return "schema";
  }
  return matchesName(domains, address) ? undefined : "domain";
};

/** Check the HTML of an engagement against what the page allows. It changes nothing. */
export const checkMarkup = (
  html: string,
  settings: Settings,
  domains = settings.list("htmlSanitizationAllowedDomains")
): CheckResult => {
  if (html.trim() === "" || html === "<br>") {
    return { ...passed, isEmpty: true };
  }
  const errors: string[] = [];
  const types: string[] = [];
  const add = (message: string, type: string) => {
    errors.push(message);
    types.push(type);
  };
  const checkAttribute = (tag: string, { name, value }: Attr) => {
    if (!attributes.has(name) || (tag === "META" && name !== "charset")) {
      add(`Not allowed attribute '${name}' in tag <${tag}>`, markupError);
      return;
    }
    const refusal = addresses.has(name)
      ? refusalOf(value, [...domains, ...ownFiles], settings)
      : undefined;
    if (refusal) {
      add(
        `Not allowed attribute '${name}' with value '${value}' in tag '${tag}' - ${refusal} is not allowed`,
        refusal === "domain" ? "DISALLOWED_DOMAINS" : markupError
      );
    }
  };
  const visit = (element: Element) => {
    const { tagName } = element;
    if (!tags.has(tagName)) {
      add(`tag <${tagName}> is not allowed`, markupError);
      return;
    }
    for (const attribute of element.attributes) {
      checkAttribute(tagName, attribute);
    }
    for (const child of element.children) {
      visit(child);
    }
  };
  const inert = document.implementation.createHTMLDocument("");
  inert.body.innerHTML = html;
  visit(inert.body);
  return { errors, isValid: errors.length === 0, types };
};

/** Check where a custom button leads. */
export const checkTarget = (
  id: string,
  address: string,
  resolved: string,
  settings: Settings,
  domains = settings.list("htmlSanitizationAllowedDomains")
): CheckResult => {
  const refusal = refusalOf(resolved, domains, settings);
  return refusal
    ? {
        errors: [
          `Custom button '${id}' URL '${address}' is not allowed - ${refusal} is not allowed`,
        ],
        isValid: false,
        types: [
          refusal === "domain" ? "DISALLOWED_DOMAINS" : "DISALLOWED_SCHEME",
        ],
      }
    : passed;
};
