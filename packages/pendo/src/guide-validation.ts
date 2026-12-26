import type { Fields, Value } from "@ownside/core/values";
import { isFields, isText } from "@ownside/core/values";

import type { Guide, Step } from "./guide-types.js";
import type { PageEvents, PageValue } from "./page-events.js";

/** Every value inside a record, with its path, in the order of the paths. */
const flat = (fields: Fields, before = ""): [string, Value][] =>
  Object.entries(fields)
    .flatMap(([name, value]): [string, Value][] =>
      isFields(value)
        ? flat(value, `${before}${name}.`)
        : [[`${before}${name}`, value]]
    )
    .toSorted(([first], [second]) => (first < second ? -1 : 1));
const longestName = 54;
/** The name of a content file, which holds a checksum of what is in it. */
export const fileOf = (value: Value) => {
  const address = isText(value) ? URL.parse(value, location.href) : null;
  const name = address?.pathname.split("/").at(-1)?.split(".")[0] ?? "";
  return name.length > longestName ? name.slice(28, 55) : name;
};
/** What the content of a step depends on. A page can keep a list of these. */
export const signatureOf = ({ attributes, data }: Step): Value[] => {
  if (data.domUrl) {
    return [
      ["content", fileOf(data.contentUrl)],
      ["contentCss", fileOf(data.contentUrlCss)],
      ["contentJs", fileOf(data.contentUrlJs)],
      ["dom", fileOf(data.domUrl)],
      ["domJsonp", fileOf(data.domJsonpUrl)],
    ].filter(([, name]) => name);
  }
  const { variables } = attributes;
  const values = isFields(variables) ? flat(variables) : [];
  return [
    ["content", data.content],
    ...(values.length > 0 ? [["variables", values]] : []),
  ];
};
export const guideSignature = (guide: Guide) =>
  guide.steps.map((step) => signatureOf(step));

/** Ask the page whether it knows the content of a guide, once for each version. */
export const createGuideValidation = (
  pageEvents: PageEvents,
  handleOf: (guide: Guide) => PageValue
) => {
  const asked = new Map<string, Promise<PageValue[]>>();
  const accepted = new WeakSet<Guide>();
  return {
    accepts: (guide: Guide) =>
      !pageEvents.follows("validateGuide") || accepted.has(guide),
    /** False when a listener refuses the guide. */
    async check(guide: Guide) {
      if (!pageEvents.follows("validateGuide")) {
        return true;
      }
      const signature = JSON.stringify(guideSignature(guide));
      const key = `${guide.id}-${signature}`;
      const answer =
        asked.get(key) ??
        pageEvents.triggerAsync("validateGuide", signature, handleOf(guide));
      asked.set(key, answer);
      try {
        await answer;
        accepted.add(guide);
        return true;
      } catch {
        return false;
      }
    },
  };
};
export type GuideValidation = ReturnType<typeof createGuideValidation>;
