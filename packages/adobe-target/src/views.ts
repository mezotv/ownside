import { groupBy } from "./data.js";
import { createProposition, schemas } from "./propositions.js";
import type { Proposition } from "./propositions.js";

type Views = Map<string, Proposition[]>;

const viewIn = (views: Views, name: string) => {
  const found = views.get(name.toLowerCase());
  // A view without offers still counts as shown.
  return (
    found ?? [
      createProposition(
        {
          items: [{ schema: schemas.defaultContent }],
          scope: name,
          scopeDetails: { characteristics: { scopeType: "view" } },
        },
        { visible: false }
      ),
    ]
  );
};

/** Keep the offers of later views, which arrive with the first request. */
export const createViews = () => {
  let started = false;
  let latest: Promise<Views> = Promise.resolve(new Map());
  return {
    async get(name: string) {
      return viewIn(await latest, name);
    },
    /** Announce new offers, so that readers wait for them. */
    refresh(name: string | undefined) {
      const { promise, resolve } = Promise.withResolvers<Views>();
      const previous = latest;
      started = true;
      latest = (async () =>
        new Map([...(await previous), ...(await promise)]))();
      return {
        cancel: () => resolve(new Map()),
        update(propositions: Proposition[]) {
          const views = groupBy(
            propositions.filter(({ scope }) => scope),
            ({ scope }) => String(scope).toLowerCase()
          );
          resolve(views);
          return name ? viewIn(views, name) : [];
        },
      };
    },
    get started() {
      return started;
    },
  };
};
