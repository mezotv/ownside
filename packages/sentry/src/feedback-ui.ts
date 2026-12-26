import type { Client } from "./client.js";
import { sendFeedback } from "./feedback-api.js";
import type { FeedbackMessages } from "./feedback-api.js";
import { feedbackModalIntegration } from "./feedback-dialog.js";
import type { FeedbackDialog, FeedbackModal } from "./feedback-dialog.js";
import { element, feedbackIcon, ownInterface } from "./feedback-elements.js";
import { mergeOptions, readFeedbackOptions } from "./feedback-options.js";
import type {
  ColorScheme,
  FeedbackOptions,
  FeedbackSettings,
} from "./feedback-options.js";
import {
  canTakeScreenshot,
  feedbackScreenshotIntegration,
} from "./feedback-screenshot.js";
import type { FeedbackScreenshot } from "./feedback-screenshot.js";
import { createActorStyle, createThemeStyle } from "./feedback-styles.js";
import type { Integration } from "./options.js";

/** The floating button. */
export interface FeedbackActor {
  readonly el: HTMLButtonElement;
  appendToDom: () => void;
  removeFromDom: () => void;
  show: () => void;
  hide: () => void;
}
export interface Feedback extends Integration {
  /** Open the form when the visitor clicks an element. Returns how to undo it. */
  attachTo: (target: Element | string, options?: FeedbackOptions) => () => void;
  /** Add another floating button to the page. */
  createWidget: (options?: FeedbackOptions) => FeedbackActor;
  /** Create a form that the page adds and opens itself. */
  createForm: (options?: FeedbackOptions) => Promise<FeedbackDialog>;
  setTheme: (scheme: ColorScheme) => void;
  /** Remove every form and button and stop listening to attached elements. */
  remove: () => void;
}

const createActor = (
  openShadow: () => ShadowRoot,
  { styleNonce, triggerAriaLabel, triggerLabel }: FeedbackSettings
): FeedbackActor => {
  const el = element(
    "button",
    {
      "aria-hidden": "false",
      "aria-label": triggerAriaLabel || triggerLabel || "Report a Bug",
      class: "widget__actor",
      type: "button",
    },
    feedbackIcon(),
    ...(triggerLabel ? [element("span", {}, triggerLabel)] : [])
  );
  const style = createActorStyle(styleNonce);
  return {
    appendToDom: () => openShadow().append(style, el),
    el,
    hide: () => el.setAttribute("aria-hidden", "true"),
    removeFromDom() {
      el.remove();
      style.remove();
    },
    show: () => el.setAttribute("aria-hidden", "false"),
  };
};

const readMessages = (options: FeedbackSettings): FeedbackMessages => ({
  ERROR_EMPTY_MESSAGE: options.errorEmptyMessageText,
  ERROR_FORBIDDEN: options.errorForbiddenText,
  ERROR_GENERIC: options.errorGenericText,
  ERROR_NO_CLIENT: options.errorNoClientText,
  ERROR_TIMEOUT: options.errorTimeoutText,
});

/** Reuse the integration that a client already has, because the first one wins. */
const provide = <Kind extends Integration>(
  client: Client,
  create: () => Kind
): Kind => {
  const created = create();
  client.addIntegration(created);
  // SAFETY: The factory of this package is the only one that uses this name.
  return client.getIntegrationByName(created.name) as Kind;
};
const openForm = (
  client: Client,
  options: FeedbackSettings,
  shadow: ShadowRoot
): FeedbackDialog => {
  const modal = provide<FeedbackModal>(client, feedbackModalIntegration);
  const screenshotIntegration =
    options.enableScreenshot && canTakeScreenshot()
      ? provide<FeedbackScreenshot>(client, feedbackScreenshotIntegration)
      : undefined;
  const errorMessages = readMessages(options);
  const dialog: FeedbackDialog = modal.createDialog({
    options: {
      ...options,
      onFormClose() {
        dialog.close();
        options.onFormClose?.();
      },
      onFormSubmitted() {
        dialog.close();
        options.onFormSubmitted?.();
      },
    },
    screenshotIntegration,
    // The hub throws for an empty message, which must reach the form as well.
    sendFeedback: async (params, hint) =>
      await sendFeedback(client.hub, params, {
        includeReplay: true,
        ...hint,
        errorMessages,
      }),
    shadow,
  });
  return dialog;
};

/** Something on the page that stops with a client and returns with the next one. */
interface Attachment {
  connect: () => void;
  disconnect: () => void;
}
/** Everything the widget has on the page. */
class FeedbackWidget {
  readonly #options: FeedbackSettings;
  readonly #attachments = new Set<Attachment>();
  readonly #dialogs = new Set<FeedbackDialog>();
  #client: Client | undefined;
  #host: HTMLElement | undefined;
  #shadow: ShadowRoot | undefined;
  #theme: HTMLStyleElement | undefined;
  constructor(options: FeedbackSettings) {
    this.#options = options;
  }

  /** Start with a client. Elements attached before consent was withdrawn work again. */
  setup(client: Client) {
    const { hub } = client;
    this.#client = client;
    hub.onDispose(() => {
      this.#client = undefined;
      this.#clear();
    });
    for (const { connect } of this.#attachments) {
      connect();
    }
    if (!this.#options.autoInject) {
      return;
    }
    const inject = () => {
      const [, stop] = this.#show({});
      hub.onDispose(stop);
    };
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", inject, {
        signal: hub.signal,
      });
    } else {
      inject();
    }
  }

  attach(target: Element | string, options: FeedbackOptions): () => void {
    const settings = mergeOptions(this.#options, options);
    const chosen =
      target instanceof Element ? target : document.querySelector(target);
    if (!chosen) {
      throw new Error("Unable to attach to target element");
    }
    let dialog: FeedbackDialog | undefined;
    const open = () => {
      dialog ??= this.create({
        ...settings,
        onFormSubmitted() {
          dialog?.removeFromDom();
          settings.onFormSubmitted?.();
        },
      });
      dialog?.appendToDom();
      dialog?.open();
    };
    return this.#keep({
      connect: () => chosen.addEventListener("click", open),
      disconnect() {
        dialog?.removeFromDom();
        dialog = undefined;
        chosen.removeEventListener("click", open);
      },
    });
  }
  #keep(attachment: Attachment) {
    attachment.connect();
    this.#attachments.add(attachment);
    return () => {
      attachment.disconnect();
      this.#attachments.delete(attachment);
    };
  }
  /** Create a form, unless no client is running to send it. */
  create(settings: FeedbackSettings) {
    if (!this.#client) {
      return;
    }
    const dialog = openForm(this.#client, settings, this.#open(settings));
    this.#dialogs.add(dialog);
    return dialog;
  }
  createWidget(options: FeedbackOptions) {
    const [actor] = this.#show(options);
    return actor;
  }
  #show(options: FeedbackOptions): [FeedbackActor, () => void] {
    const settings = mergeOptions(this.#options, options);
    const actor = createActor(() => this.#open(settings), settings);
    const detach = this.attach(actor.el, {
      ...options,
      onFormClose() {
        actor.show();
        options.onFormClose?.();
      },
      onFormOpen() {
        actor.hide();
        options.onFormOpen?.();
      },
      onFormSubmitted() {
        actor.show();
        options.onFormSubmitted?.();
      },
    });
    const withdraw = this.#keep({
      connect: actor.appendToDom,
      disconnect() {
        actor.show();
        actor.removeFromDom();
      },
    });
    const stop = () => {
      detach();
      withdraw();
    };
    return [actor, stop];
  }
  createForm(options: FeedbackOptions) {
    const form = this.create(mergeOptions(this.#options, options));
    if (!form) {
      throw new Error(this.#options.errorNoClientText);
    }
    return form;
  }

  setTheme(colorScheme: ColorScheme) {
    this.#options.colorScheme = colorScheme;
    const next = createThemeStyle(this.#options);
    this.#theme?.replaceWith(next);
    this.#theme &&= next;
  }
  remove() {
    this.#clear();
    this.#attachments.clear();
  }

  #open(settings: FeedbackSettings) {
    if (!this.#shadow) {
      this.#host = element("div", { id: settings.id });
      this.#host.toggleAttribute(ownInterface, true);
      this.#shadow = this.#host.attachShadow({ mode: "open" });
      this.#theme = createThemeStyle(settings);
      this.#shadow.append(this.#theme);
      document.body.append(this.#host);
    }
    return this.#shadow;
  }
  #clear() {
    for (const { disconnect } of this.#attachments) {
      disconnect();
    }
    for (const dialog of this.#dialogs) {
      dialog.removeFromDom();
    }
    this.#dialogs.clear();
    this.#host?.remove();
    this.#host = undefined;
    this.#shadow = undefined;
    this.#theme = undefined;
  }
}

/** Let visitors report problems with a button and a form. */
export const feedbackIntegration = (
  options: FeedbackOptions = {}
): Feedback => {
  const widget = new FeedbackWidget(readFeedbackOptions(options));
  return {
    attachTo: (target, overrides = {}) => widget.attach(target, overrides),
    createForm: async (overrides = {}) => {
      // Code written for the original expects the form after its script has loaded.
      await Promise.resolve();
      return widget.createForm(overrides);
    },
    createWidget: (overrides = {}) => widget.createWidget(overrides),
    name: "Feedback",
    remove: () => widget.remove(),
    setTheme: (scheme) => widget.setTheme(scheme),
    setup(client) {
      client.hub.topics.once("feedback", () => widget.setup(client));
    },
  };
};

/** Only feedbackIntegration makes an integration with this member. */
const isFeedback = (integration: Integration): integration is Feedback =>
  "createWidget" in integration;
/** The feedback integration of a client, if it has one. */
export const feedbackFrom = (client: Client | undefined) => {
  const integration = client?.getIntegrationByName("Feedback");
  return integration && isFeedback(integration) ? integration : undefined;
};
