import { element } from "@ownside/widget/dom";

import { buildCarousel } from "../carousel.js";
import type { Hub } from "../context.js";
import { bone, box, heading, hidden, paragraph, spinner } from "../parts.js";
import { buildFilterBar } from "./filter-bar.js";
import { buildOfferCard } from "./offer-card.js";
import { buildRefineForm } from "./refine-form.js";
import type { Group, Offer, Results } from "./results.js";
import type { Filter } from "./steps.js";

export interface ResultsParts {
  filters: Filter[];
  query: string;
  refine: (text: string) => void;
  remove: (id: number) => void;
  results: Results;
  searchId: string;
}

const eyebrow = ({ say }: Hub) =>
  paragraph("tiny", say("customerHub.concierge.eyebrow_Tm2Rw"), {
    className: "k-guide-eyebrow",
  });

const drawWaiting = (hub: Hub) =>
  element(
    "header",
    { class: "k-guide-top" },
    eyebrow(hub),
    bone(40, "70%"),
    element(
      "div",
      { class: "k-guide-lines", role: "status" },
      hidden(hub.say("customerHub.concierge.loading_Hq4Zt")),
      bone(16, "94%"),
      bone(16, "62%")
    )
  );

/** The products of a group side by side, with the reason for each below it. */
const drawOffers = (
  hub: Hub,
  signal: AbortSignal,
  name: string,
  offers: Offer[],
  searchId: string
) => {
  const { say } = hub;
  const { controls, track } = buildCarousel(
    say,
    signal,
    offers.map(({ product, reason }) =>
      box(
        "k-guide-offer",
        buildOfferCard(hub, signal, product, searchId),
        reason
          ? paragraph("small", reason, { className: "k-secondary" })
          : undefined
      )
    ),
    {
      next: say("customerHub.concierge.nextProducts_Wb8Qs"),
      previous: say("customerHub.concierge.previousProducts_Dn3Lv"),
    }
  );
  track.className = "k-guide-track";
  return [box("k-row k-between k-gap-8", heading(3, name), controls), track];
};

/** Shows results, and more of them as they arrive. What the visitor types stays. */
export const buildResults = (
  hub: Hub,
  signal: AbortSignal,
  { filters, query, refine, remove, results, searchId }: ResultsParts
) => {
  const { say } = hub;
  const note = (
    name: "noResults_Vb6Ns" | "partialFailure_Rk4Vn" | "unavailable_Pz8Kc"
  ) =>
    paragraph("normal", say(`customerHub.concierge.${name}`), {
      className: "k-secondary",
    });
  const root = box("k-guide-results");
  const title = element("h2", {
    class: "kl-hub-text kl-hub-heading kl-hub-h2 k-guide-title",
  });
  const groups = box("k-guide-groups");
  const notes = box("k-contents");
  const drawn = new Map<number, { group: Group; node: HTMLElement }>();
  let bar: ReturnType<typeof buildFilterBar> | undefined;

  const drawGroup = (group: Group) => {
    const { name, offers, position } = group;
    const known = drawn.get(position);
    if (known?.group === group) {
      return known.node;
    }
    const node = element(
      "section",
      {
        "aria-busy": offers ? undefined : "true",
        "aria-label": name,
        class: "k-guide-group",
      },
      ...(offers
        ? drawOffers(hub, signal, name, offers, searchId)
        : [heading(3, name), box("k-guide-spinner", spinner())])
    );
    drawn.set(position, { group, node });
    return node;
  };

  const writeGroups = () => {
    const shown = results.inOrder.filter(({ offers }) =>
      offers ? offers.length > 0 : results.state !== "error"
    );
    const nodes = shown.map(drawGroup);
    // oxlint-disable-next-line unicorn/no-useless-spread -- The list can change in the loop.
    for (const child of [...groups.children]) {
      if (!nodes.some((node) => node === child)) {
        child.remove();
      }
    }
    for (const [index, node] of nodes.entries()) {
      if (groups.children[index] !== node) {
        // oxlint-disable-next-line unicorn/prefer-modern-dom-apis -- The place can be the end of the list.
        groups.insertBefore(node, groups.children[index] ?? null);
      }
    }
    if (results.state === "error") {
      notes.replaceChildren(
        note(nodes.length > 0 ? "partialFailure_Rk4Vn" : "unavailable_Pz8Kc")
      );
    } else if (results.state === "done" && nodes.length === 0) {
      notes.replaceChildren(note("noResults_Vb6Ns"));
    }
  };

  const drawFailure = () => {
    const form = buildRefineForm(hub, results, refine);
    form.rest(false);
    root.classList.add("k-guide-failure");
    root.replaceChildren(form.node, note("unavailable_Pz8Kc"));
  };

  const update = () => {
    if (!results.isUnderstood && results.state === "error") {
      drawFailure();
      return;
    }
    if (!results.isUnderstood && results.state === "loading") {
      root.replaceChildren(drawWaiting(hub));
      return;
    }
    title.textContent =
      results.title || String(results.refineWith?.conciergeQuery ?? query);
    if (!bar) {
      bar = buildFilterBar(hub, results, filters, { refine, remove });
      root.replaceChildren(
        element(
          "header",
          { class: "k-guide-top" },
          eyebrow(hub),
          title,
          results.subtitle
            ? paragraph("normal", results.subtitle, {
                className: "k-secondary",
              })
            : undefined
        ),
        bar.node,
        groups,
        notes
      );
    }
    bar.rest(results.state === "loading");
    writeGroups();
  };
  update();
  return { node: root, update };
};
