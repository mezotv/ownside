import { element } from "@ownside/widget/dom";

import { nextNumber } from "../../forms/ids.js";
import type { Hub } from "../context.js";
import { box, button, iconButton, inline, paragraph } from "../parts.js";
import { buildRefineForm } from "./refine-form.js";
import type { Results } from "./results.js";
import type { Filter } from "./steps.js";

/** The filters of a search, and a panel to add another one. */
export const buildFilterBar = (
  hub: Hub,
  results: Results,
  filters: Filter[],
  {
    refine,
    remove,
  }: { refine: (text: string) => void; remove: (id: number) => void }
) => {
  const { say } = hub;
  const id = `k-filters-${nextNumber()}`;
  const resting: HTMLButtonElement[] = [];
  let isOpen = false;
  const submit = (text: string) => {
    // oxlint-disable-next-line no-use-before-define -- It runs after the setup.
    show(false);
    refine(text);
  };
  const chips = filters.map((filter) => {
    const node = iconButton(
      "close",
      say("customerHub.concierge.removeFilter_Hw4Pz", { filter: filter.text }),
      () => remove(filter.id),
      { size: "tiny" }
    );
    resting.push(node);
    return element(
      "li",
      { class: "k-guide-chip" },
      inline("small", filter.text),
      node
    );
  });
  const toggle = button(say("customerHub.concierge.addFilter_Yv2Kt"), {
    className: "k-guide-toggle",
    icon: "plus",
    // oxlint-disable-next-line no-use-before-define -- It runs after the setup.
    onClick: () => show(!isOpen),
    size: "small",
    variant: "secondary",
  });
  toggle.setAttribute("aria-controls", id);
  const form = buildRefineForm(hub, results, submit);
  const picks = results.examples.map((example) => {
    const node = button(example, {
      onClick: () => submit(example),
      size: "small",
      variant: "secondary",
    });
    if (node instanceof HTMLButtonElement) {
      resting.push(node);
    }
    return element("li", {}, node);
  });
  const panel = box(
    "k-guide-panel",
    paragraph("small", say("customerHub.concierge.filterPanelLabel_Nf8Rs")),
    form.node,
    picks.length > 0
      ? element(
          "ul",
          {
            "aria-label": say("customerHub.concierge.quickPicks_Bt6Wn"),
            class: "k-guide-list",
          },
          ...picks
        )
      : undefined
  );
  panel.id = id;
  const node = box(
    "k-guide-filters",
    box(
      "k-row k-gap-8 k-wrap",
      paragraph("tiny", say("customerHub.concierge.filtersLabel_Qm3Hc"), {
        className: "k-guide-caption",
      }),
      chips.length > 0
        ? element("ul", { class: "k-guide-chips" }, ...chips)
        : paragraph("tiny", say("customerHub.concierge.filtersNone_Lp9Xd")),
      toggle
    )
  );
  const show = (next: boolean) => {
    isOpen = next;
    toggle.setAttribute("aria-expanded", String(isOpen));
    if (isOpen) {
      node.append(panel);
    } else {
      panel.remove();
    }
  };
  show(false);
  return {
    node,
    rest: (isResting: boolean) => {
      form.rest(isResting);
      for (const control of resting) {
        control.toggleAttribute("disabled", isResting);
      }
    },
  };
};
