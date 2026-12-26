import type { Value } from "@ownside/core/values";
import { isText } from "@ownside/core/values";
import {
  declarationEnd,
  holdsData,
  splitDeclarations,
} from "@ownside/replay/declarations";
import { frameAddress } from "@ownside/replay/frame-address";

import type { Site } from "./settings.js";

const emails = /[^@\s]+@[^@\s]+\.[^@\s]+/gu;
const digits = /\p{Nd}+/gu;
const longNumbers = /(?:[+(]{0,2}\p{Nd}[-_ ()/]{0,4}){9,}/gu;
const addresses = /(?:\d{1,3}\.){3}\d{1,3}|(?:[A-F0-9]{1,4}:){7}[A-F0-9]{1,4}/u;
const embedded =
  /^\s*data:(?:image\/[a-z]+|application\/octet-stream);base64,[A-Za-z0-9+/=]+\s*$/u;
const longestText = 2083;

const has = (pattern: RegExp, text: string) => text.search(pattern) !== -1;

/**
 * Names and IDs of fields that hold personal data or secrets. Hotjar compares them
 * without spaces, hyphens and underscores.
 */
const riskyNames = new Set(
  [
    "address address1 address2 addressline1 addressline2 cell cellphone dateofbirth dob",
    "email familyname firstname fullname lastname mobile name phone postalcode postcode",
    "surname tel telephone username zip zipcode nationalinsurancenumber nin ppsn security",
    "securitynum socialsec socialsecuritynumber socsec ssn adgangskode authpw contrasena",
    "contrasenya contraseña contrasinal cyfrinair fjalëkalim focalfaire geslo hasło heslo",
    "jelszó kennwort kωδικός kωδικόςπρόσβασης lozinka lykilorð lösenord motdepasse parakalw",
    "parola paroladordine parole parool pasahitza pass passord password passwort pw pwd",
    "pword pwrd salasana sapwd senha sifre slaptažodis userpw userpwd wachtwoord лозинка",
    "парола пароль פּאַראָל كلمهالسر पासवर्ड パスワード 密码 密碼 암호 cc cccsc cccvc cccvv",
    "ccexp ccexpiry ccexpmonth ccexpyear ccname ccnum ccnumber cctype creditcard csc cvc",
    "cvv exp accountnum accountnumber bic iban ibanaccountnum ibanaccountnumber pin pinno",
    "pinnum secq secret secretq secretquestion securityq securityquestion sortcode swift",
  ].flatMap((line) => line.split(" "))
);

/** Attributes that can show what a visitor or a site wrote. */
const textAttributes = new Map([
  ["DIV", ["title"]],
  ["IMG", ["alt"]],
  ["INPUT", ["value", "placeholder"]],
  ["OPTGROUP", ["label"]],
  ["OPTION", ["label", "value"]],
  ["P", ["title"]],
  ["PROGRESS", ["value"]],
  ["SOURCE", ["alt"]],
  ["SPAN", ["title"]],
  ["TEXTAREA", ["value", "placeholder"]],
  ["VIDEO", ["alt"]],
]);
/** Attributes that show or speak a text on any element. */
const spokenAttributes = new Set([
  "alt",
  "aria-description",
  "aria-label",
  "aria-placeholder",
  "aria-roledescription",
  "aria-valuetext",
  "label",
  "placeholder",
  "summary",
  "title",
  "value",
]);
/**
 * The source of a frame holds a whole document, which no rule can mask. Event handlers such as
 * `onclick` hold page code, like the text of scripts.
 */
export const isOmitted = (element: Element, name: string) =>
  /^on[a-z]/iu.test(name) ||
  (element.tagName === "IFRAME" && name === "srcdoc");
const media = new Set(["IMG", "SOURCE", "VIDEO"]);
const mediaAttributes = new Set(["src", "srcset", "style"]);

const stars = (length: number, mask = "*") => mask.repeat(length);
const jitter = () => (Math.random() < 0.5 ? -1 : 1);

/** Replace every word with stars. The length is off by one so that it reveals less. */
export const maskWords = (text: string) =>
  text
    ? text.replaceAll(/\S+/gu, (word) =>
        stars(Math.max(1, word.length + jitter()))
      )
    : stars(16 + jitter());

/** Mask the value of a form field in a form that its type accepts. */
export const maskField = (type: string, text: string) => {
  switch (type) {
    case "password": {
      return stars(16);
    }
    case "number": {
      return stars(16, "1");
    }
    case "date": {
      return "1979-01-01";
    }
    case "datetime":
    case "datetime-local": {
      return "1979-01-01T00:00";
    }
    case "time": {
      return "00:00";
    }
    case "month": {
      return "1979-01";
    }
    case "week": {
      return "1979-W1";
    }
    default: {
      return maskWords(text);
    }
  }
};

/** The parent element. A shadow root continues at its host. */
export const parentOf = (node: Node): Node | null => {
  const parent = node.parentNode;
  return parent instanceof ShadowRoot ? parent.host : parent;
};

/** Showing what was typed turns such a field into a plain one, which stays as private. */
const secretFields = new WeakSet<Element>();
/** Remember a field that hid what was typed, given one of the types it had. */
export const noteType = (element: Element, type: string | null) => {
  if (type?.toLowerCase() === "password") {
    secretFields.add(element);
  }
};

const isEditable = (element: Element) =>
  /^(?:|true|plaintext-only)$/iu.test(
    element.getAttribute("contenteditable")?.trim() ?? "false"
  );

const marked = (element: Element, name: string) =>
  element.matches(`[${name}],[class*="${name}"]`);
const suppressedByPage = (start: Node | null) => {
  for (let node = start; node; node = parentOf(node)) {
    if (
      node instanceof Element &&
      (marked(node, "data-hj-suppress") || node.matches("[data-hj-masked]"))
    ) {
      return true;
    }
  }
  return false;
};

const isStyle = (node: Node | null) =>
  node instanceof Element && /^style$/iu.test(node.tagName);
/** Recordings show that a page has scripts, but not what is in them. */
export const isCode = (element: Element) =>
  /^(?:noscript|script)$/iu.test(element.tagName);
const isInCode = (node: Node) => {
  for (let parent = parentOf(node); parent; parent = parentOf(parent)) {
    if (parent instanceof Element && isCode(parent)) {
      return true;
    }
  }
  return false;
};
const allowedMeta = /default-style|content-type|refresh/u;
const isMetaVisible = (element: Element, name: string, value: string) => {
  const directive = element.getAttribute("http-equiv");
  const known = directive !== null && allowedMeta.test(directive);
  switch (name) {
    case "charset": {
      return true;
    }
    case "content": {
      return element.getAttribute("name") === "viewport" || known;
    }
    case "http-equiv": {
      return !directive || known;
    }
    case "name": {
      return value === "viewport";
    }
    default: {
      return false;
    }
  }
};
const holdsText = (element: Element, name: string, value: string) => {
  if (element.tagName === "META") {
    return !isMetaVisible(element, name, value);
  }
  if (element.tagName === "A") {
    return name === "href" && !value.startsWith("data:");
  }
  return textAttributes.get(element.tagName)?.includes(name) ?? false;
};

const isRiskyField = (field: HTMLInputElement | HTMLTextAreaElement) => {
  const text = field.value || (field.textContent ?? "");
  return (
    (field instanceof HTMLInputElement &&
      /^(?:email|hidden|password)$/u.test(field.type)) ||
    [field.name, field.id].some((name) =>
      riskyNames.has(name.replaceAll(/[\s_-]+/gu, "").toLocaleLowerCase())
    ) ||
    secretFields.has(field) ||
    has(longNumbers, text) ||
    has(emails, text)
  );
};

/** Remove what shows a picture behind an element, and every embedded picture. */
const withoutPictures = (style: string) => {
  const start = /\s?background(?=[^;])/giu;
  let kept = "";
  let at = 0;
  for (let found = start.exec(style); found; found = start.exec(style)) {
    kept += style.slice(at, found.index);
    at = declarationEnd(style, start.lastIndex);
    at += /\s/u.test(style.charAt(at)) ? 1 : 0;
    start.lastIndex = at;
  }
  return splitDeclarations(kept + style.slice(at))
    .filter((rule) => !holdsData(rule))
    .join("");
};

/** What a viewer shows in the place of a hidden image. */
export interface HiddenMedia {
  meta: { style: { height?: string; width?: string } };
  src: string;
  style?: string;
}
export type AttributeValue = string | HiddenMedia | null;
const hiddenMedia = (element: Element): HiddenMedia => {
  const size: HiddenMedia["meta"]["style"] = {};
  const { height, width } =
    element instanceof HTMLElement ? element.style : { height: "", width: "" };
  const box =
    element instanceof HTMLElement
      ? { height: element.offsetHeight, width: element.offsetWidth }
      : { height: 0, width: 0 };
  if (!width) {
    size.width = `${box.width}px`;
  }
  if (!height) {
    size.height = `${box.height}px`;
  }
  const hidden: HiddenMedia = { meta: { style: size }, src: "" };
  const style = withoutPictures(element.getAttribute("style") ?? "");
  if (style) {
    hidden.style = style;
  }
  return hidden;
};

/** Decide what a recording may show. `pageHidden` tells whether the whole page is private. */
export const createPrivacy = (site: Site, pageHidden: () => boolean) => {
  const hideAll = () => site.suppressAll || pageHidden();

  const sensitive = (text: string) =>
    has(site.anonymizeDigits ? digits : longNumbers, text) ||
    (site.anonymizeEmails && has(emails, text));

  /** Mask only the parts of a text that look personal. */
  const maskParts = (text: string) => {
    let result = text.slice(0, longestText);
    if (site.anonymizeEmails) {
      result = result.replaceAll(emails, maskWords);
    }
    if (site.anonymizeDigits) {
      result = result.replaceAll(digits, maskWords);
    }
    return result.replaceAll(longNumbers, (number) =>
      number.replaceAll(digits, maskWords)
    );
  };

  const isAllowed = (element: Element) =>
    site.captureKeystrokes &&
    (marked(element, "data-hj-allow") || marked(element, "data-hj-whitelist"));

  /** Text in an element that visitors can edit is private like the value of a field. */
  const hidesWritten = (start: Element) => {
    let allowed = false;
    let isWritten = start.ownerDocument?.designMode === "on";
    let root: Element = start;
    for (let node: Node | null = start; node; node = parentOf(node)) {
      if (node instanceof Element) {
        allowed ||= isAllowed(node);
        if (isEditable(node)) {
          isWritten = true;
          root = node;
        }
      }
    }
    const text = isWritten && allowed ? (root.textContent ?? "") : "";
    return (
      isWritten && (!allowed || has(longNumbers, text) || has(emails, text))
    );
  };

  const isHidden = (node: Node | null, attribute?: string) => {
    if (!(node instanceof Element)) {
      return false;
    }
    if (node instanceof HTMLInputElement) {
      noteType(node, node.type);
    }
    if (hideAll()) {
      return true;
    }
    if (site.suppressText) {
      const isMedia =
        media.has(node.tagName) &&
        attribute !== undefined &&
        mediaAttributes.has(attribute);
      return !isMedia || suppressedByPage(node);
    }
    const isField =
      node instanceof HTMLTextAreaElement ||
      (node instanceof HTMLInputElement &&
        !/^(?:button|reset|submit)$/u.test(node.type));
    if (suppressedByPage(node)) {
      return true;
    }
    return isField
      ? !isAllowed(node) || isRiskyField(node)
      : hidesWritten(node);
  };

  /** Unlike the text of a field, a choice is only private inside what the page or site hides. */
  const hidesChoice = (element: Element) =>
    hideAll() || site.suppressText || suppressedByPage(element);

  /** Read one attribute. `inherited` hides it because an ancestor is hidden. */
  const attribute = (
    element: Element,
    name: string,
    written: string,
    inherited: boolean
  ) => {
    const value = frameAddress(element, name, written);
    if (media.has(element.tagName) && mediaAttributes.has(name)) {
      return isHidden(element, name)
        ? {
            hidden: true,
            name: "data-hj-suppressed",
            value: hiddenMedia(element),
          }
        : { hidden: false, name, value };
    }
    let hidden = inherited;
    let shown = value;
    if (!embedded.test(value) && holdsText(element, name, value)) {
      hidden ||= isHidden(element);
      if (hidden || element.tagName === "META") {
        shown = maskWords(value);
      } else if (sensitive(value)) {
        shown = maskParts(value);
      }
    } else if (spokenAttributes.has(name) && value !== "") {
      // The label of a field is not private like its value. Children do not inherit this.
      const parent = parentOf(element);
      if (
        inherited ||
        hidesChoice(element) ||
        (parent instanceof Element && hidesWritten(parent))
      ) {
        shown = maskWords(value);
      } else if (sensitive(value)) {
        shown = maskParts(value);
      }
    }
    return { hidden, name, value: shown };
  };

  /** The text of an element without the parts that the page or the site hides. */
  const visibleText = (node: Node): string => {
    if (!(node instanceof Element)) {
      return node instanceof Text && !isHidden(parentOf(node))
        ? (node.textContent ?? "")
        : "";
    }
    return isCode(node)
      ? ""
      : Array.from(node.childNodes, visibleText).join("");
  };

  return {
    attribute,
    /** Read all attributes and tell whether the children inherit the suppression. */
    attributes(element: Element, inherited: boolean) {
      let hidden = inherited;
      const values: Record<string, AttributeValue> = {};
      for (const { name, value } of element.attributes) {
        if (name === "type") {
          noteType(element, value);
        }
        if (name !== "data-hj-suppressed" && !isOmitted(element, name)) {
          const result = attribute(element, name, value, inherited);
          values[result.name] = result.value;
          hidden ||= result.hidden;
        }
      }
      return { hidden, values };
    },
    /** What a click may tell about the text of its target. */
    clickedText(target: Element) {
      const content = isInCode(target) ? "" : visibleText(target);
      if (embedded.test(content) || !sensitive(content)) {
        return content;
      }
      const masked = maskParts(content);
      return /[^* ]/u.test(masked) ? masked : "";
    },
    hidesChoice,
    isHidden: (node: Node | null) => isHidden(node),
    /** Error messages always lose long numbers, and email addresses if the site asks. */
    message: (text: string) =>
      (site.anonymizeEmails
        ? text.replaceAll(emails, maskWords)
        : text
      ).replaceAll(longNumbers, maskWords),
    /** Leave out tags that look like personal data. */
    safeTags: (tags: readonly Value[]) =>
      tags
        .filter((tag) => isText(tag))
        .filter(
          (tag) =>
            tag &&
            !has(longNumbers, tag) &&
            !has(emails, tag) &&
            !addresses.test(tag)
        ),
    text(node: Node, inherited: boolean): string {
      if (isInCode(node)) {
        return "";
      }
      const parent = parentOf(node);
      const content = node.textContent ?? "";
      const full = inherited || isHidden(parent);
      const masked =
        content !== "" &&
        !isStyle(parent) &&
        !embedded.test(content) &&
        (full || sensitive(content));
      if (!masked) {
        return content;
      }
      return full || parent instanceof HTMLTextAreaElement
        ? maskWords(content)
        : maskParts(content);
    },
  };
};
export type Privacy = ReturnType<typeof createPrivacy>;
