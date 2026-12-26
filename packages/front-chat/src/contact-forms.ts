import { element } from "@ownside/widget/dom";
import type { Child } from "@ownside/widget/dom";

import { isEmail } from "./checks.js";
import { createAttach } from "./composer.js";
import { labelsOf } from "./context.js";
import type { Context } from "./context.js";
import { captureEmail, sendText } from "./conversation.js";
import { icon, iconButton } from "./icons.js";
import { redraws } from "./redraw.js";
import type { Part } from "./redraw.js";

/** Whether the account wants to know the visitor before the first message. */
export const needsDetails = ({ state }: Context) => {
  const { identity, page, phase, settings, thread, verified } = state;
  if (!settings || page.name !== "main" || phase !== "chat") {
    return false;
  }
  const wrote = thread.messages.some(
    ({ attachments, inbound, transcript }) =>
      !inbound && !transcript && !attachments.length
  );
  const { contact, name } = settings.email;
  return (
    !wrote &&
    ((name && !identity.name) || (contact && !verified && !identity.email))
  );
};

interface Ask {
  check: (value: string) => string | undefined;
  field: HTMLInputElement | HTMLTextAreaElement;
  node: HTMLElement;
}
const askFor = (
  field: Ask["field"],
  check: Ask["check"],
  extra: Child = null
) => {
  const note = element("div", { class: "fc-error", role: "alert" });
  const node = element("div", { class: "fc-ask" }, field);
  const slot = extra instanceof HTMLElement ? extra : node;
  const show = () => {
    const problem = check(field.value);
    const mark = icon("error", 23);
    mark.classList.add("fc-mark");
    node.querySelector(".fc-mark")?.remove();
    note.remove();
    field.toggleAttribute("aria-invalid", Boolean(problem));
    if (problem) {
      note.textContent = problem;
      node.append(mark);
      if (slot === node) {
        node.append(note);
      } else {
        slot.prepend(note);
      }
    }
    return !problem;
  };
  return { field, node, show };
};

const textInput = (placeholder: string) =>
  element("input", { "aria-label": placeholder, placeholder, type: "text" });

/** Ask for a name, an email address and the first message together. */
export const createDetails = (context: Context): Part => {
  const node = element("form", { class: "fc-details", novalidate: true });
  const fill = redraws(node);
  const attach = createAttach(context);
  let submit: (() => void) | undefined;
  node.addEventListener("submit", (event) => {
    event.preventDefault();
    submit?.();
  });
  const build = (asksName: boolean, asksEmail: boolean) => {
    const labels = labelsOf(context);
    const row = element("div", { class: "fc-details-row" }, attach.node);
    const name = asksName
      ? askFor(textInput("Your Name"), (value) =>
          value.trim() ? undefined : labels.nameMissing
        )
      : undefined;
    const email = asksEmail
      ? askFor(textInput("Email Address"), (value) => {
          if (!value.trim()) {
            return labels.emailMissing;
          }
          return isEmail(value) ? undefined : labels.emailIncomplete;
        })
      : undefined;
    const message = askFor(
      element("textarea", {
        "aria-label": labels.typeMessage,
        placeholder: labels.typeMessage,
      }),
      (value) => (value.trim() ? undefined : labels.messageMissing),
      row
    );
    const asks = [name, email, message].filter((ask) => ask !== undefined);
    const form = { tried: false };
    submit = () => {
      form.tried = true;
      const valid = asks.map((ask) => ask.show()).every(Boolean);
      if (!valid) {
        return;
      }
      const { state } = context;
      state.identity = {
        ...state.identity,
        ...(name && { name: name.field.value.trim() }),
        ...(email && { email: email.field.value.trim() }),
      };
      state.captured ||= Boolean(state.identity.email);
      void sendText(context, message.field.value.trim());
    };
    for (const ask of asks) {
      ask.field.addEventListener("input", () => {
        if (form.tried) {
          ask.show();
        }
      });
    }
    message.field.addEventListener("keydown", (event) => {
      if (
        event instanceof KeyboardEvent &&
        event.key === "Enter" &&
        !event.shiftKey
      ) {
        event.preventDefault();
        submit?.();
      }
    });
    row.append(
      iconButton({
        label: "Send Message",
        name: "send",
        onClick: () => submit?.(),
        size: 22,
      })
    );
    return [...asks.map((ask) => ask.node), row];
  };
  const draw = () => {
    const { identity, settings, verified } = context.state;
    const shown = needsDetails(context);
    node.hidden = !shown;
    attach.draw();
    const asksName = settings?.email.name === true && !identity.name;
    const asksEmail =
      settings?.email.contact === true && !verified && !identity.email;
    fill([shown, shown && asksName, shown && asksEmail], () =>
      shown ? build(asksName, asksEmail) : []
    );
  };
  return { draw, node };
};

/** A line above the composer that offers answers by email. */
export const createEmailBar = (context: Context): Part => {
  const node = element("div", { class: "fc-email-bar" });
  const fill = redraws(node);
  const draw = () => {
    const { emailForm, emailPrompt, page, phase, settings } = context.state;
    const shown =
      page.name === "main" && phase === "chat" && emailPrompt !== "off";
    const labels = labelsOf(context);
    node.hidden = !shown;
    fill([shown, emailForm, emailPrompt, labels.notify], () => {
      if (!shown) {
        return [];
      }
      if (emailPrompt === "thanks") {
        return [element("span", {}, labels.emailThanks)];
      }
      const open = element(
        "button",
        { class: "fc-notify", type: "button" },
        labels.notify
      );
      open.addEventListener("click", () => {
        context.state.emailForm = true;
        context.render();
      });
      return [element("span", {}, settings?.email.prompt), open];
    });
  };
  return { draw, node };
};

/** The sheet that takes an email address. */
export const createEmailSheet = (context: Context): Part => {
  const node = element("form", { class: "fc-email", novalidate: true });
  const fill = redraws(node);
  let submit: (() => void) | undefined;
  node.addEventListener("submit", (event) => {
    event.preventDefault();
    submit?.();
  });
  const draw = () => {
    const { emailForm } = context.state;
    const labels = labelsOf(context);
    node.hidden = !emailForm;
    const drawn = fill([emailForm, labels.emailTitle], () => {
      if (!emailForm) {
        return [];
      }
      const field = element("input", {
        "aria-label": labels.emailPlaceholder,
        autocomplete: "email",
        placeholder: labels.emailPlaceholder,
        type: "text",
      });
      const later = element(
        "button",
        { class: "fc-later", type: "button" },
        labels.emailLater
      );
      later.addEventListener("click", () => {
        context.state.emailForm = false;
        context.render();
      });
      submit = () => {
        const invalid = !isEmail(field.value);
        field.toggleAttribute("aria-invalid", invalid);
        if (!invalid) {
          void captureEmail(context, field.value.trim());
        }
      };
      return [
        element("h4", {}, labels.emailTitle),
        element("p", {}, labels.emailCopy),
        element(
          "div",
          { class: "fc-email-row" },
          field,
          element("button", { type: "submit" }, labels.emailAdd)
        ),
        later,
      ];
    });
    if (drawn && emailForm) {
      node.querySelector("input")?.focus({ preventScroll: true });
    }
  };
  return { draw, node };
};
