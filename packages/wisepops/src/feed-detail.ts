import { element } from "@ownside/widget/dom";

import type { FeedActions } from "./feed-actions.js";
import type {
  CtaContent,
  EmailContent,
  FeedNotification,
  Picture,
} from "./feed-model.js";
import {
  button,
  openLink,
  picture,
  pictureAddress,
  rich,
  spokenText,
} from "./feed-parts.js";
import { backButton, detailTitleId, productsDetail } from "./feed-products.js";

const emailPattern = /^\S+@\S+(?:\.\w{2,})+$/u;
const emailMessage = "Please enter a valid email address";
interface Context {
  actions: FeedActions;
  index: number;
}

/** Put the codes of this visitor into the coupons of a text. */
const fillCoupons = (root: Element, { coupons }: FeedNotification) => {
  if (!coupons) {
    return;
  }
  for (const node of root.querySelectorAll<HTMLElement>(
    ".coupon[data-coupon_id]"
  )) {
    const wanted = node.dataset.coupon_id;
    if (wanted) {
      node.textContent =
        coupons.find(({ id }) => id === wanted)?.code ?? "EXPIRED";
    }
  }
};
const article = (image: Picture, title: string, message: string) => {
  const heading = rich("h3", "detail__title", title);
  heading.id = detailTitleId;
  return element(
    "div",
    {
      class: `detail__content${image.path ? "" : " detail__content--no-image"}`,
    },
    image.path
      ? element(
          "div",
          { class: "detail__image-container" },
          picture("detail__image", pictureAddress(image.path), image.alt)
        )
      : null,
    element(
      "div",
      { class: "detail__text-container" },
      heading,
      rich("p", "detail__message", message)
    )
  );
};
const ctaDetail = (
  notification: FeedNotification,
  content: CtaContent,
  { actions, index }: Context
) => {
  const { closes, link, target, text } = content.button;
  const act = () => {
    actions.complete(notification, index);
    actions.whenCompleted(notification);
    if (link) {
      openLink(link, target);
    } else if (closes) {
      actions.close();
    }
  };
  return element(
    "div",
    { class: "detail detail--cta" },
    article(
      content.image,
      content.title ?? content.teaser.message,
      content.message
    ),
    element("div", { class: "detail__action" }, button(text, {}, act))
  );
};
const emailForm = (
  { buttonText, label }: EmailContent,
  onSubmit: (email: string) => void
) => {
  const input = element("input", {
    "aria-invalid": "false",
    "aria-label": label,
    autocomplete: "email",
    class: "email-form__input",
    id: "email-input",
    name: "email",
    placeholder: label,
    required: true,
    type: "email",
  });
  const error = element("span", {
    class: "email-form__error",
    id: "email-error",
    role: "alert",
  });
  const form = element(
    "form",
    { class: "email-form", novalidate: true },
    element("div", { class: "email-form__input-wrapper" }, input, error),
    button(buttonText, { type: "submit" })
  );
  const setError = (text: string) => {
    error.textContent = text;
    form.classList.toggle("email-form--invalid", text !== "");
    input.setAttribute("aria-invalid", String(text !== ""));
    for (const name of ["aria-errormessage", "aria-describedby"]) {
      if (text) {
        input.setAttribute(name, error.id);
      } else {
        input.removeAttribute(name);
      }
    }
  };
  const isValid = () => emailPattern.test(input.value);
  input.addEventListener("input", () => {
    if (isValid()) {
      setError("");
    }
  });
  form.addEventListener("submit", (event) => {
    event.preventDefault();
    if (isValid()) {
      setError("");
      onSubmit(input.value);
    } else {
      setError(emailMessage);
      input.focus();
    }
  });
  return form;
};
const emailDetail = (
  notification: FeedNotification,
  content: EmailContent,
  { actions, index }: Context
) => {
  const title = content.title ?? content.teaser.message;
  const detail = element("div", { class: "detail detail--email" });
  const show = (completed: boolean) => {
    detail.replaceChildren(
      article(
        content.image,
        title,
        completed ? content.thanks : content.message
      )
    );
    if (!completed) {
      detail.append(
        element(
          "div",
          { class: "detail__action" },
          emailForm(content, (email) => {
            actions.complete(notification, index, { email });
            actions.subscribed();
            actions.whenCompleted(notification);
            show(true);
            fillCoupons(detail, notification);
            detail.closest<HTMLElement>(".detail-view")?.focus();
            const message = detail.querySelector(".detail__message");
            actions.announce(
              message?.textContent.replaceAll(/\s+/gu, " ").trim() ||
                spokenText(content.thanks)
            );
          })
        )
      );
    }
  };
  show(notification.completed);
  return detail;
};
const contentOf = (notification: FeedNotification, context: Context) => {
  const { content } = notification;
  switch (content.kind) {
    case "cta": {
      return ctaDetail(notification, content, context);
    }
    case "email": {
      return emailDetail(notification, content, context);
    }
    case "ai_recommendations": {
      return productsDetail(notification, content, context);
    }
    default: {
      return null;
    }
  }
};

/** Draw one opened notification. */
export const createDetailView = (
  notification: FeedNotification,
  context: Context
) => {
  const content = contentOf(notification, context);
  const view = element(
    "div",
    {
      "aria-label": "Notification",
      "aria-labelledby": detailTitleId,
      class: "detail-view hide-scrollbar",
      role: "article",
      tabindex: -1,
    },
    notification.content.kind === "ai_recommendations"
      ? null
      : element(
          "div",
          { class: "detail-view__header" },
          backButton(context.actions)
        ),
    element("div", { class: "detail-view__content" }, content)
  );
  fillCoupons(view, notification);
  return view;
};
