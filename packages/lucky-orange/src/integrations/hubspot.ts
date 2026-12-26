import {
  fieldsOf,
  isFields,
  isPresent,
  listOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { IntegrationContext } from "./context.js";

const repeatTime = 10_000;
const company = "0-2";
const known = new Map([
  ["company", "company"],
  ["email", "email"],
  ["firstname", "firstname"],
  ["fullname", "name"],
  ["jobtitle", "jobTitle"],
  ["lastname", "lastname"],
  ["name", "name"],
  ["phone", "phone"],
]);
const formEvents = new Set(["onFormSubmit", "onFormSubmitted"]);

interface HubSpotForm {
  getFormFieldValues: () => Promise<Value> | Value;
}
interface Globals extends Window {
  HubSpotFormsV4?: {
    getFormFromEvent: (event: Event) => HubSpotForm | undefined;
  };
}

/** HubSpot passes values as a list of fields or as a record. */
const readValues = (source: Value): Fields => {
  if (!Array.isArray(source)) {
    return Object.fromEntries(
      Object.entries(fieldsOf(source)).map(([name, value]) => [
        name,
        isFields(value) && "value" in value ? value.value : value,
      ])
    );
  }
  const values: Fields = {};
  for (const { name, value } of source.map(fieldsOf)) {
    const key = String(name ?? "");
    const previous = values[key];
    values[key] =
      previous === undefined
        ? value
        : [...(Array.isArray(previous) ? previous : [previous]), value];
  }
  delete values[""];
  return values;
};
const personFrom = (values: Fields, formId: string | undefined) => {
  const person: Fields = {};
  for (const [name, value] of Object.entries(values)) {
    const parts = name.split("/");
    const last = parts.pop()?.toLowerCase() ?? "";
    const key =
      parts.pop() === company && last === "name" ? "company" : known.get(last);
    if (key && isPresent(value) && value !== "") {
      person[key] ??= value;
    }
  }
  const hasPerson = Object.values(person).some(Boolean);
  if (formId) {
    person.hubspotFormId = formId;
  }
  if (person.firstname && !person.name) {
    person.name =
      `${String(person.firstname)} ${String(person.lastname ?? "")}`.trim();
  }
  return hasPerson ? person : undefined;
};
const sorted = (value: Value): Value => {
  if (Array.isArray(value)) {
    return value.map(sorted);
  }
  return isFields(value)
    ? Object.fromEntries(
        Object.keys(value)
          .toSorted()
          .map((name) => [name, sorted(value[name])])
      )
    : value;
};

/** Read the origins that a site names. A mistake must not trust anybody else. */
export const readOrigins = (addresses: readonly string[] = []) =>
  new Set(
    addresses.map((address) => {
      const origin = URL.canParse(address) ? new URL(address).origin : "null";
      if (origin === "null") {
        throw new TypeError(
          "Expected an origin such as https://www.example.com"
        );
      }
      return origin;
    })
  );
const isInside = (source: MessageEventSource | null) => {
  // SAFETY: Only windows send messages to a window without a port.
  let view = source as Window | null;
  while (view && view !== window && view !== view.parent) {
    view = view.parent;
  }
  return view === window;
};
/** HubSpot's script posts to its own page. Frames of other origins need the site's trust. */
const isTrusted = (
  { origin, source }: MessageEvent<Fields>,
  origins: ReadonlySet<string>
) =>
  source === window ||
  (origin !== "null" &&
    (origin === location.origin || origins.has(origin)) &&
    isInside(source));

export interface HubSpotOptions {
  forms: readonly string[] | true | undefined;
  origins: ReadonlySet<string>;
}
interface Submission {
  formId: string | undefined;
  instance: string | undefined;
  values: Fields;
}
const readMessage = (message: Fields): Submission => {
  const data = fieldsOf(message.data);
  const form = fieldsOf(data.form);
  const ids = [
    data.formId,
    data.formGuid,
    form.id,
    form.formId,
    message.formId,
    message.formGuid,
    message.id,
  ];
  const instances = [
    data.instanceId,
    data.formInstanceId,
    message.instanceId,
    message.formInstanceId,
  ];
  return {
    formId: textOf(ids.find(Boolean)),
    instance: textOf(instances.find(Boolean)),
    values: readValues(
      Array.isArray(message.data)
        ? listOf(message.data)
        : (data.submissionValues ?? data.fields)
    ),
  };
};
const readEvent = async (event: CustomEvent<Fields>): Promise<Submission> => {
  const detail = fieldsOf(event.detail);
  const host: Globals = window;
  const given = detail.submissionValues ?? detail.formData ?? detail.fields;
  const values =
    given ??
    (await host.HubSpotFormsV4?.getFormFromEvent(event)?.getFormFieldValues());
  return {
    formId: textOf(detail.formId ?? fieldsOf(detail.form).id),
    instance: textOf(detail.instanceId ?? detail.formInstanceId),
    values: readValues(values),
  };
};

/**
 * Track the submissions of HubSpot forms and identify the visitor with them. The page
 * lists the forms, because their fields contain personal data.
 */
export const linkHubSpot = (
  { about, events, signal, visitor }: IntegrationContext,
  { forms, origins }: HubSpotOptions
) => {
  if (!about.captureFormSubmissions || !forms) {
    return;
  }
  const recent = new Map<string, number>();
  /** HubSpot can announce one submission in several ways. */
  const isRepeated = ({ formId, instance, values }: Submission) => {
    if (!formId) {
      return false;
    }
    const now = Date.now();
    const key = JSON.stringify([formId, instance ?? null, sorted(values)]);
    const previous = recent.get(key);
    for (const [name, time] of recent) {
      if (now - time > repeatTime) {
        recent.delete(name);
      }
    }
    if (previous !== undefined && now - previous <= repeatTime) {
      return true;
    }
    recent.set(key, now);
    return false;
  };
  const submit = (submission: Submission) => {
    const { formId, values } = submission;
    const isAllowed =
      forms === true || (formId !== undefined && forms.includes(formId));
    if (!isAllowed || isRepeated(submission)) {
      return;
    }
    const person = personFrom(values, formId);
    if (person) {
      void visitor.identify(null, person);
    }
    events.track("HubSpot Form Submitted", values, { namespace: "hubspot" });
  };
  window.addEventListener(
    "message",
    (event: MessageEvent<Fields>) => {
      if (!isTrusted(event, origins)) {
        return;
      }
      const message = fieldsOf(event.data);
      const name = String(message.eventName);
      if (
        (message.type === "hsFormCallback" && formEvents.has(name)) ||
        (message.type === "hsCallsToActionCallback" &&
          name === "onCallToActionFormSubmitted")
      ) {
        submit(readMessage(message));
      }
    },
    { signal }
  );
  window.addEventListener(
    "hs-form-event:on-submission:success",
    async (event) => {
      try {
        // SAFETY: HubSpot dispatches a custom event with this name.
        submit(await readEvent(event as CustomEvent<Fields>));
      } catch {
        // The form of the page did not give its values.
      }
    },
    { signal }
  );
};
