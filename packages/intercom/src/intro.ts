import { fieldsOf, isFields, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { idOf, rowsOf } from "./data.js";
import type { Services } from "./services.js";

/** What a new conversation shows before its first message. */
export const createIntro = (
  { data }: Services,
  hasSuggestions: () => boolean
) => {
  /** The help article that the visitor came from. */
  let article: Fields | undefined;

  const newConversation = () => fieldsOf(data.open.new_conversation);
  const greeting = () => rowsOf(newConversation().parts);
  const bot = () => {
    const intro = fieldsOf(data.open.bot_intro);
    return intro.id && !article && !hasSuggestions() ? intro : undefined;
  };
  const botParts = (): Fields[] => {
    const intro = bot();
    const author = { type: "admin", ...fieldsOf(intro?.operator) };
    const parts = Array.isArray(intro?.parts) ? intro.parts : [];
    return parts.map((blocks, index) => ({
      author,
      blocks,
      id: `bot-intro-${index}`,
    }));
  };
  const articlePart = (): Fields[] =>
    article && !hasSuggestions()
      ? [
          {
            author: { type: "admin" },
            blocks: [
              {
                text: article.title,
                title: article.title,
                type: "link",
                url: article.url,
              },
            ],
            id: "article-link",
          },
        ]
      : [];

  return {
    get article() {
      return article;
    },
    set article(next: Fields | undefined) {
      article = next;
    },
    /** The bot that introduces itself, as the first message names it. */
    get botId() {
      const intro = bot();
      return intro && idOf(intro.id);
    },
    /** Parts that the service counts as answers. */
    greeting: () => ({ conversation_parts: greeting() }),
    parts(): Fields[] {
      const notes = [
        newConversation().team_intro,
        newConversation().special_notice,
      ].flatMap((text) => textOf(text) ?? []);
      const own = greeting();
      return [
        ...notes.map((text, index) => ({
          author: { type: "admin" },
          blocks: [{ text, type: "paragraph" }],
          id: `note-${index}`,
        })),
        ...(own.length ? own : [...articlePart(), ...botParts()]),
      ];
    },
    /** The introduction of a bot, unless the workspace has its own greeting. */
    spoken: () => ({
      conversation_parts: greeting().length ? [] : botParts(),
    }),
  };
};
export type Intro = ReturnType<typeof createIntro>;

/** Attributes that the page sets for each new conversation. */
export const conversationAttributes = ({ session }: Services) => {
  const { new_conversation_attributes: attributes } = session.state.settings;
  return isFields(attributes)
    ? { custom_attributes: JSON.stringify(attributes) }
    : {};
};

/** Tell that a conversation started from an article. */
export const articleParams = ({ article }: Intro): Fields =>
  article?.url ? { referer: article.url, search_browse: true } : {};
