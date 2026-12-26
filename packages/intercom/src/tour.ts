import { later } from "@ownside/core/client";
import { readStorage, writeStorage } from "@ownside/core/storage";
import { isText, listOf, parseValue, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";
import { openModal } from "@ownside/widget/modal";
import { openTooltip } from "@ownside/widget/tooltip";

import { idOf, rowsOf } from "./data.js";
import { findElement, isVisible } from "./page.js";
import type { Services } from "./services.js";
import { isMobile } from "./session.js";
import { siteUrl } from "./settings.js";
import { button, content } from "./ui.js";

/** How a step moves on: with a button, a click on the element, or typed text. */
const progression = { click: 1, type: 2 };
const tourType = 0;
const triedKey = "intercom.tour_triggered_from_url";
const wait = 250;
const patience = 10_000;

interface Shown {
  dispose: () => void;
}
interface Running {
  index: number;
  steps: Fields[];
  tour: Fields;
  view: Shown | undefined;
}

const samePage = (address: string) => {
  if (!URL.canParse(address, window.location.href)) {
    return true;
  }
  const url = new URL(address, window.location.href);
  const { hash, host, pathname } = window.location;
  return (
    url.host === host &&
    url.pathname.replace(/\/$/u, "") === pathname.replace(/\/$/u, "") &&
    (!url.hash || url.hash === hash)
  );
};

const stepsOf = (tour: Fields) => {
  const steps = rowsOf(tour.steps);
  const active = idOf(tour.active_step_id);
  return {
    index: Math.max(
      0,
      steps.findIndex((step) => idOf(step.id) === active)
    ),
    steps,
  };
};

export const createTours = (services: Services) => {
  const { labels, metrics, overlay, session, signal } = services;
  let running: Running | undefined;

  const finish = () => {
    running?.view?.dispose();
    running = undefined;
  };
  signal.addEventListener("abort", finish, { once: true });

  // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
  const facts = ({ index, steps, tour }: Running): Fields => ({
    tour_id: idOf(tour.id),
    tour_step_id: idOf(steps[index]?.id),
    active_step_index: index,
    step_count: steps.length,
  });
  const report = (path: string, extra: Fields = {}) => {
    if (running) {
      const { id, progress_id } = running.tour;
      void session.read(
        `/tours/${idOf(id)}/${path}`,
        { ...extra, progress_id },
        { keepalive: true }
      );
    }
  };
  const stop = () => {
    report("stop");
    finish();
  };
  const fail = (step: Fields) => {
    report("record_failure", {
      failed_selector: step.selector,
      failure_url: session.state.hidesPage
        ? siteUrl(window.location.href)
        : window.location.pathname,
      tour_step_id: step.id,
    });
    finish();
  };

  const advance = () => {
    if (!running) {
      return;
    }
    const { index, steps } = running;
    const last = index === steps.length - 1;
    metrics.add(
      ["clicked", last ? "done" : "next", "tour", null],
      facts(running)
    );
    if (last) {
      report("complete");
      finish();
      return;
    }
    running.index += 1;
    report("progress", { step_id: steps[running.index]?.id });
    // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
    find();
  };

  const draw = (step: Fields, anchor: HTMLElement | null) => {
    const current = running;
    if (!current) {
      return;
    }
    const { index, steps, tour } = current;
    const last = index === steps.length - 1;
    const byPage = [progression.click, progression.type].includes(
      Number(step.progression_behavior)
    );
    const body = element(
      "div",
      { class: "rich" },
      content(step.blocks),
      byPage
        ? null
        : button(
            textOf(step.button_text) ?? (last ? labels.done : labels.next),
            advance,
            "primary"
          ),
      tour.snoozeable
        ? button(labels.later, () => {
            // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
            void session.read("/snooze", {
              object_type: tourType,
              object_id: tour.id,
              instance_id: tour.progress_id,
            });
            finish();
          })
        : null,
      steps.length > 1
        ? element("p", { class: "powered" }, `${index + 1} / ${steps.length}`)
        : null
    );
    const settings = {
      closeLabel: labels.dismiss,
      label: labels.tour,
      onDismiss: stop,
    };
    current.view?.dispose();
    if (anchor) {
      const view = openTooltip(overlay(), anchor, body, {
        ...settings,
        dismissible: true,
        // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
        onAnchorLost: () => find(),
      });
      const listening = new AbortController();
      if (byPage) {
        anchor.addEventListener(
          step.progression_behavior === progression.type ? "input" : "click",
          advance,
          { once: true, signal: listening.signal }
        );
      }
      anchor.scrollIntoView({ block: "center" });
      current.view = {
        dispose() {
          listening.abort();
          view.dispose();
        },
      };
    } else {
      current.view = openModal(overlay(), body, settings);
    }
    metrics.add(["viewed", "tour_step", "tour", null], facts(current));
  };

  /** Wait until the element of the current step is on the page. */
  const find = (waited = 0) => {
    const step = running?.steps[running.index];
    if (!running || !step) {
      return;
    }
    const tour = running;
    const { index } = running;
    const selector = textOf(step.selector);
    const anchor = selector ? findElement(selector) : null;
    if (samePage(textOf(step.url) ?? "") && (!selector || isVisible(anchor))) {
      draw(step, anchor);
      return;
    }
    running.view?.dispose();
    running.view = undefined;
    if (samePage(textOf(step.url) ?? "") && waited >= patience) {
      fail(step);
      return;
    }
    later(signal, wait, () => {
      if (running === tour && tour.index === index) {
        find(waited + wait);
      }
    });
  };

  const begin = (tour: Fields) => {
    const { index, steps } = stepsOf(tour);
    if (running || !steps.length || isMobile()) {
      return;
    }
    running = { index, steps, tour, view: undefined };
    find();
  };
  /** Show a tour that the service offers, when its first element is on the page. */
  const show = (tour: Fields) => {
    const { index, steps } = stepsOf(tour);
    if (running || !steps.length || isMobile()) {
      return;
    }
    const selector = textOf(
      steps.slice(index).find((step) => step.selector)?.selector
    );
    if (selector && !isVisible(findElement(selector))) {
      metrics.add(
        ["received_but_failed_css_evaluation", "tour", "messenger", null],
        {
          tour_id: idOf(tour.id),
        }
      );
      return;
    }
    metrics.add(["received", "tour", "messenger", null], {
      tour_id: idOf(tour.id),
    });
    begin(tour);
  };
  const load = async (id: string) => {
    if (!running && !isMobile()) {
      const tour = await session.read(`/tours/${id}/fetch`);
      return signal.aborted ? undefined : tour;
    }
  };
  const offer = async (id: string) => {
    const tour = await load(id);
    if (tour) {
      show(tour);
    }
  };

  return {
    /** Start the tour that a link names in `product_tour_id`, once per tab. */
    fromAddress() {
      const id = new URLSearchParams(window.location.search).get(
        "product_tour_id"
      );
      const tried = listOf(
        parseValue(readStorage("sessionStorage", triedKey))
      ).filter(isText);
      if (id && /^\d+$/u.test(id) && !tried.includes(id)) {
        writeStorage(
          "sessionStorage",
          triedKey,
          JSON.stringify([...tried, id])
        );
        void offer(id);
      }
    },
    show,
    /** Start a tour that the page or the visitor asked for. */
    async start(id: string) {
      const tour = await load(id);
      if (!tour) {
        return;
      }
      const address = textOf(tour.url) ?? "";
      if (address && !samePage(address)) {
        const url = new URL(address, window.location.href);
        url.searchParams.set("product_tour_id", id);
        services.openLink(url.href, true);
        return;
      }
      begin(tour);
    },
  };
};
