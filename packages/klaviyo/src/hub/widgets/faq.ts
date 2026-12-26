import { element } from "@ownside/widget/dom";

import type { Hub } from "../context.js";
import { drawIcon } from "../icons.js";
import { live } from "../live.js";
import { box } from "../parts.js";
import { listQuestions, noteQuestion } from "../questions.js";
import type { Question } from "../questions.js";
import { fillElements, fillSlots } from "./elements.js";
import { fillForPerson, placeOf } from "./person.js";

const slot = ".klaviyo-faqs-slot";
const tag = "klaviyo-faq-widget";

const buildButton = (hub: Hub, item: Question) => {
  const { alignment, visualStyle } = hub.settings.section("faq");
  const icon = drawIcon("chat", 24);
  icon.classList.add("kl-hub-faq-icon", "kl-hub-faq-icon--active");
  const button = element(
    "button",
    {
      class: `kl-hub-button kl-hub-button-primary kl-hub-faq-button k-faq-button${placeOf(alignment) === "center" ? " k-middle k-full" : ""}`,
      type: "button",
    },
    visualStyle === "TEXT_ONLY" ? undefined : icon,
    visualStyle === "ICON_ONLY" ? undefined : element("span", {}, item.question)
  );
  button.addEventListener("click", () => {
    noteQuestion(hub, item, "FAQ Widget");
    hub.events.send({ faq: { ...item }, type: "faq" });
  });
  return button;
};

/** The questions about a product, as buttons that open the hub with the answer. */
const draw = (hub: Hub, signal: AbortSignal) => {
  const { session, settings, store } = hub;
  const { alignment, onsiteVisibility } = settings.section("faq");
  const query = store.get("pageQuestions");
  return live(signal, [query], () => {
    if (
      query.status === "loading" ||
      !query.data ||
      !settings.isFor(onsiteVisibility, session.standing)
    ) {
      return [];
    }
    const node = box(
      "kl-hub-faq-widget k-faq-widget",
      ...listQuestions(settings, query.data).map((item) =>
        buildButton(hub, item)
      )
    );
    node.style.setProperty("justify-content", placeOf(alignment));
    return [node];
  });
};

export const startFaqWidget = (hub: Hub) => {
  const { settings, signal } = hub;
  const { onsiteVisibility } = settings.section("faq");
  if (!settings.hasFaq || onsiteVisibility === "HIDE_ALL") {
    return;
  }
  const fill = (node: HTMLElement, own: AbortSignal): undefined => {
    fillForPerson(hub, node, own, (current) => draw(hub, current));
  };
  fillSlots(
    signal,
    () => [...document.querySelectorAll<HTMLElement>(slot)].slice(0, 1),
    ({ dataset }) => (dataset.productId ? "faq" : undefined),
    fill
  );
  fillElements(signal, tag, ["product-id"], (node, own) => {
    if (node.getAttribute("product-id")) {
      fill(node, own);
    }
  });
};
