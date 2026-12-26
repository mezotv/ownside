import { fieldsOf, isFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { EmbedNotes } from "./embed-shell.js";

export const trackingValues = "trackingConsentValues";
export const messagingValues = "messagingConsentValues";

const without = (name: string, values: Fields) =>
  Object.fromEntries(Object.entries(values).filter(([key]) => key !== name));
/** What HubSpot receives besides the answers. The page can add to it. */
export const createNotes = (redraw: () => void) => {
  let all: Fields = {};
  const set = (more: Fields) => {
    all = { ...all, ...more };
    redraw();
  };
  const notes: EmbedNotes = {
    drop(kind, name) {
      set({ [kind]: without(name, fieldsOf(all[kind])) });
    },
    note(kind, values) {
      set({ [kind]: { ...fieldsOf(all[kind]), ...values } });
    },
    read: (kind, name) => fieldsOf(all[kind])[name],
  };
  return {
    ...notes,
    add(more: Fields) {
      if (!isFields(more)) {
        throw new Error("Pass the notes for a submission as an object");
      }
      const tracking = more[trackingValues];
      set({
        ...more,
        ...(isFields(tracking) && {
          [trackingValues]: { ...fieldsOf(all[trackingValues]), ...tracking },
        }),
      });
    },
    all: () => all,
    forget(kind: string) {
      all = without(kind, all);
      redraw();
    },
  };
};
export type Notes = ReturnType<typeof createNotes>;
