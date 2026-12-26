import { memberOf } from "@ownside/core/forms";

import { hintsOf, isSensitive } from "./form-hints.js";

export interface AutomaticContacts {
  /** Names, country and postcode in form fields. */
  address?: boolean;
  email?: boolean;
  /** Leave out fields inside elements that match these selectors. */
  exclude?: readonly string[];
  phone?: boolean;
  /** The part of the page to read. Defaults to the whole body. */
  scope?: string;
}

export type ContactKind = "co" | "em" | "fn" | "ln" | "pc" | "pn";
type FieldKind = ContactKind | "name";
/** Why Google treats a contact with care: found by its label, or not a visitor. */
export const reasons = { guessed: 31, published: 32 } as const;
export interface FoundContact {
  kind: ContactKind;
  reason?: number;
  selector: string;
  tag: string;
  text: string;
}
interface Candidate {
  element: Element;
  kind: FieldKind;
  reason?: number;
  text: string;
}

const elementLimit = 10_000;
const selectorLimit = 70;
const skipped = "script,style,img,svg,path,br,noscript,textarea";
const readableTypes = new Set([
  "email",
  "hidden",
  "number",
  "search",
  "select-one",
  "tel",
  "text",
]);
// Without the lookbehind, a long word is read again from each of its characters.
const emailPattern =
  /(?<![A-Z0-9._%+-])[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/iu;
const impersonal = /support|noreply/iu;

const phoneOf = (value: string) => {
  const text = value
    .replaceAll(/\s+/gu, "")
    .replaceAll(/(?<digits>\d{2,})\./gu, "$<digits>")
    .replaceAll("-", "")
    .replaceAll(/\((?<digits>\d+)\)/gu, "$<digits>");
  const phone = text.startsWith("+") ? text : `+${text}`;
  return /^\+\d{10,15}$/u.test(phone) ? phone : undefined;
};
/** Some forms ask for the parts of a phone number in fields of their own. */
const partOf = (value: string) => {
  const text = value.replaceAll(/[\s-]/gu, "");
  return /^\d{3,4}$/u.test(text) ? text : undefined;
};
// ASCII letters and everything from U+0100, but not the letters in between.
const wordsOf = (value: string) =>
  /^[A-Za-z.\-\s\u{100}-\u{10FFFF}]+$/u.test(value)
    ? value.trim().toLowerCase()
    : undefined;
const postcodes =
  /^(?:[A-Z]{1,2}\d[A-Z\d]?[ -]?\d[A-Z]{2}|[A-Z]\d[A-Z][ -]?\d[A-Z]\d|\d{4} ?[A-Z]{2}|[A-Z]\d{4}[A-Z]{3}|\d{5}-\d{3,4}|\d{4}-\d{3}|\d{3}-\d{4}|\d{2}-\d{3}|\d{3} \d{2}|\d{4,7})$/iu;
const postcodeOf = (value: string) => {
  const text = value.trim();
  return postcodes.test(text)
    ? text.toLowerCase().replaceAll(/[- ]/gu, "")
    : undefined;
};

interface FieldRule {
  autocomplete: readonly string[];
  hint: RegExp;
  kind: FieldKind;
  read: (value: string) => string | undefined;
}
const phoneRule: FieldRule = {
  autocomplete: ["tel", "tel-national", "tel-local"],
  hint: /phone|mobile|contact.?number|telefonnummer|tel[eé]fono|telfixe|telefone|telemovel|telepon|ponsel|(?:^|[-_])tel[-_]?\d*(?:\[.*\])*$|(?:\b|_)telefon(?:\b|_)|(?:nomor|no\.?).?(?:hp|handphone)|電話|电话|手机号|телефон|(?:전화|핸드폰|휴대폰|휴대전화)(?:.?번호)?|मोबाइल|മൊബൈല്\u{200D}/iu,
  kind: "pn",
  read: (value) => partOf(value) ?? phoneOf(value),
};
const addressRules: FieldRule[] = [
  {
    autocomplete: ["given-name", "cc-given-name"],
    hint: /first.*name|initials|fname|first$|given.*name|vorname|nombre|forename|pr[eé]nom|nome|nama depan|(?:\b|_)(?:isim|ad[iı]?|ad[iı]n[iı]z)(?:\b|_)|名|имя|이름|नाम|نام|പേര്/iu,
    kind: "fn",
    read: wordsOf,
  },
  {
    autocomplete: ["family-name", "cc-family-name"],
    hint: /last.*name|lname|surname(?!\d)|last$|secondname|family.*name|nachname|apell?idos?|famille|^nom(?![a-z])|cognome|surename|sobrenome|nama belakang|(?:\b|_)(?:soyisim|soyad[iı]?|soyad[iı]n[iı]z)(?:\b|_)|姓|фамилия|उपनाम|نام.*خانوادگی|മറുപേര്/iu,
    kind: "ln",
    read: wordsOf,
  },
  {
    autocomplete: ["country", "country-name"],
    hint: /country|countries|pa[ií]s|(?:\b|_)land(?:\b|_)(?!.*mark)|(?:\b|_)(?:ülke|ulke|ulce)(?:\b|_)|negara|(?:^|[^入出(|)])国|国家|국가|나라|کشور/iu,
    kind: "co",
    read: wordsOf,
  },
  {
    autocomplete: ["postal-code"],
    hint: /(?:^|[^.])zip|postal|post.*code|pcode|pin.?code|postleitzahl|\b(?:cp|cdp|cap|cep)\b|codigo|codpos|(?:\b|_)posta kodu(?:\b|_)|kode.?pos|郵便番号|邮政编码|邮编|郵遞區號|почтовый.?индекс|우편.?번호|पिन.?कोड|പിന്\u{200D}കോഡ്/iu,
    kind: "pc",
    read: postcodeOf,
  },
  {
    autocomplete: ["name", "cc-name"],
    hint: /^name|(?:full|your|customer|bill|ship).?name|name.*first.*last|firstandlastname|contact.?(?:name|person)|nombre.*y.*apellidos|^nom(?![a-z])|^nome|(?:\b|_)ad[iı]? soyad[iı]?(?:\b|_)|nama.?(?:lengkap|penerima|kamu)|お名前|氏名|姓\s*名|성명|контактное.?лицо|نام.*نام.*خانوادگی/iu,
    kind: "name",
    read: wordsOf,
  },
];

type Field = HTMLInputElement | HTMLSelectElement;
const isField = (element: Element): element is Field =>
  element instanceof HTMLInputElement || element instanceof HTMLSelectElement;

const textIn = (element: Element) => {
  if (element instanceof HTMLInputElement) {
    return readableTypes.has(element.type) ? element.value : "";
  }
  return element.textContent ?? "";
};

const positionIn = (element: Element, parent: Element) =>
  [...parent.children].indexOf(element) + 1;

/** A selector for diagnosis. It uses IDs, class names and positions, never text. */
export const selectorOf = (element: Element): string => {
  if (element === document.body) {
    return "body";
  }
  if (element.id) {
    return `#${element.id}`;
  }
  const parent = element.parentElement;
  if (!parent) {
    return element.tagName.toLowerCase();
  }
  const classes = [...element.classList].map((name) => `.${CSS.escape(name)}`);
  return `${selectorOf(parent)}>${classes.join("")}:nth-child(${positionIn(element, parent)})`;
};

const isLeaf = (element: Element) =>
  [...element.children].every((child) => child.tagName === "BR");

const isVisible = (element: Element) =>
  element.getClientRects().length > 0 &&
  element.checkVisibility({ opacityProperty: true, visibilityProperty: true });

const isExcluded = (element: Element, exclude: readonly string[]) =>
  exclude.some((selector) => {
    try {
      return memberOf(element, "closest").call(element, selector) !== null;
    } catch {
      return false;
    }
  });

const siteHost = () => location.hostname.replace(/^www\./u, "").toLowerCase();
/** Whether one host is the other, or a domain above it. */
const covers = (host: string, domain: string) =>
  domain.includes(".") && (host === domain || host.endsWith(`.${domain}`));

const emailIn = (element: Element): Candidate[] => {
  const text = emailPattern.exec(textIn(element))?.[0];
  if (!text || text.toLowerCase().includes(siteHost())) {
    return [];
  }
  const domain = text.slice(text.indexOf("@") + 1).toLowerCase();
  const published =
    impersonal.test(text) ||
    (element.tagName !== "INPUT" && element.closest("footer") !== null) ||
    covers(siteHost(), domain) ||
    covers(domain, siteHost());
  return [
    {
      element,
      kind: "em",
      text,
      ...(published && { reason: reasons.published }),
    },
  ];
};

/** What the field holds. A menu can also show its choice in words. */
const valuesOf = (field: Field) => [
  field.value.trim(),
  ...(field instanceof HTMLSelectElement
    ? [...field.selectedOptions].map((option) => option.text.trim())
    : []),
];

const readField = (
  field: Field,
  rules: readonly FieldRule[]
): Candidate | undefined => {
  if (!field.value || !readableTypes.has(field.type)) {
    return;
  }
  const contact = (
    { kind, read }: FieldRule,
    values: readonly string[]
  ): Candidate | undefined => {
    const text = values.map((value) => read(value)).find(Boolean);
    return text
      ? { element: field, kind, reason: reasons.guessed, text }
      : undefined;
  };
  // Browsers know the purpose of a field that names it. Otherwise its labels tell.
  const named = (field.getAttribute("autocomplete") ?? "")
    .split(" ")
    .flatMap((name) => rules.filter((rule) => rule.autocomplete.includes(name)))
    .map((rule) => contact(rule, [field.value]))
    .find((found) => found !== undefined);
  if (named) {
    return named;
  }
  let best: Candidate | undefined;
  let share = 0;
  for (const hint of hintsOf(field)) {
    const text = hint.trim();
    for (const rule of rules) {
      const match = rule.hint.exec(text)?.[0] ?? "";
      const found = match ? contact(rule, valuesOf(field)) : undefined;
      if (found) {
        const portion = match.length / text.length;
        best = portion > share ? found : best;
        share = Math.max(share, portion);
        break;
      }
    }
  }
  return best;
};

/** Join the parts of a phone number, and drop parts that stand alone. */
const joinPhones = (found: readonly Candidate[]) => {
  const isPart = ({ kind, text }: Candidate) =>
    kind === "pn" && text.length <= 4;
  return found.flatMap((candidate, index) => {
    if (!isPart(candidate)) {
      return [candidate];
    }
    const parts = found.slice(index, index + 3);
    const { parentElement } = candidate.element;
    const together = parts.every(
      (part) => isPart(part) && part.element.parentElement === parentElement
    );
    const text = together
      ? phoneOf(parts.map((part) => part.text).join(""))
      : undefined;
    return text ? [{ ...candidate, text }] : [];
  });
};

/** Use a full name when the form has no fields for its parts. */
const splitNames = (found: readonly Candidate[]) => {
  const known = found.some(({ kind }) => kind === "fn" || kind === "ln");
  return found.flatMap((candidate): Candidate[] => {
    if (candidate.kind !== "name") {
      return [candidate];
    }
    const [first = "", ...rest] = candidate.text.split(" ");
    return known || rest.length === 0
      ? []
      : [
          { ...candidate, kind: "fn", text: first },
          { ...candidate, kind: "ln", text: rest.join(" ") },
        ];
  });
};

// Prefer personal addresses in visible form fields, as long as one remains.
const chooseEmail = (found: readonly Candidate[]) => {
  const preferences = [
    ({ text }: Candidate) => !impersonal.test(text),
    ({ element }: Candidate) => element.tagName === "INPUT",
    ({ element }: Candidate) => isVisible(element),
  ];
  let candidates = found.filter(({ kind }) => kind === "em");
  for (const preferred of preferences) {
    const better = candidates.filter((candidate) => preferred(candidate));
    candidates = better.length > 0 ? better : candidates;
  }
  return candidates[0];
};

const kinds = ["pn", "fn", "ln", "co", "pc"] as const;

/** Look for contact details on the page. Runs only when the site opts in. */
export const findContacts = ({
  address = false,
  email = false,
  exclude = [],
  phone = false,
  scope = "body",
}: AutomaticContacts): FoundContact[] => {
  const root = document.querySelector(scope);
  if (!root) {
    return [];
  }
  const rules = [
    ...(phone ? [phoneRule] : []),
    ...(address ? addressRules : []),
  ];
  const candidates = [root, ...root.querySelectorAll("*")]
    .slice(0, elementLimit)
    .filter(
      (element) =>
        !element.matches(skipped) &&
        (isLeaf(element) || element instanceof HTMLSelectElement) &&
        !isExcluded(element, exclude)
    )
    .flatMap((element) => {
      const emails =
        email &&
        !(element instanceof HTMLSelectElement) &&
        !(isField(element) && isSensitive(element, "em"))
          ? emailIn(element)
          : [];
      if (emails.length > 0 || !isField(element) || rules.length === 0) {
        return emails;
      }
      const found = readField(element, rules);
      return found && !isSensitive(element, found.kind) ? [found] : [];
    });
  const found = splitNames(joinPhones(candidates));
  return [
    chooseEmail(found),
    ...kinds.map((kind) => found.find((candidate) => candidate.kind === kind)),
  ].flatMap((candidate) =>
    candidate && candidate.kind !== "name"
      ? [
          {
            kind: candidate.kind,
            selector: selectorOf(candidate.element).slice(0, selectorLimit),
            tag: candidate.element.tagName,
            text: candidate.text,
            ...(candidate.reason && { reason: candidate.reason }),
          },
        ]
      : []
  );
};
