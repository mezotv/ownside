import { fieldsOf, isFields, listOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { cloneFields, isEmpty, mergeInto, valueAt } from "./data.js";

/** What `onBeforeEventSend` receives. Changes to it are sent. */
export interface EventContent {
  data: Fields;
  xdm: Fields;
}
/** Return false to stop an event. */
export type BeforeSend = (content: EventContent) => boolean | undefined;

const shown = "_experience.decisioning.propositions";
const sameProposition = (left: Value, right: Value) => {
  const [first, second] = [fieldsOf(left), fieldsOf(right)];
  return (
    left === right ||
    Boolean(
      first["id"] &&
      first["id"] === second["id"] &&
      first["scope"] &&
      first["scope"] === second["scope"]
    )
  );
};

/** One entry of a request. Page data is merged over the collected context. */
export const createEvent = () => {
  const content: Fields = {};
  let xdm: Fields | undefined;
  let data: Fields | undefined;
  let final = false;
  const merge = (key: string) => (value: Fields | undefined) => {
    if (final) {
      throw new Error(`${key} cannot change after event is finalized.`);
    }
    if (value) {
      mergeInto(content, { [key]: value });
    }
  };
  const preview = () => {
    const current = cloneFields(content);
    mergeInto(current, { ...(xdm && { xdm }), ...(data && { data }) });
    return current;
  };
  const event = {
    content: () => (final ? content : preview()),
    /** Combine both sources. Returns false when the page stops the event. */
    finalize(beforeSend?: BeforeSend) {
      if (final) {
        return true;
      }
      const propositions = [
        ...listOf(valueAt(xdm, shown)),
        ...listOf(valueAt(content["xdm"], shown)),
      ].filter(
        (item, index, items) =>
          items.findIndex((other) => sameProposition(other, item)) === index
      );
      event.mergeXdm(xdm);
      if (propositions.length > 0) {
        mergeInto(content, {
          xdm: { _experience: { decisioning: { propositions } } },
        });
      }
      event.mergeData(data);
      final = true;
      if (!beforeSend) {
        return true;
      }
      const draft: EventContent = {
        data: fieldsOf(content["data"]),
        xdm: fieldsOf(content["xdm"]),
      };
      const accepted = beforeSend(draft) !== false;
      for (const key of ["xdm", "data"] as const) {
        const value: Value = draft[key];
        if (isFields(value) && !isEmpty(value)) {
          content[key] = value;
        } else {
          Reflect.deleteProperty(content, key);
        }
      }
      return accepted;
    },
    isEmpty: () => isEmpty(content) && isEmpty({ ...xdm, ...data }),
    mergeData: merge("data"),
    mergeQuery: merge("query"),
    mergeXdm: merge("xdm"),
    setData(value: Fields | undefined) {
      data = value;
    },
    setXdm(value: Fields | undefined) {
      xdm = value;
    },
    /** The page can close before a response, so a beacon is preferred. */
    unloading: false,
    get viewName() {
      const name = valueAt(xdm, "web.webPageDetails.viewName");
      return name ? String(name) : undefined;
    },
  };
  return event;
};
export type SdkEvent = ReturnType<typeof createEvent>;
