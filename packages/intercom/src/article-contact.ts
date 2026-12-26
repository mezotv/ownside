import { listOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { idOf } from "./data.js";
import type { Services } from "./services.js";
import { button } from "./ui.js";

/** Tells the service that an article led back to its conversation. */
export const relatedOrigin = "Article Related Conversation Click";
/** The reaction of a visitor whom the article did not help. */
const unhappy = 2;

const mayStart = ({ data }: Services) =>
  data.features.inbound_messages !== false &&
  !(
    data.user.prevent_multiple_inbound_conversation &&
    listOf(data.open.open_inbound_conversation_ids).length
  );

/** A way to the team below an article that did not help. */
export const articleContact = (services: Services, article: Fields) => {
  const { data, labels, metrics, navigate } = services;
  const node = element("p", { hidden: true });
  const related = idOf(article.related_conversation_id);
  node.append(
    button(
      related ? labels.continueConversation : labels.newConversation,
      () => {
        if (related) {
          navigate({
            id: related,
            linked: true,
            origin: relatedOrigin,
            view: "conversation",
          });
          return;
        }
        metrics.add(
          ["clicked", "new_conversation", "messenger", "search_browse_article"],
          { article_id: article.id }
        );
        navigate({ article, view: "conversation" });
      },
      "primary"
    )
  );
  return {
    node,
    /** Offer it after the reaction with this number. */
    show(reaction: number | undefined) {
      node.hidden = !(
        data.app.article_auto_reaction_enabled === true &&
        reaction === unhappy &&
        mayStart(services)
      );
    },
  };
};
