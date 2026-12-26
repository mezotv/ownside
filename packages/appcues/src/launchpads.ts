import { later } from "@ownside/core/client";
import { fieldsOf, listOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Api } from "./api.js";
import type { Corner } from "./checklist-view.js";
import type { Hub } from "./hub.js";
import { createChecklistWrapper } from "./launchpad-button.js";
import type { ListServices } from "./launchpad-flows.js";
import { createFlowsList } from "./launchpad-flows.js";
import { createHeader } from "./launchpad-header.js";
import { createPage } from "./launchpad-page.js";
import { defineElement } from "./launchpad-parts.js";
import { createReference } from "./launchpad-reference.js";
import { createResults } from "./launchpad-results.js";
import { createStack } from "./launchpad-stack.js";
import type { Transport } from "./transport.js";

const buttonPlace = "launchpad-button-wrapper";
const confirmLimit = 100;
const searchInterval = 100;
const searchTries = 11;

const toFields = (event: Event) =>
  // SAFETY: Only elements and traits of this package send these events, with an object.
  fieldsOf((event as CustomEvent<Fields>).detail);
/** Where the button of a launchpad is, in the words that checklists use. */
const cornerOf = (launchpad: Fields) => {
  const place = listOf(fieldsOf(listOf(launchpad.steps)[0]).traits)
    .map(fieldsOf)
    .filter(({ type }) => type === "@appcues/floating")
    .map(({ config }) => fieldsOf(config))
    .find(({ target }) => fieldsOf(target).selector === buttonPlace);
  return place
    ? {
        at: { x: Number(place.xOffset ?? 0), y: Number(place.yOffset ?? 0) },
        position: `${String(place.yPosition)} ${String(place.xPosition)}`,
      }
    : undefined;
};

// The browser keeps an element's class for good, so the classes ask for the current client.
let current: ListServices | undefined;

interface LaunchpadParts {
  api: Api;
  checklists: {
    isExpanded: (id: string) => boolean;
    setExpanded: (id: string, isExpanded: boolean) => void;
    share: (corner?: Corner) => void;
  };
  running: () => Fields | undefined;
  user: () => Promise<Fields>;
}

/** What launchpads share with the rest of the client: their elements, the search and the corner. */
export const createLaunchpads = (
  hub: Hub,
  transport: Transport,
  { api, checklists, running, user }: LaunchpadParts
) => {
  const { signal } = hub;
  const services: ListServices = {
    async flows(orderBy) {
      const { userId } = await user();
      const answer = userId ? await api.launchpad(orderBy) : undefined;
      if (!answer || !Array.isArray(answer.contents)) {
        // Without a known visitor there is no list, which is not the same as an empty one.
        throw new Error("Appcues has no list of flows for this visitor");
      }
      return listOf(answer.contents).map(fieldsOf);
    },
  };
  current = services;
  signal.addEventListener(
    "abort",
    () => {
      if (current === services) {
        current = undefined;
      }
    },
    { once: true }
  );

  // Answers do not name the launchpad that asked, so they are taken in order.
  let asking: string[] = [];
  const answerTo = () => {
    const [id] = asking;
    asking = asking.slice(1);
    return id;
  };
  window.addEventListener(
    "appcues:launchpad_search",
    (event) => {
      const { experienceId, integrationId, query } = toFields(event);
      asking = [...asking, String(experienceId)];
      void transport.search({
        experience_id: experienceId,
        integration_id: integrationId,
        query,
      });
    },
    { signal }
  );

  // The first answers of both kinds are compared at once. An answer can also be empty.
  let lists: Fields[] | undefined;
  let launchpads: Fields[] | undefined;
  let hasMet = false;
  let turn = new AbortController();
  /** Offer the checklist to the button of the launchpad until it takes it. */
  const offer = (checklist: Fields, own: AbortSignal) => {
    const items = listOf(checklist.items).map(fieldsOf);
    const confirmed = new AbortController();
    window.addEventListener(
      "appcues:confirm_checklist_ready",
      () => confirmed.abort(),
      { once: true, signal: confirmed.signal }
    );
    window.dispatchEvent(
      new CustomEvent("appcues:checklist_ready", {
        detail: {
          completedItems: items.filter(({ state }) => state === "complete")
            .length,
          id: checklist.id,
          name: fieldsOf(checklist.text_tokens).beacon_text,
          totalItems: items.length,
        },
      })
    );
    if (!confirmed.signal.aborted) {
      later(own, confirmLimit, () => {
        confirmed.abort();
        offer(checklist, own);
      });
    }
  };
  const meet = (checklist?: Fields, other?: Fields) => {
    hasMet = true;
    turn.abort();
    turn = new AbortController();
    const corner = other ? cornerOf(other) : undefined;
    const position = textOf(fieldsOf(checklist?.styles).position);
    if (checklist && corner && corner.position === position?.toLowerCase()) {
      checklists.share(corner.at);
      offer(checklist, AbortSignal.any([signal, turn.signal]));
    } else {
      checklists.share();
      window.dispatchEvent(new CustomEvent("appcues:checklist_close"));
    }
  };
  const meetFirst = () => {
    if (lists && launchpads) {
      meet(lists[0], launchpads[0]);
    }
  };
  /** The launchpad of the same answer needs a moment to start. */
  const find = (own: Fields[], tries: number) => {
    later(signal, searchInterval, () => {
      const found = running();
      if (lists !== own) {
        return;
      }
      if (found) {
        meet(own[0], found);
      } else if (tries > 1) {
        find(own, tries - 1);
      }
    });
  };
  window.addEventListener(
    "appcues:toggle_checklist",
    (event) => {
      const { checklistId, forceClose } = toFields(event);
      const id = String(checklistId);
      if (forceClose || checklists.isExpanded(id)) {
        checklists.setExpanded(id, false);
      } else {
        window.dispatchEvent(new CustomEvent("appcues:launchpad_close"));
        checklists.setExpanded(id, true);
      }
    },
    { signal }
  );

  return {
    /** Launchpads use elements that no page has by itself. */
    define() {
      defineElement("appcues-use-ref", createReference);
      defineElement("appcues-flows-list", () => createFlowsList(() => current));
      defineElement("appcues-checklist-wrapper", createChecklistWrapper);
      defineElement("appcues-page", createPage);
      defineElement("appcues-navigation-stack", createStack);
      defineElement("appcues-search-header", createHeader);
      defineElement("appcues-search-results", createResults);
    },
    onChecklists(data: Fields[]) {
      lists = data;
      if (hasMet) {
        find(data, searchTries);
      } else {
        meetFirst();
      }
    },
    onExperiences(items: Fields[]) {
      launchpads = items.filter(({ type }) => type === "launchpad");
      if (!hasMet) {
        meetFirst();
      }
    },
    /** Hand the answer of a search to the launchpad that asked. */
    onSearch({ request_id: _request, status, type: _type, ...detail }: Fields) {
      const id = answerTo();
      if (id === undefined) {
        return;
      }
      window.dispatchEvent(
        status === "error"
          ? new CustomEvent(`appcues:launchpad_search_error:${id}`)
          : new CustomEvent(`appcues:launchpad_search_response:${id}`, {
              detail,
            })
      );
    },
  };
};
export type Launchpads = ReturnType<typeof createLaunchpads>;
