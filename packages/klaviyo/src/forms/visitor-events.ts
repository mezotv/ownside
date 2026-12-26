import { readStorage, writeStorage } from "@ownside/core/storage";
import type { Fields } from "@ownside/core/values";
import { fieldsOf, parseFields } from "@ownside/core/values";

import type { Tracker } from "../tracker.js";
import type { Form } from "./data.js";
import { isMobile } from "./device.js";

const key = "klaviyoFormSubmit";
const kinds = {
  clicked: ["clickedForms", "Form clicked by profile"],
  completed: ["completedForms", "Form completed by profile"],
  submitted: ["submittedForms", "Form submitted by profile"],
  viewed: ["viewedForms", "Form viewed by profile"],
} as const;
export type VisitorEvent = keyof typeof kinds;

const read = () => parseFields(readStorage("sessionStorage", key)) ?? {};

export const relate = ({ id, versionId }: Form): Fields => ({
  form: { data: { id, type: "form" } },
  "form-version": { data: { id: versionId, type: "form-version" } },
});

export const hasHappened = ({ id }: Form, kind: VisitorEvent) =>
  id in fieldsOf(read()[kinds[kind][0]]);

/** Klaviyo reports each of these events once per form and session. */
export const remember = ({ id }: Form, kind: VisitorEvent) => {
  const store = read();
  const [name] = kinds[kind];
  writeStorage(
    "sessionStorage",
    key,
    JSON.stringify({
      ...store,
      [name]: { ...fieldsOf(store[name]), [id]: new Date().toISOString() },
    })
  );
};

/** Forget what the last visitor of a shared device did with the form. */
export const forgetEvents = ({ id }: Form) => {
  const store = read();
  const names = Object.values(kinds).map(([name]) => name);
  writeStorage(
    "sessionStorage",
    key,
    JSON.stringify({
      ...store,
      ...Object.fromEntries(
        names.map((name) => [
          name,
          Object.fromEntries(
            Object.entries(fieldsOf(store[name])).filter(
              ([formId]) => formId !== id
            )
          ),
        ])
      ),
    })
  );
};

const campaigns = [
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
];
export const readCampaign = (): Fields => {
  const query = new URLSearchParams(location.search);
  return Object.fromEntries(
    campaigns
      .filter((name) => query.get(name))
      .map((name) => [name, query.get(name)])
  );
};

const describe = (form: Form, isClient: boolean): Fields => ({
  $is_client_event: isClient,
  device_type: isMobile() ? "mobile" : "desktop",
  form_id: form.id,
  form_version_id: form.versionId,
  page: location.href,
  ...readCampaign(),
});

/** Add an event to the profile. An unknown visitor's event waits for the identity. */
export const trackVisitor = (
  tracker: Tracker,
  form: Form,
  kind: VisitorEvent,
  extra: Fields = {}
) => {
  if (hasHappened(form, kind) || (form.isPreview && kind === "viewed")) {
    return;
  }
  tracker.track(
    kinds[kind][1],
    { ...describe(form, true), ...extra },
    { relationships: relate(form) }
  );
  remember(form, kind);
};

/** The same event as a part of a subscription. */
export const nestEvent = (
  tracker: Tracker,
  form: Form,
  kind: VisitorEvent,
  contact: { email: string | undefined; phone: string | undefined },
  extra: Fields = {}
): Fields => {
  const { email, phone } = contact;
  const token = tracker.identity.exchangeId;
  return {
    attributes: {
      metric: {
        data: {
          attributes: { name: kinds[kind][1], service: "api" },
          type: "metric",
        },
      },
      profile: {
        data: {
          attributes: {
            _kx: token,
            email,
            phone_number: phone,
            properties: {
              $email: email,
              $exchange_id: token,
              $phone_number: phone,
            },
          },
          type: "profile",
        },
      },
      properties: {
        ...describe(form, false),
        ...extra,
        $is_session_activity: true,
        $use_ip: true,
      },
    },
    relationships: relate(form),
    type: "event",
  };
};
