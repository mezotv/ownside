import { readStorage, writeStorage } from "@ownside/core/storage";
import { fieldsOf, listOf, numberOf, parseFields } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { idOf } from "./data.js";
import type { Route } from "./services.js";

const lifetime = 3_600_000;
const types = {
  article: "search_browse_article",
  checklist: "checklist",
  conversation: "conversation",
  fresh: "new_conversation",
} as const;

const describe = (route: Route): Fields => {
  switch (route.view) {
    case "conversation": {
      return route.id
        ? { metadata: { conversationId: route.id }, type: types.conversation }
        : { metadata: {}, type: types.fresh };
    }
    case "article": {
      return {
        metadata: { articleIds: [Number(route.id)] },
        type: types.article,
      };
    }
    case "checklist": {
      return {
        metadata: { checklistProgressId: route.id },
        type: types.checklist,
      };
    }
    default: {
      return { metadata: {}, type: null };
    }
  }
};

/** Remember what was open, so that the next page can continue there. */
export const createReopen = (appId: string) => {
  const key = `intercom.intercom-state-${appId}`;
  const store = (state: Fields | null) =>
    writeStorage(
      "localStorage",
      key,
      state && JSON.stringify({ openOnBoot: state })
    );
  return {
    clear: () => store(null),
    read(): Route | undefined {
      const saved = fieldsOf(
        parseFields(readStorage("localStorage", key))?.openOnBoot
      );
      if (Date.now() - (numberOf(saved.lastOpenAtTimestamp) ?? 0) > lifetime) {
        return;
      }
      const { articleIds, checklistProgressId, conversationId } = fieldsOf(
        saved.metadata
      );
      switch (saved.type) {
        case types.conversation: {
          return conversationId
            ? { id: idOf(conversationId), view: "conversation" }
            : undefined;
        }
        case types.fresh: {
          return { view: "conversation" };
        }
        case types.article: {
          const id = idOf(listOf(articleIds).at(-1));
          return id ? { browse: true, id, view: "article" } : undefined;
        }
        case types.checklist: {
          return checklistProgressId ? { view: "tasks" } : undefined;
        }
        default: {
          return undefined;
        }
      }
    },
    save: (route: Route) =>
      store({ ...describe(route), lastOpenAtTimestamp: Date.now() }),
  };
};
