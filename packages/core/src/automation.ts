import { memberOf } from "./forms.js";

export interface Contact {
  email?: string;
  phone?: string;
}

interface ContactField {
  value: string;
  /** True for type=email or type=tel, including prefilled and autofilled values. This flag cannot establish user entry. */
  typed: boolean;
}

interface ContactFields {
  email?: ContactField;
  phone?: ContactField;
}

// Keep the source of each value so a provider never has to rescan the form.
export const readContactFields = (scope: ParentNode) => {
  const fields: ContactFields = {};
  // SAFETY: An input selector finds only inputs. `call` loses that type.
  const inputs = memberOf(scope, "querySelectorAll").call(
    scope,
    "input"
  ) as NodeListOf<HTMLInputElement>;
  for (const input of inputs) {
    if (
      input.matches(":disabled, [readonly], [hidden]") ||
      input.closest("[inert], [hidden]")
    ) {
      continue;
    }
    const { type, autocomplete } = input;
    const token = autocomplete.toLowerCase().split(/\s+/u).at(-1);
    const kind = type === "text" ? token : type;
    if (kind !== "email" && kind !== "tel") {
      continue;
    }
    const key = kind === "email" ? "email" : "phone";
    if (fields[key]) {
      continue;
    }
    const value = input.value.trim();
    if (value) {
      fields[key] = { typed: type !== "text", value };
    }
    if (fields.email && fields.phone) {
      break;
    }
  }
  return fields;
};

export const readContact = (scope: ParentNode): Contact => {
  const { email, phone } = readContactFields(scope);
  const contact: Contact = {};
  if (email) {
    contact.email = email.value;
  }
  if (phone) {
    contact.phone = phone.value;
  }
  return contact;
};

interface Rule {
  trigger: "click" | "submit";
  selector: string;
}

export const observeRules = <T extends Rule>(
  scope: Document | Element,
  rules: readonly T[],
  onMatch: (rule: T) => void
) => {
  const selected = rules.filter(({ selector }) => {
    try {
      memberOf(scope, "querySelector").call(scope, selector);
      return true;
    } catch {
      return false;
    }
  });
  const triggers = new Set(selected.map((rule) => rule.trigger));
  let active = true;
  const handle = (event: Event) => {
    const { target } = event;
    if (!(target instanceof Element)) {
      return;
    }
    for (const rule of selected) {
      if (!active || rule.trigger !== event.type) {
        continue;
      }
      const matched = memberOf(target, "closest").call(target, rule.selector);
      if (matched && memberOf(scope, "contains").call(scope, matched)) {
        try {
          onMatch(rule);
        } catch {
          // A failed callback must leave other rules for this event active.
        }
      }
    }
  };
  for (const type of triggers) {
    memberOf(scope, "addEventListener").call(scope, type, handle, true);
  }
  return () => {
    active = false;
    for (const type of triggers) {
      memberOf(scope, "removeEventListener").call(scope, type, handle, true);
    }
  };
};

const excludedMarkup = "input,textarea,select,script";
const itemValue = (item: Element) => {
  for (const name of ["content", "datetime", "href", "src", "value"]) {
    const attribute = memberOf(item, "getAttribute").call(item, name);
    if (attribute !== null) {
      return attribute;
    }
  }
  if (!memberOf(item, "querySelector").call(item, excludedMarkup)) {
    return memberOf(item, "textContent")?.trim() ?? "";
  }
  // A product label can wrap form controls with private default values.
  const walker = memberOf(item, "ownerDocument").createTreeWalker(
    item,
    NodeFilter.SHOW_TEXT
  );
  let text = "";
  for (let node = walker.nextNode(); node; node = walker.nextNode()) {
    if (!node.parentElement?.closest(excludedMarkup)) {
      text += node.textContent;
    }
  }
  return text.trim();
};

export const readStructuredData = (scope: ParentNode) => {
  const jsonLd: string[] = [];
  for (const script of memberOf(scope, "querySelectorAll").call(
    scope,
    'script[type="application/ld+json"]'
  )) {
    const value = script.textContent?.trim();
    if (!value) {
      continue;
    }
    try {
      JSON.parse(value);
      jsonLd.push(value);
    } catch {
      // Malformed markup must not prevent reading the rest of the page.
    }
  }
  const values = new Map<string, string[]>();
  for (const item of memberOf(scope, "querySelectorAll").call(
    scope,
    "[itemprop]"
  )) {
    if (
      memberOf(item, "matches").call(item, "[itemscope]") ||
      memberOf(item, "closest").call(item, excludedMarkup)
    ) {
      continue;
    }
    const value = itemValue(item);
    if (!value) {
      continue;
    }
    for (const key of memberOf(item, "getAttribute")
      .call(item, "itemprop")
      ?.match(/\S+/gu) ?? []) {
      const list = values.get(key) ?? [];
      list.push(value);
      values.set(key, list);
    }
  }
  return { jsonLd, microdata: Object.fromEntries(values) };
};
