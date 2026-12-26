import type { Guide, GuideList, Step } from "./guide-types.js";

const names = ["pendo", "c__pendo", "step", "pendo_once"];
const parametersOf = ({ hash, search }: Location) => {
  const own = new URLSearchParams(search);
  const mark = hash.indexOf("?");
  if (own.has("pendo") || mark === -1) {
    return own;
  }
  const more = new URLSearchParams(hash.slice(mark + 1));
  for (const [name, value] of more) {
    own.set(name, value);
  }
  return own;
};
/** A link can name the guide to show: `?pendo=<guide>&step=<step>`. */
export const guideInLink = (
  guides: GuideList
): { guide: Guide; step: Step | undefined } | undefined => {
  const parameters = parametersOf(location);
  const guide = guides.find(
    parameters.get("pendo") ?? parameters.get("c__pendo") ?? undefined
  );
  return guide && !guide.shownFromLink
    ? {
        guide,
        step: guide.steps.find(({ id }) => id === parameters.get("step")),
      }
    : undefined;
};
/** Links with `pendo_once` lose their parameters, so that a reload shows nothing. */
export const cleanLink = () => {
  const parameters = parametersOf(location);
  if (!parameters.get("pendo_once")) {
    return;
  }
  for (const name of names) {
    parameters.delete(name);
  }
  history.replaceState(
    {},
    document.title,
    `${location.pathname}?${parameters}`
  );
};
