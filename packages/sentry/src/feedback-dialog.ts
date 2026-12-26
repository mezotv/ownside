import type { Client } from "./client.js";
import type { Attachment, User } from "./events.js";
import type { FeedbackHint, FeedbackParams } from "./feedback-api.js";
import { element, successIcon } from "./feedback-elements.js";
import type { FeedbackFormData, FeedbackSettings } from "./feedback-options.js";
import type {
  FeedbackScreenshot,
  ScreenshotInput,
} from "./feedback-screenshot.js";
import { createDialogStyle } from "./feedback-styles.js";
import type { Integration } from "./options.js";

export interface FeedbackDialog {
  readonly el: HTMLElement;
  appendToDom: () => void;
  removeFromDom: () => void;
  open: () => void;
  close: () => void;
}
interface DialogParts {
  options: FeedbackSettings;
  screenshotIntegration?: FeedbackScreenshot | undefined;
  sendFeedback: (
    params: FeedbackParams,
    hint?: FeedbackHint
  ) => Promise<string>;
  shadow: ShadowRoot;
}
export interface FeedbackModal extends Integration {
  createDialog: (parts: DialogParts) => FeedbackDialog;
}

type Filled = Pick<User, "email" | "username"> & User;
/** The first scope that knows the visitor fills in the form. */
const findUser = (client: Client | undefined): Filled => {
  // Withheld personal data must not come back through the form.
  if (!client || client.getOptions()._maskReplay) {
    return {};
  }
  const { globalScope, isolationScope, scope } = client.hub;
  const known = [scope, isolationScope]
    .map((candidate) => candidate.getUser())
    .find((user) => Object.keys(user ?? {}).length > 0);
  return known ?? globalScope.getUser() ?? {};
};

const field = (
  control: HTMLElement,
  text: string,
  required: string | undefined
) =>
  element(
    "label",
    { class: "form__label", for: control.id },
    element(
      "span",
      { class: "form__label__text" },
      text,
      ...(required === undefined
        ? []
        : [element("span", { class: "form__label__text--required" }, required)])
    ),
    control
  );
const problem = (text: string) =>
  element("div", { class: "form__error-container" }, text);

interface FormEvents {
  onClose: () => void;
  onSuccess: (data: FeedbackFormData, eventId: string) => void;
}
type FormParts = FormEvents &
  Pick<DialogParts, "options" | "sendFeedback"> & {
    input: ScreenshotInput | undefined;
    user: Filled;
  };

/** Email and name can be asked for, sent unseen or both missing. */
const createContact = (options: FeedbackSettings, user: Filled) => {
  const { useSentryUser } = options;
  const contact = (
    name: "email" | "name",
    settings: {
      label: string;
      placeholder: string;
      required: boolean;
      shown: boolean;
      type: "email" | "text";
    }
  ) => {
    const value = String(user[useSentryUser?.[name]] || "");
    return settings.shown || settings.required
      ? field(
          element("input", {
            class: "form__input",
            id: name,
            name,
            placeholder: settings.placeholder,
            required: settings.required,
            type: settings.type,
            value,
          }),
          settings.label,
          settings.required ? options.isRequiredLabel : undefined
        )
      : element("input", {
          "aria-hidden": "true",
          name,
          type: "hidden",
          value,
        });
  };
  return [
    contact("name", {
      label: options.nameLabel,
      placeholder: options.namePlaceholder,
      required: options.isNameRequired,
      shown: options.showName,
      type: "text",
    }),
    contact("email", {
      label: options.emailLabel,
      placeholder: options.emailPlaceholder,
      required: options.isEmailRequired,
      shown: options.showEmail,
      type: "email",
    }),
  ];
};

/** A button that adds or removes the screenshot. */
const createScreenshotField = (
  form: HTMLFormElement,
  input: ScreenshotInput,
  options: FeedbackSettings
) => {
  let editor: HTMLElement | undefined;
  const button = element("button", {
    class: "btn btn--default",
    type: "button",
  });
  const label = element(
    "label",
    { class: "form__label", for: "screenshot" },
    button
  );
  const show = (next?: HTMLElement) => {
    editor?.remove();
    editor = next;
    if (next) {
      form.prepend(next);
    }
    button.textContent = next
      ? options.removeScreenshotButtonLabel
      : options.addScreenshotButtonLabel;
  };
  button.addEventListener("click", () => {
    label.querySelector(".form__error-container")?.remove();
    if (editor) {
      input.close();
      show();
      return;
    }
    show(
      input.open((failure) => {
        show();
        label.append(problem(failure.message));
      })
    );
  });
  show();
  return { button, label };
};

const findMissing = (data: FeedbackFormData, options: FeedbackSettings) => {
  const fields = [
    {
      label: options.nameLabel,
      needed: options.isNameRequired,
      value: data.name,
    },
    {
      label: options.emailLabel,
      needed: options.isEmailRequired,
      value: data.email,
    },
    { label: options.messageLabel, needed: true, value: data.message },
  ];
  return fields
    .filter(({ needed, value }) => needed && !value)
    .map(({ label }) => label);
};

const createForm = ({
  input,
  onClose,
  onSuccess,
  options,
  sendFeedback,
  user,
}: FormParts) => {
  const form = element("form", { class: "form" });
  const screenshot = input && createScreenshotField(form, input, options);
  const message = element("textarea", {
    autofocus: "true",
    class: "form__input form__input--textarea",
    id: "message",
    name: "message",
    placeholder: options.messagePlaceholder,
    required: true,
    rows: 5,
  });
  const top = element(
    "div",
    { class: "form__top" },
    ...createContact(options, user),
    field(message, options.messageLabel, options.isRequiredLabel),
    ...(screenshot ? [screenshot.label] : [])
  );
  const submit = element(
    "button",
    { class: "btn btn--primary", type: "submit" },
    options.submitButtonLabel
  );
  const cancel = element(
    "button",
    { class: "btn btn--default", type: "button" },
    options.cancelButtonLabel
  );
  cancel.addEventListener("click", onClose);
  const fields = element(
    "fieldset",
    { class: "form__right", "data-sentry-feedback": "true" },
    top,
    element("div", { class: "btn-group" }, submit, cancel)
  );
  form.append(fields);

  let shown: HTMLElement | undefined;
  const showProblem = (text?: string) => {
    shown?.remove();
    shown = text ? problem(text) : undefined;
    if (shown) {
      top.prepend(shown);
    }
  };
  const read = (name: string) => {
    const value = new FormData(form).get(name);
    return value === null || value instanceof File ? "" : value.trim();
  };
  const busy = (disabled: boolean) => {
    for (const control of [fields, submit, cancel, screenshot?.button]) {
      control?.toggleAttribute("disabled", disabled);
    }
  };
  const send = async () => {
    const data: FeedbackFormData = {
      email: read("email"),
      message: read("message"),
      name: read("name"),
    };
    busy(true);
    try {
      const picture: Attachment | undefined = await input?.value();
      data.attachments = picture && [picture];
      const missing = findMissing(data, options);
      if (missing.length > 0) {
        showProblem(
          `Please enter in the following required fields: ${missing.join(", ")}`
        );
        return;
      }
      showProblem();
      const { attachments, ...params } = data;
      const eventId = await sendFeedback(
        { ...params, source: "widget", tags: options.tags },
        attachments ? { attachments } : {}
      );
      onSuccess(data, eventId);
    } catch (error) {
      const failure = error instanceof Error ? error : new Error(String(error));
      showProblem(failure.message);
      options.onSubmitError?.(failure);
    } finally {
      busy(false);
    }
  };
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    void send();
  });
  return form;
};

const createHeader = ({ formTitle, showBranding }: FeedbackSettings) =>
  element(
    "h2",
    { class: "dialog__header" },
    element("span", { class: "dialog__title" }, formTitle),
    ...(showBranding
      ? [
          element(
            "a",
            {
              class: "brand-link",
              href: "https://sentry.io/welcome/",
              rel: "noopener noreferrer",
              target: "_blank",
              title: "Powered by Sentry",
            },
            "Sentry"
          ),
        ]
      : [])
  );

const confirmationTime = 5000;
const createDialog = (
  client: Client | undefined,
  { options, screenshotIntegration, sendFeedback, shadow }: DialogParts
): FeedbackDialog => {
  const el = document.createElement("div");
  const style = createDialogStyle(options.styleNonce);
  const input = screenshotIntegration?.createInput({ dialog: el, options });
  const user = findUser(client);
  let dialog: HTMLDialogElement | undefined;
  let visible = false;
  let timer: ReturnType<typeof setTimeout> | undefined;
  let overflow: string | undefined;

  const show = (open: boolean) => {
    visible = open;
    dialog?.toggleAttribute("open", open);
  };
  const releasePage = () => {
    if (overflow !== undefined) {
      document.body.style.overflow = overflow;
      overflow = undefined;
    }
  };
  /** Thank the visitor, then make room for the next message. */
  const confirm = (restart: () => void) => {
    const box = element(
      "div",
      { class: "success__position" },
      element(
        "div",
        { class: "success__content" },
        options.successMessageText,
        element("span", { class: "success__icon" }, successIcon())
      )
    );
    const finish = () => {
      clearTimeout(timer);
      timer = undefined;
      restart();
      options.onFormSubmitted?.();
    };
    box.addEventListener("click", finish);
    timer = setTimeout(finish, confirmationTime);
    dialog = undefined;
    el.replaceChildren(box);
  };
  const render = () => {
    const content = element(
      "div",
      { class: "dialog__content" },
      createHeader(options),
      createForm({
        input,
        onClose: () => options.onFormClose?.(),
        onSuccess(data, eventId) {
          input?.close();
          show(false);
          options.onSubmitSuccess?.(data, eventId);
          confirm(render);
        },
        options,
        sendFeedback,
        user,
      })
    );
    content.addEventListener("click", (event) => event.stopPropagation());
    dialog = element(
      "dialog",
      { class: "dialog", open: visible },
      element("div", { class: "dialog__position" }, content)
    );
    dialog.addEventListener("click", () => options.onFormClose?.());
    el.replaceChildren(dialog);
  };
  return {
    appendToDom() {
      if (!shadow.contains(el)) {
        shadow.append(style, el);
      }
    },
    close() {
      show(false);
      releasePage();
    },
    get el() {
      return el;
    },
    open() {
      if (!el.hasChildNodes()) {
        render();
      }
      show(true);
      options.onFormOpen?.();
      client?.emit("openFeedbackWidget");
      overflow ??= document.body.style.overflow;
      document.body.style.overflow = "hidden";
    },
    removeFromDom() {
      input?.close();
      clearTimeout(timer);
      if (timer !== undefined) {
        timer = undefined;
        el.replaceChildren();
      }
      el.remove();
      style.remove();
      releasePage();
    },
  };
};

/** Provides the form that the feedback widget opens. */
export const feedbackModalIntegration = (): FeedbackModal => {
  let current: Client | undefined;
  return {
    createDialog: (parts) => createDialog(current, parts),
    name: "FeedbackModal",
    setup(client) {
      current = client;
    },
  };
};
