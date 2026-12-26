import { compact, parseFields, textOf } from "@ownside/core/values";
import { safeMedia } from "@ownside/widget/urls";

import type { Endpoints } from "./endpoints.js";
import type { ContentOf, Message } from "./messages.js";
import type { Context } from "./state.js";
import { readPublic } from "./wire.js";

const isWeb = (url: string) => /^https?:/iu.test(url);

/** Previews of links, and what happens when a visitor follows one. */
export const createLinks = (context: Context, { previews }: Endpoints) => {
  const { account, page, session, transcript, wire } = context;
  const asked = new Set<string>();

  const readPreview = async (message: Message, url: string) => {
    try {
      const text = await readPublic(
        `${previews}?${new URLSearchParams({ url }).toString()}`,
        wire.signal
      );
      const body = parseFields(text);
      const known = transcript.all.find((item) => item.key === message.key);
      if (known?.content.type === "link") {
        const { content } = known;
        transcript.update(known.id, {
          content: {
            ...content,
            description: textOf(body?.desc) || content.description,
            icon: safeMedia(textOf(body?.icon) ?? "") ?? content.icon,
            title: textOf(body?.title) || content.title,
          },
        });
        context.changed();
      }
    } catch {
      // A link without a preview still shows its own text.
    }
  };

  return {
    /** Tell the service that a visitor followed a link. */
    follow({ id }: Message, content: ContentOf<"link">) {
      const isHandoff = account.features.afmHandoffEvents === true;
      const { event, window: size } = content;
      if (isHandoff && event && !size) {
        const [address = ""] = page.url.split("?");
        wire.call("business_events/track", {
          // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
          json: {
            event_key: event.key,
            value: event.value ?? 0,
            is_variable: event.variable,
            // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
            meta: {
              _ada_url: address,
              triggered_by: id,
              event_subtype: "link_block_handoff",
            },
            customer_query: { token: session.current?.token },
          },
          keepalive: true,
          method: "POST",
        });
      }
      const isEvent = content.handoff && (size !== undefined || !isHandoff);
      const subtype = content.articleId ? "article" : "link";
      wire.call("events/", {
        // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
        json: compact({
          by: session.current?.token,
          type: isEvent ? "handoff" : "link_click",
          message_id: id,
          url: content.url,
          subtype: size ? "web_window" : subtype,
          article_id: content.articleId,
        }),
        keepalive: true,
        method: "POST",
      });
    },
    /** Read the title and picture of links that ask for it. */
    preview(message: Message) {
      const { content } = message;
      if (
        content.type === "link" &&
        content.preview &&
        !(content.title.trim() && content.description.trim()) &&
        isWeb(content.url) &&
        !asked.has(message.key)
      ) {
        asked.add(message.key);
        readPreview(message, content.url);
      }
    },
  };
};
export type Links = ReturnType<typeof createLinks>;
