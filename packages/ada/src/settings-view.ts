import { element } from "@ownside/widget/dom";
import type { Child } from "@ownside/widget/dom";

import { icon } from "./icons.js";
import type { IconName } from "./icons.js";
import { languageName } from "./labels.js";
import type { Sheet } from "./sheet-view.js";
import { action, moveWithArrows, setText } from "./ui.js";
import type { Ui } from "./ui.js";

type Page = "email" | "languages" | "menu";
const addressPattern = /^[^\s@]+@(?=[^\s@]+$)[^\s@]+\.[^\s@]+$/u;

const adaLink = (handle: string, path: string) => {
  const name = encodeURIComponent(handle);
  return `https://ada.cx/${path}/?utm_source=${name}&utm_medium=referral&ref=${name}`;
};

/** The menu of the chat with its pages. */
const row = (
  name: IconName,
  label: string,
  onClick: () => void,
  next = false
) =>
  action(
    {
      className: next ? "row-button next" : "row-button",
      focus: name,
      icon: name,
      onClick,
      role: "menuitem",
    },
    element("span", {}, label),
    next ? icon("forward") : undefined
  );

export const createSettings = (ui: Ui) => {
  const { engine, refresh, text } = ui;
  const { account, labels, session } = engine.context;
  let page: Page | undefined;
  let address = "";
  let isTouched = false;
  let isSending = false;

  const go = (next?: Page) => {
    page = next;
    address = "";
    isTouched = false;
    refresh();
  };
  const top = (title: string, isInner: boolean): Child =>
    element(
      "div",
      { class: "sheet-bar" },
      isInner
        ? action({
            className: "round back",
            focus: "back",
            icon: "back",
            label: text("BACK"),
            onClick: () => go("menu"),
          })
        : undefined,
      element("h2", {}, title),
      action({
        className: "round close",
        focus: "close",
        icon: "close",
        label: text("CLOSE"),
        onClick: () => go(),
      })
    );

  const languages = () => [
    ...new Set([account.language, ...account.languages]),
  ];
  const renderMenu = (): Child[] => {
    const { state } = engine;
    const hasSession = session.current !== undefined;
    const menu = element(
      "div",
      { "aria-label": text("SETTINGS"), class: "rows", role: "menu" },
      row(
        state.sound ? "muted" : "sound",
        text(state.sound ? "MUTE_SOUND" : "UNMUTE_SOUND"),
        () => {
          engine.setSound(!state.sound);
          go();
        }
      ),
      languages().length > 1
        ? row("globe", text("CHANGE_LANGUAGE"), () => go("languages"), true)
        : undefined,
      account.emailTranscript && hasSession
        ? row("mail", text("EMAIL_TRANSCRIPT"), () => go("email"), true)
        : undefined,
      account.downloadTranscript && hasSession
        ? row("download", text("DOWNLOAD"), () => {
            engine.extras.download();
            go();
          })
        : undefined
    );
    moveWithArrows(menu, "button");
    const link = (label: string, path: string) =>
      element(
        "li",
        {},
        element(
          "a",
          {
            href: adaLink(account.handle, path),
            rel: "noopener noreferrer",
            target: "_blank",
          },
          label
        )
      );
    const links = element(
      "ul",
      { class: "legal", role: "list" },
      link(text("PRIVACY_POLICY"), "legal/privacy-policy"),
      link(text("TERMS"), "legal/customer-terms-of-use")
    );
    return [top(text("SETTINGS"), false), menu, links];
  };
  const renderLanguages = (): Child[] => {
    const menu = element("div", {
      "aria-label": text("CHANGE_LANGUAGE"),
      class: "rows",
      role: "menu",
    });
    for (const code of languages()) {
      menu.append(
        action(
          {
            checked: code === labels.language,
            className: "check-row single",
            focus: code,
            onClick() {
              go();
              engine.setLanguage(code);
            },
            role: "menuitemradio",
          },
          element("span", { "aria-hidden": "true", class: "box" }),
          element("span", { lang: code }, languageName(code))
        )
      );
    }
    moveWithArrows(menu, "button");
    return [top(text("CHANGE_LANGUAGE"), true), menu];
  };
  const renderEmail = (): Child[] => {
    const isValid = () => addressPattern.test(address.trim());
    const field = element("input", {
      "aria-describedby": "email-problem",
      autocomplete: "email",
      "data-focus": "email",
      id: "email-field",
      required: true,
      type: "email",
      value: address,
    });
    const problem = element("div", {
      class: "problem shown",
      id: "email-problem",
    });
    const send = action(
      {
        className: "button primary",
        focus: "send",
        // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
        onClick: () => submit(),
      },
      text("EMAIL_SEND")
    );
    const update = () => {
      const isWrong = isTouched && !isValid();
      send.disabled = isSending || !isValid();
      field.toggleAttribute("aria-invalid", isWrong);
      if (isWrong) {
        field.setAttribute("aria-invalid", "true");
      }
      setText(problem, isWrong ? text("EMAIL_INVALID") : "");
    };
    const submit = async () => {
      if (isSending || !isValid()) {
        return;
      }
      isSending = true;
      setText(send, text("EMAIL_SENDING"));
      update();
      await engine.extras.email(address.trim());
      isSending = false;
      go();
    };
    field.addEventListener("input", () => {
      address = field.value;
      update();
    });
    field.addEventListener("blur", () => {
      isTouched = address !== "";
      update();
    });
    field.addEventListener("keydown", (event) => {
      if (event.key === "Enter" && !event.isComposing) {
        submit();
      }
    });
    update();
    return [
      top(text("EMAIL_TRANSCRIPT"), true),
      element(
        "div",
        { class: "email" },
        element("label", { for: "email-field" }, text("EMAIL_LABEL")),
        field,
        problem,
        send
      ),
    ];
  };

  return {
    open: () => go("menu"),
    get sheet(): Sheet | undefined {
      const shown = page;
      if (!shown) {
        return;
      }
      const pages = {
        email: { build: renderEmail, label: text("EMAIL_TRANSCRIPT") },
        languages: { build: renderLanguages, label: text("CHANGE_LANGUAGE") },
        menu: { build: renderMenu, label: text("SETTINGS") },
      };
      return {
        ...pages[shown],
        dismiss: () => go(),
        key: `settings-${shown}`,
        signature: JSON.stringify([
          engine.state.sound,
          session.current !== undefined,
        ]),
      };
    },
  };
};
