import { fieldsOf, isFields } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import type { Recommendation } from "./recommendation-reports.js";
import type { Recommendations } from "./recommendations.js";
import type { Runtime } from "./runtime.js";
import type { PageContext } from "./site.js";

type Registered = (problem?: Value) => void;

const contextProblem = (context: Partial<PageContext> | undefined) => {
  if (!context) {
    return "Missing RecommendationContext";
  }
  if (!context.type) {
    return "RecommendationContext without type";
  }
  const needsData = !["HOMEPAGE", "OTHER"].includes(context.type);
  return needsData && !(context.data instanceof Object)
    ? "RecommendationContext without data"
    : "";
};
const slotProblem = (slot: Value, index: number) => {
  if (!isFields(slot)) {
    return `ServerData with incompatible type for slot at position ${index}`;
  }
  if (!isFields(slot.item)) {
    return `ServerData with incompatible type in slots for item at position ${index}`;
  }
  if (!slot.strId) {
    return `ServerData  with no strId in slots at position ${index}`;
  }
  if (!slot.item.sku) {
    return `ServerData slot with no sku in slots at position ${index}`;
  }
  return slot.md ? "" : `ServerData with no md in slots at position ${index}`;
};
const answerProblem = ({ fId, slots, wId }: Recommendation) => {
  if (!wId) {
    return "ServerData without wId";
  }
  if (!fId) {
    return "ServerData without fId";
  }
  return Array.isArray(slots)
    ? (slots.map(slotProblem).find(Boolean) ?? "")
    : "ServerData with incompatible type slots";
};
/** The products on the page must be the ones that the server chose. */
const pageProblem = (root: HTMLElement, { slots, wId }: Recommendation) => {
  if (root.dataset.dyWidgetId !== String(wId)) {
    return "ServerData and widget Id are not correlated";
  }
  const known = new Set(
    (Array.isArray(slots) ? slots : []).map((slot) =>
      String(fieldsOf(fieldsOf(slot).item).sku)
    )
  );
  const extra = [
    ...root.querySelectorAll<HTMLElement>("[data-dy-product-id]"),
  ].find(({ dataset }) => !known.has(dataset.dyProductId ?? ""));
  return extra
    ? `Product ${extra.dataset.dyProductId} on DOM and not in serverData`
    : "";
};

/** Report on recommended products that the site's own server drew. */
export const registerElements =
  (runtime: Runtime, recommendations: Recommendations) =>
  (
    target: HTMLElement | string,
    given: PageContext | "" | undefined,
    answer: Recommendation,
    done?: Registered
  ) => {
    const context = given || runtime.context();
    let problem = contextProblem(context) || answerProblem(answer);
    if (!problem) {
      const root =
        target instanceof HTMLElement
          ? target
          : document.querySelector<HTMLElement>(target);
      problem = root
        ? pageProblem(root, answer)
        : `Could not find ${String(target)}`;
      if (root && !problem) {
        recommendations.follow(root, answer, { ...context });
      }
    }
    if (problem) {
      done?.(problem);
    } else {
      done?.();
    }
  };
