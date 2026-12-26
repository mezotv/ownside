import { later } from "@ownside/core/client";
import { parseFields, textOf } from "@ownside/core/values";

import {
  describe,
  formRecords,
  frameDocument,
  isPrivate,
  observeForms,
  serializeForm,
} from "./form-page.js";
import type { Field, FormRecord } from "./form-page.js";
import type { SendForm } from "./forms.js";
import type { FormOptions, FormProvider } from "./types.js";

interface ProviderForm {
  context?: string;
  /** How a field name is matched: at its start, or completely. */
  field: (name: string) => string;
  fields: Record<string, string>;
  form: string;
  frame?: string;
  frameForm?: string;
}
const providers: Record<FormProvider, ProviderForm> = {
  HUBSPOT: {
    context: 'input[name="hs_context"]',
    field: (name) => `.hs-input[name^="${name}"]`,
    fields: {
      "LEGAL_CONSENT.subscription": "gdpr_consent",
      address: "address_1",
      city: "city",
      company: "organization",
      country: "country",
      email: "email",
      firstname: "first_name",
      jobtitle: "title",
      lastname: "last_name",
      phone: "phone_number",
      state: "state",
      zip: "zip_code",
    },
    form: "form[id^=hsForm]",
    frame: ".hs-form-iframe",
    frameForm: "form[id^=hsForm]",
  },
  MAILCHIMP: {
    field: (name) => `[name^="${name}"]`,
    fields: {
      "ADDRESS[addr1]": "address_1",
      "ADDRESS[addr2]": "address_2",
      "ADDRESS[city]": "city",
      "ADDRESS[country]": "country",
      "ADDRESS[state]": "state",
      "ADDRESS[zip]": "zip_code",
      EMAIL: "email",
      FNAME: "first_name",
      LNAME: "last_name",
      PHONE: "phone_number",
      gdpr: "gdpr_consent",
    },
    form: 'form[id^="mc-embedded-subscribe-form"],form[id^="mailchimp-signup-subscribe-block-"]',
    frame: "div.mc-modal iframe",
    frameForm: "form",
  },
  MARKETO: {
    field: (name) => `[name="${name}"]`,
    fields: {
      Address: "address_1",
      City: "city",
      Company: "organization",
      Country: "country",
      Email: "email",
      FirstName: "first_name",
      LastName: "last_name",
      Phone: "phone_number",
      PostalCode: "zip_code",
      State: "state",
      Title: "title",
    },
    form: "form[id^=mktoForm_]",
  },
};
const order: FormProvider[] = ["HUBSPOT", "MAILCHIMP", "MARKETO"];
const attempts = 10;
const interval = 500;

/** What a field holds. Providers add suffixes to names, so their start is enough. */
const kindOf = ({ fields }: ProviderForm, name: string) =>
  fields[name] ??
  Object.entries(fields).find(
    ([known]) =>
      known.startsWith(name.slice(0, 24)) || known.startsWith(name.slice(0, 4))
  )?.[1];

/** HubSpot forms can state that contact is a legitimate interest. */
const hasLegitimateInterest = (
  form: HTMLFormElement,
  { context }: ProviderForm
) => {
  const element = context
    ? form.querySelector<HTMLInputElement>(context)
    : null;
  const options = parseFields(element?.value)?.legalConsentOptions;
  return parseFields(textOf(options))?.isLegitimateInterest === true;
};

const valueOf = (field: Field) => {
  if ("selectedIndex" in field) {
    return field.options[field.selectedIndex]?.value;
  }
  if (field.type === "checkbox" && "checked" in field) {
    return field.checked;
  }
  return field.tagName.toLowerCase() === "button"
    ? field.value || field.textContent
    : field.value;
};
const authorize = ({ data, kind }: FormRecord) => {
  for (const values of [data, kind]) {
    for (const [name, value] of values) {
      values.set(name, { ...value, auth: 1 });
    }
  }
};

interface FoundForm {
  definition: ProviderForm;
  fields: Set<string>;
  form: Element;
  provider: FormProvider;
  view?: Document;
}
const locate = (
  scope: Element,
  provider: FormProvider
): FoundForm | undefined => {
  const definition = providers[provider];
  const { form: selector, frame, frameForm } = definition;
  const view = frame ? frameDocument(scope.querySelector(frame)) : null;
  const inner = frameForm && view?.body?.querySelector(frameForm);
  const form = inner || scope.querySelector(selector);
  if (!form) {
    return;
  }
  const names = Object.keys(definition.fields).map(definition.field);
  const fields = new Set(
    Array.from(form.querySelectorAll(names.join(",")), (field) =>
      describe(field, true)
    )
  );
  return {
    definition,
    fields,
    form,
    provider,
    ...(view && inner && { view }),
  };
};

/** Read HubSpot, Mailchimp and Marketo forms. They may appear after the page has loaded. */
export const observeProviderForms = (
  signal: AbortSignal,
  scope: Element,
  allowed: NonNullable<FormOptions["providers"]>,
  send: SendForm
) => {
  const record = formRecords();
  const attached = new Set<FormProvider>();
  let forms: FoundForm[] = [];
  const matching = (form: HTMLFormElement) =>
    forms.find(
      ({ definition }) =>
        form.matches(definition.form) ||
        (definition.frameForm && form.matches(definition.frameForm))
    );
  const changed = (field: Field) => {
    const { form } = field;
    const found = form && matching(form);
    const name = describe(field, true);
    if (!found || isPrivate(field) || !found.fields.has(name)) {
      return;
    }
    const { contact, data, kind } = record(describe(form, true));
    const type = kindOf(found.definition, field.name);
    const val = valueOf(field);
    if (val && type) {
      data.set(name, { auth: null, val });
      kind.set(type, { auth: null, val });
      if (type === "email") {
        contact.set(name, name);
      }
    } else {
      data.delete(name);
      if (type) {
        kind.delete(type);
      }
      if (type === "email") {
        contact.delete(name);
      }
    }
  };
  const clicked = (target: Element) => {
    const form = target.closest("form");
    const found = form && matching(form);
    if (!found || target !== form.querySelector("[type=submit]")) {
      return;
    }
    const name = describe(form, true);
    const state = record(name);
    if (state.data.size === 0) {
      return;
    }
    const permitted =
      allowed[found.provider]?.marketingConsent ||
      hasLegitimateInterest(form, found.definition) ||
      state.kind.get("gdpr_consent")?.val;
    if (permitted) {
      authorize(state);
    }
    const email = state.kind.get("email");
    send({
      ...(email?.auth && { email: String(email.val) }),
      json: serializeForm(name, state, permitted ? undefined : []),
      provider: found.provider,
    });
  };
  const listeners = { changed, clicked };
  const attach = (attempt: number) => {
    forms = order
      .filter((provider) => allowed[provider])
      .flatMap((provider) => locate(scope, provider) ?? []);
    if (forms.length === 0) {
      if (attempt < attempts) {
        later(signal, interval, () => attach(attempt + 1));
      }
      return;
    }
    for (const { provider, view } of forms) {
      if (view && !attached.has(provider)) {
        attached.add(provider);
        observeForms(signal, view, listeners);
      }
    }
    observeForms(signal, scope, listeners);
  };
  attach(0);
};
