import type { Fields } from "@ownside/core/values";
import { textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import type { Objective } from "../concierge/guide.js";
import type { Hub } from "../context.js";
import { radiiOf, readHex, write } from "../look.js";
import { noteView, scopedStyle } from "../pages/blocks.js";
import { button } from "../parts.js";
import { fillElements } from "./elements.js";
import { objectivesTag as tag, startSearchPanel } from "./search-panel.js";

const watchPlace = (signal: AbortSignal, listener: () => void) => {
  if (globalThis.navigation) {
    globalThis.navigation.addEventListener("currententrychange", listener, {
      signal,
    });
  } else {
    window.addEventListener("popstate", listener, { signal });
  }
};

/** Tell whatever search panel is open that the visitor leaves it. */
const sendEscape = (node: HTMLElement) => {
  for (const type of ["keydown", "keyup"]) {
    node.dispatchEvent(
      new KeyboardEvent(type, {
        bubbles: true,
        cancelable: true,
        code: "Escape",
        composed: true,
        key: "Escape",
        keyCode: 27,
      })
    );
  }
};

const fill = (hub: Hub, node: HTMLElement, signal: AbortSignal) => {
  const { events, guide, reporter, say, shop } = hub;
  const group = element("div", {
    "aria-label": say("customerHub.conciergeObjectivesWidget.label_Tn6Wd"),
    class: "k-objectives k-reset",
    role: "group",
  });
  let asked: string | undefined;
  let shown: Objective[] = [];
  const drawButton = ({ id, title }: Objective) =>
    button(title, {
      onClick: ({ currentTarget }) => {
        reporter.trackSearch("Adaptive Search Clicked Objective", {
          "Objective ID": id,
        });
        if (currentTarget instanceof HTMLElement) {
          sendEscape(currentTarget);
        }
        events.send({ id, type: "concierge-objective" });
      },
    });
  const draw = () => {
    if (shown.length === 0) {
      node.replaceChildren();
      return;
    }
    group.replaceChildren(...shown.map(drawButton));
    const isNew = !group.isConnected;
    node.replaceChildren(
      ...(node.hasAttribute("show-heading")
        ? [
            element(
              "h2",
              { class: "klaviyo-search-objectives__heading" },
              say("customerHub.conciergeObjectivesWidget.heading_wjTr8")
            ),
          ]
        : []),
      group
    );
    if (isNew) {
      const event = node.hasAttribute("in-search-panel")
        ? "Adaptive Search Viewed Search Panel"
        : "Adaptive Search Viewed Results Page";
      noteView({ reporter, signal }, group, event, {}, () =>
        reporter.trackSearch(event, {})
      );
    }
  };
  const update = async () => {
    const query = (
      node.getAttribute("search-query") ?? shop.searchQuery
    ).trim();
    if (query === asked) {
      draw();
      return;
    }
    asked = query;
    try {
      const list = await guide.suggest(query);
      if (!signal.aborted && query === asked) {
        shown = list;
        draw();
      }
    } catch {
      // The suggestions from before stay.
    }
  };
  const start = async () => {
    if (guide.isEnabled && (await guide.admits()) && !signal.aborted) {
      watchPlace(signal, () => {
        void update();
      });
      void update();
    }
  };
  void start();
  return () => {
    if (asked !== undefined) {
      void update();
    }
  };
};

const addStyle = (signal: AbortSignal, name: string, css: string) => {
  const node = element("style", { [name]: "" }, css);
  document.head.append(node);
  signal.addEventListener("abort", () => node.remove(), { once: true });
};
const writeButtons = (settings: Fields) => {
  const color = readHex(settings.onsiteButtonPrimaryColor);
  const radii = radiiOf(
    settings.onsiteButtonBorderShape ?? settings.borderShape
  );
  return write(tag, {
    ...Object.fromEntries(
      Object.entries(radii).filter(([name]) => name.startsWith("button-"))
    ),
    "button-primary": color,
    "primary-color": color,
    "text-primary-inverse": readHex(settings.onsiteButtonPrimaryTextColor),
  });
};

/** The suggestions of Adaptive Search that stand in the pages of the store. */
export const startGuideElements = (hub: Hub) => {
  const { guide, signal } = hub;
  fillElements(
    signal,
    tag,
    ["search-query", "show-heading"],
    (node, own) => fill(hub, node, own),
    (node) => node.hasAttribute("keep-mounted")
  );
  const start = async () => {
    const settings = guide.isEnabled ? await guide.read() : undefined;
    if (!settings || signal.aborted) {
      return;
    }
    addStyle(
      signal,
      "data-klaviyo-concierge-onsite-button-styles",
      writeButtons(settings)
    );
    const own = textOf(settings.customCss)?.trim();
    if (own) {
      const style = scopedStyle(tag, own);
      style.dataset.klaviyoConciergeCustomCss = "";
      document.head.append(style);
      signal.addEventListener("abort", () => style.remove(), { once: true });
    }
    if (await guide.admits()) {
      startSearchPanel(signal, settings);
    }
  };
  void start();
};
