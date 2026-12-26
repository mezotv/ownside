import { fieldsOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Config } from "./config.js";
import { attributeOf, parentOf } from "./elements.js";
import type { ClickDraft } from "./extension.js";
import type { Item, ScopeType } from "./propositions.js";
import { matches } from "./selectors.js";

const interactAttribute = "data-aep-interact-id";
const labelAttribute = "data-aep-click-label";
const tokenAttribute = "data-aep-click-token";

/** What happened to propositions, as `propositionEventType` reports it. */
export type PropositionEvent =
  | "dismiss"
  | "display"
  | "interact"
  | "suppressDisplay"
  | "trigger";
export const eventTypes = {
  dismiss: "decisioning.propositionDismiss",
  display: "decisioning.propositionDisplay",
  interact: "decisioning.propositionInteract",
  suppressDisplay: "decisioning.propositionSuppressDisplay",
  trigger: "decisioning.propositionTrigger",
} satisfies Record<PropositionEvent, string>;
export const isPropositionEvent = (name: string): name is PropositionEvent =>
  Object.hasOwn(eventTypes, name);

export const decisionsOf = (
  propositions: Fields[],
  events: PropositionEvent[],
  propositionAction?: Fields
): Fields => ({
  _experience: {
    decisioning: {
      propositionEventType: Object.fromEntries(events.map((name) => [name, 1])),
      propositions,
      ...(propositionAction && { propositionAction }),
    },
  },
});

interface Interaction {
  items: Set<string>;
  notification: Fields;
  scopeType: ScopeType;
}
interface ClickMeta {
  label: string | undefined;
  notification: Fields;
  scopeType: ScopeType;
}
interface Collected {
  label?: string | undefined;
  propositions: Fields[];
  token?: string | undefined;
  viewName?: string | undefined;
}

// Offers of all instances share the attribute, so they need separate numbers.
let lastNumber = 0;

const providerOf = (notification: Fields) =>
  String(fieldsOf(notification["scopeDetails"])["decisionProvider"]);
const viewNameOf = (metas: Pick<ClickMeta, "notification" | "scopeType">[]) => {
  const view = metas.find(({ scopeType }) => scopeType === "view");
  return view && textOf(view.notification["scope"]);
};
const ancestry = (element: Element) => {
  const path: Element[] = [];
  let current: Element | null = element;
  while (current && current !== document.documentElement) {
    path.push(current);
    current = parentOf(current);
  }
  return path;
};
const firstValue = (path: Element[], name: string) => {
  for (const element of path) {
    const value = attributeOf(element, name);
    if (value) {
      return value;
    }
  }
};

/** Connect clicks on the page to the offers that the visitor clicked. */
export const createInteractions = ({
  autoCollectPropositionInteractions: modes,
}: Config) => {
  const rendered = new Map<number, Map<string, Interaction>>();
  const tracked = new Map<string, Map<string, ClickMeta>>();

  const fromOffers = (path: Element[]): Collected => {
    const numbers = new Set(
      path
        .map((element) => attributeOf(element, interactAttribute))
        .filter((value) => value !== null && value !== "")
        .map((value) => Math.trunc(Number(value)))
    );
    if (numbers.size === 0) {
      return { propositions: [] };
    }
    const label = firstValue(path, labelAttribute);
    const token = firstValue(path, tokenAttribute);
    const found = new Map<string, Interaction>();
    for (const number of numbers) {
      for (const [id, interaction] of rendered.get(number) ?? []) {
        const known = found.get(id) ?? { ...interaction, items: new Set() };
        known.items = new Set([...known.items, ...interaction.items]);
        found.set(id, known);
      }
    }
    const wanted = [...found.values()].filter(({ notification }) => {
      const mode = modes[providerOf(notification)];
      return (
        mode === "always" ||
        (mode === "decoratedElementsOnly" && Boolean(label || token))
      );
    });
    return {
      label,
      propositions: wanted.map(({ items, notification }) => ({
        ...notification,
        items: [...items].map((id) => ({ id })),
      })),
      token,
      viewName: viewNameOf(wanted),
    };
  };
  const fromSelectors = (path: Element[]): Collected => {
    const collected: Collected = { propositions: [] };
    const depths = { label: Infinity, viewName: Infinity };
    for (const [selector, metas] of tracked) {
      const depth = path.findIndex((element) => matches(selector, element));
      if (depth === -1) {
        continue;
      }
      const all = [...metas.values()];
      const label = all.find((meta) => meta.label)?.label;
      const viewName = viewNameOf(all);
      if (label && depth <= depths.label) {
        depths.label = depth;
        collected.label = label;
      }
      if (viewName && depth <= depths.viewName) {
        depths.viewName = depth;
        collected.viewName = viewName;
      }
      collected.propositions.push(
        ...all.map(({ notification }) => notification)
      );
    }
    const seen = new Set<string>();
    collected.propositions = collected.propositions.filter((proposition) => {
      const key = JSON.stringify(proposition);
      return !seen.has(key) && Boolean(seen.add(key));
    });
    return collected;
  };
  return {
    click({ element, event }: ClickDraft) {
      const path = ancestry(element);
      const offers = fromOffers(path);
      const selectors = fromSelectors(path);
      const propositions = [...offers.propositions, ...selectors.propositions];
      if (propositions.length === 0) {
        return;
      }
      const viewName = offers.viewName || selectors.viewName;
      const label = offers.label || selectors.label;
      const { token } = offers;
      event.mergeXdm({
        eventType: eventTypes.interact,
        ...(viewName && { web: { webPageDetails: { viewName } } }),
      });
      const action = {
        ...(label && { label }),
        ...(token && { tokens: [token] }),
      };
      event.mergeXdm(
        decisionsOf(
          propositions,
          ["interact"],
          label || token ? action : undefined
        )
      );
    },
    /** Mark the elements of an offer, so that a click can name the offer. */
    decorator({ id, label, proposition }: Item) {
      const { notification, scopeType } = proposition;
      const mode = modes[providerOf(notification)];
      return (node: Node) => {
        const collects = mode === "always" || mode === "decoratedElementsOnly";
        if (!collects || !(node instanceof Element)) {
          return;
        }
        const current = node.getAttribute(interactAttribute);
        if (!current) {
          lastNumber += 1;
        }
        const number = current ? Math.trunc(Number(current)) : lastNumber;
        const offers = rendered.get(number) ?? new Map<string, Interaction>();
        const items = offers.get(proposition.id)?.items ?? new Set();
        items.add(id);
        offers.set(proposition.id, { items, notification, scopeType });
        rendered.set(number, offers);
        node.setAttribute(interactAttribute, String(number));
        if (label && !node.getAttribute(labelAttribute)) {
          node.setAttribute(labelAttribute, label);
        }
      };
    },
    /** Remember an offer that only counts clicks on part of the page. */
    follow(selector: string, { label, proposition }: Item) {
      const { id, notification, scopeType } = proposition;
      const metas = tracked.get(selector) ?? new Map<string, ClickMeta>();
      metas.set(id, { label, notification, scopeType });
      tracked.set(selector, metas);
    },
  };
};
export type Interactions = ReturnType<typeof createInteractions>;
