import {
  fieldsOf,
  isPresent,
  isText,
  listOf,
  numberOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import { element, iconButton } from "@ownside/widget/dom";
import { renderContent } from "@ownside/widget/rich-text";

import type { App } from "./app.js";
import type { Campaign } from "./campaign-model.js";
import { button } from "./controls.js";
import { isEmail } from "./email.js";
import { convertPage, isNarrow } from "./features.js";
import { keys } from "./storage.js";
import { drawVideo, splitVideos } from "./video.js";

const hour = 60 * 60_000;
const offerTime = 48 * hour;
const copiedTime = 2000;
const emailLength = 320;

export interface ExtraHandlers {
  onDiscount: (id: string, answer: Fields, code: string) => void;
  /** Replace the text after a form was sent. */
  onThanks: (html: string) => void;
}
export interface CardHandlers extends ExtraHandlers {
  onReply: () => void;
  onDismiss: () => void;
  onLink: (url: string) => void;
  /** What events say about this campaign. */
  describe: () => Fields;
}
/** Sheets of a product open inside the card, once that exists. */
interface Place {
  node?: Element;
}
interface Offer {
  code: string;
  expiry: number;
}
interface Context {
  app: App;
  campaign: Campaign;
  handlers: ExtraHandlers;
}

const pageSettings = () => fieldsOf(convertPage().settings);

/** Offers that this visitor already revealed, for two days. */
const readOffer = ({ storage }: App, id: string) => {
  const offer = fieldsOf(parseFields(storage.get(keys.revealed))?.[id]);
  const code = textOf(offer.value);
  const expiry = numberOf(offer.expiry) ?? 0;
  return code && expiry > Date.now() ? { code, expiry } : undefined;
};
const keepOffer = ({ storage }: App, id: string, code: string) => {
  const expiry = Date.now() + offerTime;
  storage.setValue(keys.revealed, {
    ...parseFields(storage.get(keys.revealed)),
    [id]: { expiry, value: code },
  });
  return { code, expiry };
};

const describeValidity = (expiry: number) => {
  const hours = (expiry - Date.now()) / hour;
  const isRecent = hours >= offerTime / hour - 1;
  const [time, unit] =
    hours >= 1
      ? ([isRecent ? Math.ceil(hours) : Math.floor(hours), "hours"] as const)
      : ([Math.floor(hours * 60), "minutes"] as const);
  return isNarrow()
    ? `Valid ${time}${unit.charAt(0)}`
    : `Valid for ${time} ${unit}`;
};

const describeOffer = (context: Context, source: Fields) => {
  const { app, campaign, handlers } = context;
  const id = textOf(fieldsOf(source.extra).discount_offer_id) ?? "";
  const place = element("div", { class: "offer", role: "region" });
  const notice = element("div", {
    "aria-live": "assertive",
    class: "visually-hidden",
  });
  const alert = element("p", { role: "alert" });
  const showCode = ({ code, expiry }: Offer) => {
    const validity = describeValidity(expiry);
    const announcement = `Your discount code is ${code}. ${validity}`;
    const copy = button(
      code,
      "secondary",
      () => {
        void navigator.clipboard.writeText(code);
        copy.textContent = "Copied!";
        notice.textContent = "Code copied to clipboard";
        setTimeout(() => {
          copy.textContent = code;
          notice.textContent = announcement;
        }, copiedTime);
      },
      `Copy code ${code}`
    );
    notice.textContent = announcement;
    place.replaceChildren(notice, copy, element("span", {}, validity));
  };
  const load = async (reveal: HTMLButtonElement) => {
    reveal.disabled = true;
    alert.textContent = "";
    try {
      const answer = fieldsOf(
        await app.options.convert?.revealDiscountOffer?.(
          String(app.account.accountId ?? ""),
          campaign.id
        )
      );
      const code = textOf(answer.code);
      if (!code) {
        throw new Error("No discount code");
      }
      const offer = keepOffer(app, id, code);
      showCode(offer);
      handlers.onDiscount(id, answer, code);
    } catch {
      reveal.disabled = false;
      alert.textContent = "Something went wrong...";
    }
  };
  const reveal = button(
    "Reveal Your Unique Code",
    "primary",
    () => {
      void load(reveal);
    },
    "Reveal your unique code"
  );
  const known = readOffer(app, id);
  if (known) {
    showCode(known);
  } else {
    place.append(notice, reveal, alert);
  }
  return place;
};

const describeForm = (context: Context, source: Fields) => {
  const { app, campaign, handlers } = context;
  const form = fieldsOf(source.extra);
  const step = fieldsOf(listOf(form.steps)[0]);
  const disclaimer = fieldsOf(pageSettings().email_disclaimer);
  const terms =
    disclaimer.enabled === true
      ? textOf(fieldsOf(disclaimer.disclaimer)[app.texts.language])
      : undefined;
  const fields = listOf(step.fields)
    .map(fieldsOf)
    .filter(({ type }) => type === "email")
    .map((field) => ({
      input: element("input", {
        "aria-label": "Provide your email",
        autocomplete: "email",
        maxlength: emailLength,
        name: textOf(field.name) ?? "email",
        placeholder: textOf(field.label) || app.texts.portal("email"),
        type: "email",
      }),
      required: field.required === true,
    }));
  const accept = element("input", {
    checked: disclaimer.disclaimer_default_accepted === true,
    type: "checkbox",
  });
  const alert = element("p", { role: "alert" });
  const submit = element(
    "button",
    { class: "primary", type: "submit" },
    textOf(step.cta) || "Subscribe"
  );
  const problem = (): string | undefined => {
    for (const { input, required } of fields) {
      if (required && !input.value) {
        return "Missing required field.";
      }
      if (input.value && !isEmail(input.value)) {
        return "Enter a valid email address.";
      }
    }
  };
  /** The form can be sent once its answers are complete and the terms accepted. */
  const update = () => {
    submit.disabled =
      (Boolean(terms) && !accept.checked) ||
      fields.some(
        ({ input, required }) =>
          required && !(input.value && isEmail(input.value))
      );
  };
  const send = async () => {
    submit.disabled = true;
    alert.textContent = "";
    let stored = false;
    try {
      const values = Object.fromEntries(
        fields
          .filter(({ input }) => input.value && isEmail(input.value))
          .map(({ input }) => [input.name, input.value])
      );
      const answer = await app.options.convert?.submitContactForm?.(
        values,
        campaign.id,
        campaign.variant
      );
      stored = Boolean(answer);
    } catch {
      stored = false;
    }
    if (stored) {
      handlers.onThanks(
        textOf(fieldsOf(form.on_success_content).message) ||
          "Thank you for showing your interest! 🤗"
      );
    } else {
      update();
      alert.textContent = "Something went wrong. Please try again.";
    }
  };
  const node = element(
    "form",
    { novalidate: true },
    ...fields.map(({ input }) => input),
    terms &&
      element(
        "label",
        {},
        accept,
        " ",
        renderContent({ type: "html", value: terms })
      ),
    submit,
    alert
  );
  for (const { input } of fields) {
    input.addEventListener("blur", () => {
      alert.textContent = problem() ?? "";
    });
  }
  node.addEventListener("input", update);
  node.addEventListener("submit", (event) => {
    event.preventDefault();
    if (!submit.disabled) {
      void send();
    }
  });
  update();
  return node;
};

const describeAttachment = (context: Context, source: Fields) => {
  switch (textOf(source.contentType)) {
    case "application/discountOffer": {
      return describeOffer(context, source);
    }
    case "application/visitorForm": {
      return describeForm(context, source);
    }
    default: {
      return isText(source.contentType) &&
        source.contentType.startsWith("image/")
        ? element("img", {
            alt: textOf(source.name) ?? "",
            src: textOf(source.url),
          })
        : undefined;
    }
  }
};

const extras = new Set<Value>([
  "application/discountOffer",
  "application/visitorForm",
]);
export const isExtra = ({ contentType }: Fields) => extras.has(contentType);
/** Draw the offer and the form of a campaign. */
export const drawExtras = (sources: readonly Fields[], context: Context) =>
  sources
    .filter(isExtra)
    .map((source) => describeAttachment(context, source))
    .filter(isPresent);

interface CardContext extends Context {
  agent: string;
  /** One of the campaigns on the page expects an answer. */
  canReply: boolean;
  handlers: CardHandlers;
  onPrevious?: (() => void) | undefined;
  /** Address of the sender's picture. */
  picture?: string | undefined;
}
/** Draw one campaign beside the launcher. */
export const drawCampaign = (context: CardContext) => {
  const { agent, app, campaign, canReply, handlers, onPrevious, picture } =
    context;
  const dismiss = iconButton("close", "Dismiss campaign");
  dismiss.addEventListener("click", handlers.onDismiss);
  const { html, urls } = splitVideos(campaign.message.html);
  const message = element(
    "div",
    { class: "bubble" },
    renderContent({ images: true, type: "html", value: html })
  );
  const place: Place = {};
  message.addEventListener("click", ({ target }) => {
    const link = target instanceof Element ? target.closest("a") : null;
    if (link) {
      handlers.onLink(link.href);
    }
  });
  const reply = app.texts.app("campaignClickToReply");
  const card = element(
    "section",
    { "aria-label": agent, class: "campaign surface enter", role: "group" },
    element(
      "div",
      { class: "row" },
      picture
        ? element("img", { alt: "", class: "avatar", src: picture })
        : element(
            "span",
            { "aria-hidden": "true", class: "avatar initials" },
            agent.charAt(0).toUpperCase()
          ),
      element(
        "strong",
        {},
        agent,
        element("span", { class: "visually-hidden" }, " says:")
      ),
      dismiss
    ),
    message,
    ...urls.map((url) =>
      drawVideo(url, () => handlers.onLink(url), app.signal)
    ),
    app.products.drawCampaign(campaign.attachments, {
      describe: handlers.describe,
      node: () => place.node,
    }),
    ...campaign.attachments.map((source) =>
      describeAttachment(context, source)
    ),
    canReply ? button(reply, "secondary", handlers.onReply) : undefined,
    onPrevious &&
      button(app.texts.app("seePreviousMessage"), "plain", onPrevious)
  );
  place.node = card;
  return card;
};
