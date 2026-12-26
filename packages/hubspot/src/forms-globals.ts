import { exposeGlobal } from "@ownside/core/client";

import { whenParsed } from "./dom.js";
import type { FormRegistry, HubSpotForm } from "./forms-handle.js";
import type { FormOptions } from "./forms-options.js";
import type { Forms } from "./forms.js";

type FormTask = () => void;
interface FormsApi {
  form?: { api?: FormRegistry };
  locale_utils?: { getBestSupportedLocale: () => string };
  utils?: { isQA: () => boolean };
}
/** The page globals of HubSpot's form embed. */
export interface HubSpotFormsPage {
  HubSpotForms?: Partial<Omit<FormRegistry, never>> & {
    create?: Forms["create"];
  };
  hbspt?: {
    forms?: {
      create?: (options: FormOptions) => HubSpotForm;
    };
  };
  hsFormsOnReady?: FormTask[];
  hubspot?: FormsApi;
}

const container = ".hbspt-form-container[data-portalid][data-formid]";
/** Show forms in the elements that name them. */
const fillContainers = ({ create }: Forms) => {
  const all = document.querySelectorAll<HTMLElement>(container);
  for (const [index, element] of all.entries()) {
    const { formid = "", portalid = "", region } = element.dataset;
    element.id = `hbspt-form-${index}`;
    if (formid && portalid) {
      create({
        formId: formid,
        portalId: portalid,
        target: `#${element.id}`,
        ...(region && { region }),
      });
    }
  }
};
/** Add the globals through which pages ask for forms. */
export const exposeForms = (
  page: HubSpotFormsPage,
  forms: Forms,
  signal: AbortSignal
) => {
  const { create, methods } = forms;
  const api: FormRegistry = Object.assign(
    (id: string) => methods.getForm(id),
    methods
  );
  const undo: (() => void)[] = [];
  const add = <Host extends object, Key extends keyof Host>(
    host: Host,
    key: Key,
    value: Host[Key]
  ) => {
    undo.unshift(exposeGlobal(host, key, value));
  };
  const own = <Host extends object, Key extends keyof Host>(
    host: Host,
    key: Key,
    value: NonNullable<Host[Key]>
  ) => {
    const before = host[key];
    if (before) {
      return before;
    }
    add(host, key, value);
    return value;
  };
  const hubspot = own(page, "hubspot", {});
  add(own(hubspot, "form", {}), "api", api);
  own(hubspot, "utils", { isQA: () => false });
  own(hubspot, "locale_utils", { getBestSupportedLocale: () => "en" });
  add(page, "HubSpotForms", { ...page.HubSpotForms, ...methods, create });
  add(own(own(page, "hbspt", {}), "forms", {}), "create", create);
  const queue = own(page, "hsFormsOnReady", []);
  const drain = () => {
    while (queue.length > 0) {
      queue.shift()?.();
    }
    Object.defineProperty(queue, "push", {
      configurable: true,
      value: (task: FormTask) => task(),
      writable: true,
    });
  };
  const timer = setTimeout(drain, 0);
  whenParsed(signal, () => fillContainers(forms));
  signal.addEventListener(
    "abort",
    () => {
      clearTimeout(timer);
      Reflect.deleteProperty(queue, "push");
      for (const restore of undo) {
        restore();
      }
    },
    { once: true }
  );
};
