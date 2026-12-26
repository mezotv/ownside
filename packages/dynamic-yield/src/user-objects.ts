import type { Value } from "@ownside/core/values";

import type { Experiments } from "./experiments.js";
import { decodeText } from "./parameters.js";
import type { Runtime } from "./runtime.js";

export interface UserObject {
  conditionId: number;
  conditionName: string;
  objectId: number;
  objectName: string;
  objectType: string;
  variationIds: number[];
  variations: string[];
}
const kinds = [
  "SmartObject - Single",
  "SmartObject - Slider",
  "SmartObject - ItemList",
  "SmartAction - Overlay",
  "SmartAction - Notification",
  "SmartAction - Javascript Action",
];
const hidden = ["_dy_collection_inject", "Smart_Action_For_Placement_"];

/** The campaigns and variations that this visitor was given. */
export const userObjects = (
  { data }: Runtime,
  experiments: Experiments
): UserObject[] => {
  const campaigns = Object.entries(data.otags ?? {});
  const owners = new Map(
    campaigns.flatMap(([campaign, { name, rules }]) =>
      rules.flatMap(({ smartObject }) =>
        Object.keys(smartObject.variations).map(
          (variation) => [variation, { campaign, name, smartObject }] as const
        )
      )
    )
  );
  const found = new Map<string, UserObject>();
  for (const id of Object.keys(data.oexps ?? {})) {
    for (const text of experiments.stored(id)?.variations.split(",") ?? []) {
      const variation = text.split(":")[1] ?? "";
      const owner = owners.get(variation);
      if (owner && !hidden.some((name) => owner.name.includes(name))) {
        const { campaign, name, smartObject } = owner;
        const entry = found.get(campaign) ?? {
          conditionId: smartObject.id,
          conditionName: decodeText(smartObject.name),
          objectId: Number(campaign),
          objectName: name,
          objectType: kinds[smartObject.objectType] ?? "SmartObject",
          variationIds: [],
          variations: [],
        };
        entry.variationIds.push(Math.trunc(Number(variation)));
        entry.variations.push(
          decodeText(smartObject.variations[variation]?.name)
        );
        found.set(campaign, entry);
      }
    }
  }
  return [...found.values()].toSorted(
    (left, right) => left.objectId - right.objectId
  );
};

/** What page view reports say when the page is one of Dynamic Yield's own. */
export const landingPage = (
  runtime: Runtime,
  experiments: Experiments,
  page: Value
) => {
  if (!page || page === "false") {
    return "false";
  }
  const shown = userObjects(runtime, experiments).find(
    ({ objectId }) => objectId === page
  );
  return JSON.stringify({ pageId: page, varId: shown?.variationIds[0] });
};
