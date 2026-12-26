import { createAwayForm } from "./away-form.js";
import type { FormKind } from "./away.js";
import { createCompose } from "./compose.js";
import { createHistory } from "./history.js";
import type { Kit, View } from "./kit.js";
import type { Model } from "./model.js";
import { avatar, describeConversation } from "./people-view.js";
import { createStream } from "./stream.js";
import { createUpload } from "./upload.js";

const homePage =
  "https://www.luckyorange.com?utm_campaign=powered-by&utm_medium=messenger";

export const createPoweredBy = ({ link, make }: Kit, model: Model) =>
  model.settings.has("whiteLabel.active")
    ? undefined
    : make(
        "p",
        { class: "powered-by" },
        link(homePage, "Powered by Lucky Orange")
      );

/** The open messenger: a conversation, a form or the history. */
export const createWindow = (kit: Kit, model: Model): View => {
  const { button, make } = kit;
  const { away, conversations } = model;
  const header = make("div", { class: "who" });
  const element = make("section", {
    "aria-label": "Chat",
    class: "window",
    role: "dialog",
  });
  const upload = createUpload(kit, model, element);
  const stream = createStream(kit, model);
  const compose = createCompose(kit, model, upload.choose);
  const history = createHistory(kit, model);
  const forms = new Map<FormKind, View>();
  const body = make("div", { class: "body" });
  const historyButton = button("View Chat History", model.showHistory, {
    class: "icon open-history",
    icon: "history",
  });
  const newButton = button(
    "New Conversation",
    () => model.show(conversations.prepare()),
    { class: "primary new-conversation", icon: "chat" }
  );
  element.append(
    make(
      "header",
      {},
      historyButton,
      header,
      button("Close", model.close, { class: "icon close", icon: "close" })
    ),
    body,
    createPoweredBy(kit, model) ?? ""
  );
  const formOf = () => {
    const { form } = away;
    if (!form) {
      return;
    }
    const known =
      forms.get(form.kind) ?? createAwayForm(kit, model, form.kind, form.texts);
    forms.set(form.kind, known);
    return known;
  };
  let shown = "";
  const updateHeader = () => {
    const { company, faces, isOffline, subtitle, title } = describeConversation(
      model,
      conversations.active
    );
    const isHistory = model.page === "history";
    const people = isHistory
      ? model.people.sample().map(({ image, label }) => ({ image, label }))
      : faces;
    const text = isHistory ? company.label : title;
    const isAway = isOffline && conversations.active?.status !== "announcement";
    const key = JSON.stringify([people, text, subtitle, isAway]);
    if (key === shown) {
      return;
    }
    shown = key;
    header.replaceChildren(
      ...people.map(({ image, label }) => avatar(kit, label, image)),
      make(
        "div",
        { class: "about" },
        make("strong", {}, text),
        isAway ? make("small", { class: "chip" }, "Offline") : "",
        subtitle && !isHistory ? make("small", {}, subtitle) : ""
      )
    );
  };
  const partsOf = () => {
    if (model.page === "history") {
      return [history.element, newButton];
    }
    const form = formOf();
    if (form) {
      return [form.element];
    }
    return conversations.active?.status === "announcement"
      ? [stream.element]
      : [stream.element, upload.element, compose.element];
  };
  return {
    element,
    update() {
      updateHeader();
      historyButton.hidden =
        model.page === "history" || conversations.all().length === 0;
      const parts = partsOf();
      // Moving an element would take the focus away.
      if (parts.some((part, index) => body.children[index] !== part)) {
        body.replaceChildren(...parts);
      }
      if (body.children.length > parts.length) {
        body.replaceChildren(...parts);
      }
      stream.update();
      compose.update();
      history.update();
      formOf()?.update();
    },
  };
};
