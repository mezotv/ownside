const email =
  /^[\w!#$%&'*+/=?^`{|}~-]+(?::?\.[\w!#$%&'*+/=?^`{|}~-]+)*@(?:[a-z\d](?:[a-z\d-]*[a-z\d])?\.)+[a-z\d](?:[a-z\d-]*[a-z\d])?$/iu;
const phone = /^\+?\(?\d{3}\)?[-\s.]?\d{3}[-\s.]?\d{2,6}$/u;
const dayFirst = /^\d{4}[-/](?:0?[1-9]|1[0-2])[-/](?:0?[1-9]|[12]\d|3[01])$/u;
const named =
  /(?:\b\d{1,2}\D{0,3})?\b(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|june?|july?|aug(?:ust)?|sep(?:tember)?|oct(?:ober)?|(?:nov|dec)(?:ember)?)\D?(?:\d{1,2}\D?)?\D?(?:19[7-9]\d|20\d{2}|\d{2})/iu;

type Field = "db" | "em" | "fn" | "ge" | "ln" | "ph";
type Input = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;

const birthDate = (text: string) => {
  const value = text.replace("/", "-");
  if (dayFirst.test(text)) {
    return value.split("-").toReversed().join("");
  }
  return named.test(text) ? value : undefined;
};
/** The attributes that can tell that an input holds a name, most specific first. */
const holdsName = (input: Input) => {
  const label = input.getAttribute("name") ?? input.getAttribute("id") ?? "";
  const hint = input.getAttribute("placeholder") ?? "";
  return `${label} ${hint}`.toLowerCase().includes("name");
};
const mayHoldName = (input: Input) => {
  const [label, id, hint] = ["name", "id", "placeholder"].map((name) =>
    input.getAttribute(name)
  );
  const other = [
    label === null && id === null && hint === null
      ? input.getAttribute("class")
      : null,
    label === null && id === null ? input.dataset.fieldtype : null,
    input.dataset.valRequired,
  ];
  return (
    holdsName(input) ||
    label?.toLowerCase().includes("cust") ||
    other.some((text) => text?.toLowerCase().includes("name"))
  );
};
const isInput = (target: EventTarget | null): target is Input =>
  target !== null && "value" in target && "getAttribute" in target;

/** Read contact details from inputs that change inside one part of the page. */
export const observeContacts = (
  signal: AbortSignal,
  scope: Node,
  record: (field: Field, value: string) => void
) => {
  const known = new Map<Field, string>();
  const name = (value: string) => {
    // The first name input gives the given name. Every later one gives a family name.
    const words = value.split(" ");
    if (known.has("fn")) {
      known.set("ln", words.at(-1) ?? "");
    } else {
      known.set("fn", words[0] ?? "");
    }
  };
  const byType = (input: Input, type: string | null, value: string) => {
    if (type === "text" && !phone.test(value.replaceAll(" ", ""))) {
      if (email.test(value)) {
        return;
      }
      const born = birthDate(value);
      if (value && mayHoldName(input)) {
        name(value);
      } else if (born) {
        known.set("db", born);
      }
    } else if (type === "radio" || type === "checkbox") {
      const choice = value.toLowerCase();
      if ("checked" in input && input.checked && /^[mf]$/u.test(value)) {
        known.set("ge", value);
      } else if (choice === "female" || choice === "male") {
        known.set("ge", choice.charAt(0));
      }
    } else if (type === "date") {
      const born = birthDate(value);
      if (born) {
        known.set("db", born);
      }
    }
  };
  document.addEventListener(
    "change",
    ({ target }) => {
      if (!isInput(target) || !scope.contains(target)) {
        return;
      }
      const { value } = target;
      const type = target.getAttribute("type");
      if (type === "password" || type === "hidden") {
        return;
      }
      byType(target, type, value);
      if (phone.test(value.replaceAll(" ", ""))) {
        known.set(
          "ph",
          value.replaceAll(/[-\s]+/gu, "").replace(/^\+?0{0,2}/u, "")
        );
      }
      if (email.test(value)) {
        known.set("em", value.toLowerCase());
      }
      if (value && holdsName(target)) {
        name(value);
      }
      for (const [field, text] of known) {
        if (text) {
          record(field, text);
        }
      }
    },
    { signal }
  );
};
