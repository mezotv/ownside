import { exposeGlobal } from "@ownside/core/client";

export interface FormHandlers {
  /** A form library announced a form through `ClearbitForms.addForm`. */
  onFormReady?: (form: HTMLFormElement) => void;
  /**
   * Any message that arrives in this window, such as one from an embedded form.
   * Any site can send one, so check `event.origin` before you use it.
   */
  onWindowMessage?: (event: MessageEvent) => void;
}
/** The object behind `window.ClearbitForms`. */
export interface ClearbitForms extends FormHandlers {
  /** Takes a jQuery collection or a list whose first item is the form. */
  addForm: (form: ArrayLike<HTMLFormElement>) => void;
  /** Forms that arrived before `onFormReady` existed. */
  forms: HTMLFormElement[];
  handleWindowMessage: (event: MessageEvent) => void;
  /** Messages that arrived before `onWindowMessage` existed. */
  messageCallbacks: MessageEvent[];
}
interface Host extends Window {
  ClearbitForms?: ClearbitForms;
}

export const startForms = (signal: AbortSignal, handlers: FormHandlers) => {
  const host: Host = window;
  const forms: ClearbitForms = {
    ...handlers,
    addForm({ 0: form }) {
      if (!form || signal.aborted) {
        return;
      }
      if (forms.onFormReady) {
        forms.onFormReady(form);
      } else {
        forms.forms.push(form);
      }
    },
    forms: [],
    handleWindowMessage(event) {
      if (forms.onWindowMessage) {
        forms.onWindowMessage(event);
      } else {
        forms.messageCallbacks.push(event);
      }
    },
    messageCallbacks: [],
  };
  const restore = exposeGlobal(host, "ClearbitForms", forms);
  host.addEventListener("message", forms.handleWindowMessage, { signal });
  signal.addEventListener("abort", restore, { once: true });
};
