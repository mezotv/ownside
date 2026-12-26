import { quietly } from "@ownside/core/async";
import { fieldsOf, isNumber, isText, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { node, whenParsed } from "./dom.js";
import {
  FormRequestError,
  loadDefinition,
  newerForm,
} from "./forms-definition.js";
import type { FormAnswer } from "./forms-definition.js";
import { metaOf } from "./forms-field.js";
import { startForm } from "./forms-form.js";
import type { CaptchaHook } from "./forms-form.js";
import { openFrame, wantsFrame } from "./forms-frame.js";
import { createFormHandle, createFormRegistry } from "./forms-handle.js";
import type { FormControl, HubSpotForm } from "./forms-handle.js";
import { readOptions } from "./forms-options.js";
import type { FormOptions, FormSetup } from "./forms-options.js";
import { unpublishedView } from "./forms-parts.js";
import { chooseLocale, createTexts, loadTexts } from "./forms-texts.js";
import { update } from "./forms-view.js";
import type { FormVisitor } from "./forms-visitor.js";
import { hostsOf } from "./hosts.js";

export interface FormsSettings {
  /**
   * Provide the answer to the captcha of a form, from Google's script that your page
   * loads. Without it, HubSpot decides whether it accepts the form.
   */
  captcha?: CaptchaHook;
}
export interface FormsHost {
  hsVars: () => Fields;
  region: string | undefined;
  settings: FormsSettings;
  visitor: FormVisitor;
  webFonts: boolean;
}
interface Embedded {
  /** The address of HubSpot's servers as the page wrote it. */
  base: string;
  /** Count a mistake that is ours or HubSpot's, not one of the page. */
  countError: (name: string, error: Error) => void;
  control: FormControl;
  definition: Fields | undefined;
  setup: FormSetup;
}

const call = /^\s*(?:hbspt\.forms|HubSpotForms)\.create\(/mu;
const uncaught = "UNCAUGHT_JS_ERROR";
const doneMark = "data-hubspot-rendered";
/** The script that asks for a form, which marks the place of the form. */
const findScript = (formId: string) => {
  if (document.currentScript) {
    return document.currentScript;
  }
  const scripts = [...document.querySelectorAll("script")];
  return (
    scripts.find(
      (script) =>
        !script.src &&
        !script.hasAttribute(doneMark) &&
        call.test(script.textContent) &&
        script.textContent.includes(formId)
    ) ?? scripts.at(-1)
  );
};
const findTarget = ({ formId, target }: Fields) => {
  const selector = textOf(target) ?? "";
  try {
    const element = document.querySelector<HTMLElement>(selector);
    if (element) {
      element.dataset.hsFormsRoot = "true";
      return element;
    }
  } catch {
    // The warning below covers selectors that no browser understands.
  }
  console.warn(
    `The target ${selector} of the HubSpot form ${String(formId)} is not on the page`
  );
};
/** HubSpot counts what its forms do, without the visitor. */
const countEvents = (
  { form }: FormControl,
  { values }: FormSetup,
  isPermitted: () => boolean
) => {
  const { forms } = hostsOf("na1");
  const count = (name: string) => {
    if (!isPermitted()) {
      return;
    }
    const region = form.getContext().region ?? textOf(values.region) ?? "na1";
    const query = new URLSearchParams({
      count: "1",
      key: `forms-embed-v2-${name}`,
    });
    const image = new Image();
    image.src = `${forms.replace("//forms.", `//forms-${region}.`)}/embed/v3/counters.gif?${query}`;
  };
  form.on("onAnalyticEvent", count);
  form.on("onFormError", count);
  return count;
};
/** Tell HubSpot when the browser cannot reach the host of its scripts. */
const probeScripts = async (
  base: string,
  region: string | undefined,
  signal: AbortSignal
) => {
  const { formScripts } = hostsOf(region || undefined);
  try {
    await fetch(`${formScripts}/forms/embed/v2.js`, {
      method: "HEAD",
      signal,
    });
  } catch (error) {
    if (
      !signal.aborted &&
      error instanceof TypeError &&
      /NetworkError|Network request failed/u.test(error.message)
    ) {
      const image = new Image();
      image.src = `${base}/embed/v3/counters.gif?key=forms-embed-v2-BLOCKED_DOMAIN&count=1`;
    }
  }
};
const showNewerForm = (values: Fields) => {
  const place = node("div", { class: "hs-form-frame" });
  for (const [name, value] of Object.entries(values)) {
    if (isText(value) || isNumber(value)) {
      place.dataset[name] = String(value);
    }
  }
  findTarget(values)?.append(place);
};

/** The forms that an account builds in HubSpot, and the calls that show them. */
export const createForms = ({
  hsVars,
  region,
  settings,
  visitor,
  webFonts,
}: FormsHost) => {
  const started = performance.now();
  const forms = new Set<Embedded>();
  const running = new Map<Embedded, AbortController>();
  let permission: AbortSignal | undefined;
  const removeForms = () => {
    for (const controller of running.values()) {
      controller.abort();
    }
    running.clear();
    forms.clear();
  };
  const registry = createFormRegistry(removeForms);

  const show = (
    { control, setup }: Embedded,
    { data, region: home }: FormAnswer,
    signal: AbortSignal
  ) => {
    const target = findTarget(setup.values);
    if (!target) {
      return;
    }
    const { isPublished, metaData } = fieldsOf(data.form);
    if (isPublished === false) {
      const locale = chooseLocale(metaOf(metaData).get("lang"));
      const explain = async () => {
        await loadTexts(locale);
        if (!signal.aborted) {
          update(target, [unpublishedView(createTexts(locale, {}))]);
        }
      };
      signal.addEventListener("abort", () => target.replaceChildren(), {
        once: true,
      });
      void quietly(explain());
      return;
    }
    const place = home || textOf(setup.values.region) || region;
    const begin = (element: HTMLElement, own: FormSetup) =>
      startForm({
        captcha: settings.captcha,
        control,
        definition: data,
        hosts: hostsOf(place),
        hsVars,
        setup: own,
        signal,
        target: element,
        times: { loaded: performance.now(), started },
        visitor,
        webFonts,
      });
    const own: FormSetup = {
      ...setup,
      values: { ...setup.values, ...(place && { region: place }) },
    };
    if (wantsFrame(data, setup.values)) {
      openFrame({
        begin,
        instanceId: control.form.instanceId,
        setup: own,
        signal,
        target,
      });
    } else {
      begin(target, own);
    }
  };
  const start = (form: Embedded) => {
    if (!permission || permission.aborted) {
      return;
    }
    const controller = new AbortController();
    running.set(form, controller);
    const signal = AbortSignal.any([permission, controller.signal]);
    const { base, control, countError, definition, setup } = form;
    const render = (answer: FormAnswer) => {
      try {
        show(form, answer, signal);
      } catch (error) {
        const reason =
          error instanceof Error ? error : new Error(String(error));
        countError(uncaught, reason);
        control.trigger("onRenderError", uncaught, reason);
      }
    };
    const fail = (error: FormRequestError) => {
      const { eventType, response } = error;
      // A request without an answer says nothing about the form.
      if (response) {
        countError(eventType, error);
      }
      control.trigger(
        "onRenderError",
        eventType,
        error,
        ...(response?.data ? [response.data] : [])
      );
    };
    const load = async () => {
      let answer: FormAnswer;
      try {
        answer = await loadDefinition(
          { region, ...setup.values },
          visitor.isAllowed(),
          signal,
          fail
        );
      } catch (error) {
        if (signal.aborted) {
          return;
        }
        if (error instanceof FormRequestError) {
          fail(error);
          return;
        }
        const reason = error instanceof Error ? error.message : String(error);
        control.trigger("onRenderError", "DEFINITION_FAILURE", reason);
        if (reason === newerForm) {
          showNewerForm(setup.values);
        }
        return;
      }
      whenParsed(signal, () => render(answer));
    };
    if (definition) {
      render({ data: definition });
    } else {
      if (setup.values.formsBaseUrl) {
        void probeScripts(base, textOf(setup.values.region) ?? region, signal);
      }
      void quietly(load());
    }
  };
  /** Show a form of the account at its target, or below the calling script. */
  const create = (
    options: FormOptions,
    definition?: Fields,
    given?: FormControl
  ): HubSpotForm => {
    const setup = readOptions(options);
    const { values } = setup;
    const control = given ?? createFormHandle(textOf(values.formId) ?? "");
    const counted = new Set<string>();
    let count: ((name: string) => void) | undefined;
    if (!given) {
      registry.add(control);
      const { __INTERNAL__CONTEXT: internal } = values;
      if (!fieldsOf(internal).disableAnalyticReporting) {
        count = countEvents(
          control,
          setup,
          () => permission?.aborted === false
        );
      }
    }
    if (!values.portalId) {
      throw new Error(`The form needs a Hub ID, not ${options.portalId}`);
    }
    if (!values.formId) {
      throw new Error(`The form needs a form ID, not ${options.formId}`);
    }
    const script = findScript(String(values.formId));
    script?.setAttribute(doneMark, "true");
    if (!values.target) {
      const id = `hbspt-form-${control.form.instanceId}`;
      const place = node("div", { class: "hbspt-form", id });
      if (script) {
        script.after(place);
      } else {
        document.body.append(place);
      }
      values.target = `#${id}`;
    }
    const form: Embedded = {
      base: options.formsBaseUrl ?? "",
      control,
      countError(name, { message }) {
        if (!counted.has(message)) {
          counted.add(message);
          count?.(name);
        }
      },
      definition,
      setup,
    };
    forms.add(form);
    start(form);
    return control.form;
  };
  return {
    create,
    methods: registry.methods,
    /** Show the forms while the signal permits it. */
    permit(signal: AbortSignal) {
      permission = signal;
      const all = [...forms];
      for (const form of all) {
        start(form);
      }
    },
    removeForms,
  };
};
export type Forms = ReturnType<typeof createForms>;
