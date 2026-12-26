import type { Fields, Value } from "@ownside/core/values";

import type {
  FormElement,
  FormEvent,
  FormEventCallbacks,
  FormEvents,
  FormListener,
  FormOptions,
} from "./forms-options.js";

/** What a form in the page can do for its handle. */
export interface RunningForm {
  context: () => FormOptions;
  element: () => FormElement;
  hasField: (id: string) => boolean;
  metaData: (name: string) => string | undefined;
  setContext: (options: Partial<FormOptions>) => void;
  setDefinition: (definition: Fields) => void;
  setError: (error: Error | string) => void;
  setValue: (id: string, value: Value) => void;
}
type Subscribe<Name extends FormEvent> = (listener: FormListener<Name>) => void;
/** The form object that `hbspt.forms.create()` returns. */
export interface HubSpotForm {
  getContext: () => Partial<FormOptions>;
  getMetaData: (name: string) => string | undefined;
  hasField: (id: string) => boolean;
  readonly id: string;
  readonly instanceId: string;
  isFormReady: boolean;
  off: <Name extends FormEvent>(
    name: Name,
    listener: FormListener<Name>
  ) => void;
  on: <Name extends FormEvent>(
    name: Name,
    listener: FormListener<Name>
  ) => void;
  onBeforeFormInit: Subscribe<"onBeforeFormInit">;
  onBeforeFormSubmit: Subscribe<"onBeforeFormSubmit">;
  onBeforeValidationInit: Subscribe<"onBeforeValidationInit">;
  onFormDefinitionFetchError: Subscribe<"onFormDefinitionFetchError">;
  onFormFailedValidation: Subscribe<"onFormFailedValidation">;
  onFormReady: Subscribe<"onFormReady">;
  onFormSubmit: Subscribe<"onFormSubmit">;
  onFormSubmitted: Subscribe<"onFormSubmitted">;
  onReady: Subscribe<"onReady">;
  setContext: (options: Partial<FormOptions>) => void;
  /** Show another description of the form. */
  setEmbedDefinition: (definition: Fields) => void;
  setError: (error: Error | string) => void;
  /** Checkbox fields add or remove one choice. */
  setFieldValue: (id: string, value: Value) => void;
  setSubmitText: (text: string) => void;
}
/** The side of a form object that the page does not see. */
export interface FormControl {
  attach: (form: RunningForm) => void;
  form: HubSpotForm;
  trigger: <Name extends FormEvent>(
    name: Name,
    ...input: FormEvents[Name]
  ) => void;
}

const retired = [
  "getField",
  "getFields",
  "shouldSubmitForm",
  "_setSubmitKey",
  "_getComponent",
  "_registerField",
  "_registerInput",
  "_triggerReady",
];
type Listeners = {
  [Name in FormEvent]: FormListener<Name>[];
};

export const createFormHandle = (
  id: string,
  instanceId: string = crypto.randomUUID()
): FormControl => {
  const listeners: Listeners = {
    onAnalyticEvent: [],
    onBeforeFormInit: [],
    onBeforeFormSubmit: [],
    onBeforeValidationInit: [],
    onFormDefinitionFetchError: [],
    onFormDefinitionFetchSuccess: [],
    onFormError: [],
    onFormFailedValidation: [],
    onFormReady: [],
    onFormSubmit: [],
    onFormSubmitted: [],
    onPageChange: [],
    onReady: [],
    onRenderError: [],
  };
  let isReady = false;
  let running: RunningForm | undefined;
  const on: HubSpotForm["on"] = (name, listener) => {
    if (!Object.hasOwn(listeners, name)) {
      console.warn(`HubSpotForms: ${name} is not a valid event.`);
      return;
    }
    if (name === "onFormReady" && isReady) {
      // SAFETY: The name of the event decides the arguments of its listener.
      const ready = listener as FormListener<"onFormReady">;
      ready(running?.element() ?? null);
      return;
    }
    listeners[name].push(listener);
  };
  const form: HubSpotForm = {
    getContext: () => running?.context() ?? {},
    getMetaData: (name) => running?.metaData(name),
    hasField: (field) => running?.hasField(field) ?? false,
    id,
    instanceId,
    get isFormReady() {
      return isReady;
    },
    set isFormReady(value) {
      isReady = value;
    },
    off(name, listener) {
      const own = listeners[name];
      const index = own.indexOf(listener);
      if (index !== -1) {
        own.splice(index, 1);
      }
    },
    on,
    onBeforeFormInit: (listener) => on("onBeforeFormInit", listener),
    onBeforeFormSubmit: (listener) => on("onBeforeFormSubmit", listener),
    onBeforeValidationInit: (listener) =>
      on("onBeforeValidationInit", listener),
    onFormDefinitionFetchError: (listener) =>
      on("onFormDefinitionFetchError", listener),
    onFormFailedValidation: (listener) =>
      on("onFormFailedValidation", listener),
    onFormReady: (listener) => on("onFormReady", listener),
    onFormSubmit: (listener) => on("onFormSubmit", listener),
    onFormSubmitted: (listener) => on("onFormSubmitted", listener),
    onReady: (listener) => on("onReady", listener),
    setContext: (options) => running?.setContext(options),
    setEmbedDefinition: (definition) => running?.setDefinition(definition),
    setError: (error) => running?.setError(error),
    setFieldValue: (field, value) => running?.setValue(field, value),
    setSubmitText: (submitText) => running?.setContext({ submitText }),
    ...Object.fromEntries(
      retired.map((name) => [
        name,
        () => console.warn(`"${name}" has no effect any more`),
      ])
    ),
  };
  return {
    attach(next) {
      running = next;
    },
    form,
    trigger(name, ...input) {
      const own = [...listeners[name]];
      for (const listener of own) {
        listener(...input);
      }
    },
  };
};

export type FormReadyListener = (form: HubSpotForm) => void;
/** HubSpot's registry of the forms in a page. As a function, it finds a form. */
export interface FormRegistry {
  (id: string): HubSpotForm | undefined;
  getForm: (id: string) => HubSpotForm | undefined;
  getFormByInstanceId: (instanceId: string) => HubSpotForm | undefined;
  getFormForEl: (element: HTMLElement) => HubSpotForm | undefined;
  getForms: () => HubSpotForm[];
  getWindow: () => Window;
  onFormReady: (listener: FormReadyListener) => void;
  onRenderError: (listener: FormReadyListener) => void;
  /** Remove every form from the page. */
  removeAll: () => void;
}
export const createFormRegistry = (removeForms: () => void) => {
  const byId = new Map<string, HubSpotForm>();
  const byInstance = new Map<string, HubSpotForm>();
  const ready: FormReadyListener[] = [];
  const failed: FormReadyListener[] = [];
  const getForm = (id: string) => byId.get(id);
  const methods = {
    getForm,
    getFormByInstanceId: (instanceId: string) => byInstance.get(instanceId),
    getFormForEl: (element: HTMLElement) =>
      byId.get(element.dataset.formId ?? ""),
    getForms: () => [...byInstance.values()],
    getWindow: () => window,
    onFormReady(listener: FormReadyListener) {
      ready.push(listener);
    },
    onRenderError(listener: FormReadyListener) {
      failed.push(listener);
    },
    removeAll() {
      removeForms();
      byId.clear();
      byInstance.clear();
      ready.length = 0;
      failed.length = 0;
    },
  };
  const tell = (listeners: FormReadyListener[], form: HubSpotForm) => {
    for (const listener of listeners) {
      listener(form);
    }
  };
  return {
    add({ form }: FormControl) {
      byId.set(form.id, form);
      byInstance.set(form.instanceId, form);
      form.on("onFormReady", () => tell(ready, form));
      form.on("onRenderError", () => tell(failed, form));
    },
    methods,
  };
};
/** The options that are functions run first, and a mistake in one is only noted. */
export const runCallback = <Name extends FormEvent>(
  callbacks: FormEventCallbacks,
  name: Name,
  input: FormEvents[Name]
) => {
  try {
    callbacks[name]?.(...input);
  } catch (error) {
    console.error(`The form option ${name} failed`, error);
  }
};
