import { later } from "@ownside/core/client";
import type { Fields } from "@ownside/core/values";
import { textOf } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";
import { trapFocus } from "@ownside/widget/focus";

import { nestedController } from "../../forms/scope.js";
import type { Hub } from "../context.js";
import { colorsOf, radiiOf, readHex, shades, write } from "../look.js";
import { lockPage } from "../page-lock.js";
import { box, iconButton } from "../parts.js";
import { coverOthers } from "../popover.js";
import type { Guide } from "./guide.js";
import { buildResults } from "./results-view.js";
import { Results } from "./results.js";
import { firstStep, narrow, searchOf, widen } from "./steps.js";
import type { Start, Step } from "./steps.js";

const leaveTime = 250;

const withFallback = (name: string | undefined) =>
  name && name !== "inherit" ? `${name}, sans-serif` : undefined;

/** The look that a merchant chose for the window with the results. */
const writeLook = (settings: Fields) => {
  const background = readHex(settings.backgroundColor);
  const button = readHex(settings.buttonPrimaryColor);
  const heading = readHex(settings.headingFontColor);
  const headingFont = withFallback(textOf(settings.headingFontFamily));
  const text = readHex(settings.paragraphFontColor);
  const colors = Object.entries(colorsOf(text, heading)).filter(([name]) =>
    name.startsWith("heading") ? heading : text
  );
  const radii = Object.entries(radiiOf(settings.borderShape)).filter(([name]) =>
    /^(?:button|thumbnail)-/u.test(name)
  );
  return write(
    ".kl-hub-concierge.kl-hub-surface-content,.kl-hub-concierge .kl-hub-surface-content",
    {
      ...Object.fromEntries(radii),
      ...Object.fromEntries(colors),
      ...(background ? shades(background) : undefined),
      "background-content": background,
      "button-primary": button,
      "font-family": withFallback(textOf(settings.paragraphFontFamily)),
      "font-weight-heading": headingFont && 700,
      "heading-font-family": headingFont,
      "primary-color": button,
      "text-primary-inverse": readHex(settings.buttonPrimaryTextColor),
    }
  );
};

/** The window with the products that Adaptive Search found. */
export class GuideWindow {
  private controller: AbortController | undefined;
  private dialog: HTMLElement | undefined;
  private readonly guide: Guide;
  private readonly hub: Hub;
  private request = 0;
  private search: AbortController | undefined;
  private readonly content = box("k-guide-content");

  constructor(hub: Hub, guide: Guide) {
    this.guide = guide;
    this.hub = hub;
  }

  /** Show the window for something that the visitor looks for. */
  async open(start: Start) {
    this.request += 1;
    const { request } = this;
    const [isAllowed, settings] = await Promise.all([
      this.guide.admits(),
      this.guide.readSoon(),
    ]);
    if (!isAllowed || this.hub.signal.aborted || request !== this.request) {
      return;
    }
    if (!this.controller) {
      this.show(settings);
    }
    this.begin(start);
  }

  private show(settings: Fields | undefined) {
    const { hub } = this;
    const controller = nestedController(hub.signal);
    this.controller = controller;
    const close = iconButton(
      "close",
      hub.say("customerHub.concierge.close_Gx5Rk"),
      () => controller.abort()
    );
    const dialog = element(
      "div",
      {
        "aria-label": hub.say("customerHub.concierge.eyebrow_Tm2Rw"),
        "aria-modal": "true",
        class:
          "kl-hub-dialog atlas-dialog kl-hub-surface-content kl-hub-concierge k-placed",
        role: "dialog",
        tabindex: -1,
      },
      settings ? element("style", {}, writeLook(settings)) : undefined,
      box("k-guide-head", close),
      this.content
    );
    this.dialog = dialog;
    const veil = box("kl-hub-modal-veil k-guide-veil", dialog);
    const portal = element("div", {}, veil);
    document.body.append(portal);
    dialog.getBoundingClientRect();
    veil.classList.add("kl-hub-modal-veil--opened");
    const uncover = coverOthers(portal);
    const untrap = trapFocus(dialog);
    const unlock = lockPage();
    close.focus({ preventScroll: true });
    veil.addEventListener("pointerdown", ({ target }) => {
      if (target === veil) {
        controller.abort();
      }
    });
    dialog.addEventListener("keydown", (event) => {
      if (event.key === "Escape") {
        event.stopPropagation();
        controller.abort();
      }
    });
    controller.signal.addEventListener(
      "abort",
      () => {
        this.controller = undefined;
        this.search?.abort();
        uncover();
        untrap();
        unlock();
        portal.setAttribute("inert", "");
        veil.classList.remove("kl-hub-modal-veil--opened");
        if (hub.signal.aborted) {
          portal.remove();
          return;
        }
        later(hub.signal, leaveTime, () => portal.remove());
        hub.signal.addEventListener("abort", () => portal.remove(), {
          once: true,
        });
      },
      { once: true }
    );
  }

  /** Start over with something new, and follow how the visitor narrows it. */
  private begin(start: Start) {
    const { reporter } = this.hub;
    let step = firstStep(start);
    let searchId = crypto.randomUUID();
    let lastFilter = 0;
    const note = (next: Step) => {
      reporter.trackSearch(
        next.previous
          ? "Adaptive Search Refined Search"
          : "Adaptive Search Searched",
        {
          "Query Length": next.query.length,
          "Search ID": searchId,
          ...(next.previous && { "Refine Count": next.filters.length }),
        }
      );
    };
    const move = (next: Step | undefined) => {
      step = next;
      searchId = crypto.randomUUID();
      if (step) {
        note(step);
      }
      // oxlint-disable-next-line no-use-before-define -- The two call each other.
      run();
    };
    const run = () => {
      const results = this.follow(start, step, searchId, {
        refine: (text) => {
          lastFilter += 1;
          const next = narrow(step, text, lastFilter, results.refineWith);
          if (next === step) {
            run();
          } else {
            move(next);
          }
        },
        remove: (id) => {
          if (step) {
            move(widen(step, id) ?? firstStep(start));
          }
        },
      });
    };
    if (step) {
      note(step);
    }
    run();
  }

  private follow(
    start: Start,
    step: Step | undefined,
    searchId: string,
    actions: { refine: (text: string) => void; remove: (id: number) => void }
  ) {
    const { controller, guide, hub } = this;
    const results = new Results();
    this.search?.abort();
    const own = nestedController(controller?.signal ?? hub.signal);
    this.search = own;
    const { node, update } = buildResults(hub, own.signal, {
      ...actions,
      filters: step?.filters ?? [],
      query: step?.query ?? "",
      results,
      searchId,
    });
    this.content.replaceChildren(node);
    if (document.activeElement === document.body) {
      this.dialog?.focus({ preventScroll: true });
    }
    void results.follow(guide, searchOf(start, step), own.signal, update);
    return results;
  }
}
