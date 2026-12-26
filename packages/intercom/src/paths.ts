import type { Route } from "./services.js";

/** Name of a conversation among the views of the messenger. */
export const conversationView = (id = "new") => `/messages/conversation/${id}`;

export const articlePath = (id: string, browse: boolean) =>
  browse ? `/help/details/${id}` : "/help/article-standalone";

/** Name of a view, as the service knows it. */
export const pathOf = (route: Route): string => {
  switch (route.view) {
    case "article": {
      return articlePath(route.id, route.browse);
    }
    case "attachments": {
      return conversationView(route.id);
    }
    case "checklist": {
      return `/tasks/checklists/${route.id}`;
    }
    case "collection": {
      return `/help/collection/${route.id}`;
    }
    case "conversation": {
      return conversationView(route.id);
    }
    case "news-item": {
      return `/news/details/${route.id}`;
    }
    case "product": {
      return conversationView(route.conversation);
    }
    case "sheet": {
      return conversationView();
    }
    case "ticket": {
      return `/tickets/details/${route.id}`;
    }
    case "ticket-form": {
      return `/messages/tickets/create/${route.id}`;
    }
    default: {
      return `/${route.view}`;
    }
  }
};
