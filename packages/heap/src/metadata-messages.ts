import { compact } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Engine } from "./engine.js";
import { newId } from "./limits.js";
import type { Message, MessageType, Start } from "./messages.js";
import {
  library,
  pageAddress,
  pageTitle,
  previousPage,
  windowSize,
} from "./page-facts.js";

/**
 * Describe a new user, session or page view. A user starts with a session, and a
 * session starts with a page view.
 */
export const metadataMessages = (
  engine: Engine,
  type: MessageType,
  id: string,
  { pageviewInfo, time = Date.now() }: Start = {}
): Message[] => {
  const { envId, eventProperties, visitor } = engine;
  const userId = type === "meta_user" ? id : visitor.userId;
  const sessionId = type === "meta_session" ? id : newId();
  const pageviewId = type === "meta_pageview" ? id : newId();
  const common = {
    base_library: library(engine),
    env_id: envId,
    identity: visitor.identity ?? "",
    time,
    user_id: userId,
  };
  const url = pageAddress(engine);
  const facts = {
    id: pageviewId,
    previous_page: previousPage(),
    source_properties: windowSize(),
    time,
    title: pageTitle(),
    url,
  };
  const session: Fields = { id: sessionId, initial_pageview_info: facts, time };
  const isNewSession = type !== "meta_pageview";
  const messages: Message[] = [
    {
      data: {
        ...common,
        id: pageviewId,
        pageview: {},
        pageview_info: {
          ...facts,
          source_properties: windowSize(pageviewInfo?.source_properties),
          ...pageviewInfo,
        },
        properties: eventProperties.all,
        session_info: isNewSession ? session : visitor.record.sessionProperties,
        ...(pageviewInfo && { overridePageviewInfo: { ...pageviewInfo } }),
      },
      id: pageviewId,
      type: "meta_pageview",
    },
  ];
  if (isNewSession) {
    messages.unshift({
      data: { ...common, id: sessionId, session: {}, session_info: session },
      id: sessionId,
      type: "meta_session",
    });
  }
  if (type === "meta_user") {
    const { source_properties, url: address } = facts;
    messages.unshift({
      data: {
        ...common,
        id,
        user: compact({
          id,
          identity: visitor.identity,
          initial_session_info: {
            id: sessionId,
            initial_pageview_info: {
              id: pageviewId,
              source_properties,
              time,
              url: address,
            },
            time,
          },
          time,
        }),
      },
      id,
      type,
    });
  }
  return messages;
};
