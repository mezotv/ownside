import type { FormHandler } from "./forms.js";
import { isObject, isText, text } from "./json.js";
import type { Json, JsonObject } from "./json.js";

interface HubSpotForm {
  getFormFieldValues?: () => Json | Promise<Json>;
  getFormId?: () => string;
}
type Queue = Json[] & { __vectorHsqWrapped?: boolean };
interface QueueObject {
  push: (...commands: Json[]) => Json;
}
export interface HubSpotHost extends Window {
  HubSpotFormsV4?: {
    getFormFromEvent?: (event: Event) => HubSpotForm | undefined;
  };
  _hsq?: Queue | QueueObject;
}

const domains = ["hubspot.com", "hsforms.com", "js.hsforms.net"];
const fromHubSpot = (origin: string) =>
  URL.canParse(origin) &&
  domains.some((domain) => {
    const { hostname } = new URL(origin);
    return hostname === domain || hostname.endsWith(`.${domain}`);
  });

const contact = (fields: JsonObject) => {
  const data: JsonObject = {
    data_source: "form_listener",
    form_provider: "hubspot",
    hubspot: true,
  };
  const values = {
    email: fields.email,
    first_name: fields.first_name ?? fields.firstname ?? fields.firstName,
    form_id: fields.formId,
    last_name: fields.last_name ?? fields.lastname ?? fields.lastName,
  };
  for (const [name, value] of Object.entries(values)) {
    if (isText(value) && value) {
      data[name] = value;
    }
  }
  return data;
};

const fieldNames = {
  email: [/^email$/u, /(?:^|\/)email$/u],
  firstname: [/^first_?name$/u, /^(?:first|first[_-]?name)$/u],
  lastname: [/^last_?name$/u, /^(?:last|last[_-]?name)$/u],
};
/** HubSpot's newer forms report fields as a list whose names can carry an object prefix. */
const readFields = (values: Json) => {
  const list = Array.isArray(values) ? values.filter(isObject) : [];
  const fields: JsonObject = {};
  for (const [name, patterns] of Object.entries(fieldNames)) {
    for (const pattern of patterns) {
      const match = list.find((field) => {
        const label = String(field.name ?? field.fieldName ?? "").toLowerCase();
        const value = text(field.value ?? field.fieldValue)?.trim();
        return value && pattern.test(label.split("/").at(-1) ?? label);
      });
      const value = match && text(match.value ?? match.fieldValue)?.trim();
      if (value) {
        fields[name] ??= value;
      }
    }
  }
  return fields;
};

/**
 * Follow HubSpot form submissions and identify calls. The queue on window is
 * wrapped, and a later assignment to it is wrapped too.
 */
export const observeHubSpot = (
  signal: AbortSignal,
  host: HubSpotHost,
  handle: FormHandler,
  announce: (formId: string, fields: JsonObject) => void
) => {
  let recent: { formId: string; time: number }[] = [];
  const submitted = (formId = "hubspot_form") => {
    recent = recent.filter((entry) => entry.formId !== formId);
    recent.push({ formId, time: Date.now() });
    announce(formId, contact({ formId }));
  };
  const takeRecent = () => {
    recent = recent.filter(({ time }) => Date.now() - time <= 5000);
    return recent.shift()?.formId;
  };
  const identified = (fields: JsonObject) => {
    if (signal.aborted) {
      return;
    }
    const formId = takeRecent();
    const data = contact(formId ? { ...fields, formId } : fields);
    if (!isText(data.email)) {
      return;
    }
    handle(data, {
      formId: formId ?? text(data.form_id) ?? "hubspot_form",
      formName: formId ?? "hubspot_form",
      key: `${formId ?? "hubspot"}:${data.email}`,
      provider: "hubspot",
    });
  };
  const inspect = (command: Json) => {
    if (Array.isArray(command) && command[0] === "identify") {
      identified(isObject(command[1]) ? command[1] : {});
    }
  };

  const restorers: (() => void)[] = [];
  const wrap = (queue: Queue | QueueObject | undefined) => {
    const target: Queue | QueueObject = queue ?? [];
    if (Object.hasOwn(target.push, "__vectorHsqWrapped")) {
      return target;
    }
    const own = Object.getOwnPropertyDescriptor(target, "push");
    let next: QueueObject["push"] = target.push;
    const wrapped = Object.assign(
      (...commands: Json[]) => {
        inspect(commands[0]);
        return next.apply(target, commands);
      },
      { __vectorHsqWrapped: true }
    );
    // HubSpot replaces push when its tracking code starts, so keep the wrapper on top.
    Object.defineProperty(target, "push", {
      configurable: true,
      enumerable: false,
      get: () => wrapped,
      set: (push: typeof next) => {
        next = push;
      },
    });
    restorers.push(() => {
      if (own || next !== Array.prototype.push) {
        Object.defineProperty(target, "push", {
          configurable: true,
          enumerable: false,
          value: next,
          writable: true,
        });
      } else {
        Reflect.deleteProperty(target, "push");
      }
    });
    for (const command of Array.isArray(target) ? target : []) {
      inspect(command);
    }
    return target;
  };

  const missing = !host._hsq;
  const created = wrap(host._hsq);
  let current = created;
  Object.defineProperty(host, "_hsq", {
    configurable: true,
    enumerable: true,
    get: () => current,
    set: (queue: Queue | QueueObject) => {
      current = wrap(queue);
    },
  });
  window.addEventListener(
    "message",
    (event: MessageEvent<Json>) => {
      const { data, origin } = event;
      if (
        fromHubSpot(origin) &&
        isObject(data) &&
        data.type === "hsFormCallback" &&
        data.eventName === "onFormSubmitted"
      ) {
        submitted(text(data.id) ?? undefined);
      }
    },
    { signal }
  );
  window.addEventListener(
    "hs-form-event:on-submission:success",
    async (event) => {
      const form = host.HubSpotFormsV4?.getFormFromEvent?.(event);
      const detail: Json = event instanceof CustomEvent ? event.detail : null;
      const id =
        form?.getFormId?.() ??
        (isObject(detail) ? text(detail.formId) : undefined) ??
        undefined;
      submitted(id);
      const fields = readFields(await form?.getFormFieldValues?.());
      if (fields.email) {
        identified(id ? { ...fields, formId: id } : fields);
      }
    },
    { signal }
  );
  signal.addEventListener(
    "abort",
    () => {
      for (const restore of restorers) {
        restore();
      }
      if (missing && current === created) {
        delete host._hsq;
        return;
      }
      Object.defineProperty(host, "_hsq", {
        configurable: true,
        enumerable: true,
        value: current,
        writable: true,
      });
    },
    { once: true }
  );
};
