import { fieldsOf, listOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import type { Channel } from "./config.js";
import type { Core } from "./core.js";
import type { Visitor } from "./visitor.js";

export type LinkState = "pending" | "linked" | "failed";
interface Link {
  state?: LinkState | undefined;
  /** The client that the service made for the channel. */
  clientId?: string | undefined;
}

/** Continue a conversation in another app. */
export const createChannels = (core: Core, visitor: Visitor) => {
  const { analytics, config, labels, rest } = core;
  const links = new Map<string, Link>();
  const linkOf = (type: string) => {
    const link = links.get(type) ?? {};
    links.set(type, link);
    return link;
  };
  const addressOf = async (channel: Channel) => {
    if (channel.type === "instagram") {
      return `https://instagram.com/${encodeURIComponent(channel.username ?? "")}`;
    }
    const { data } = await rest.send({
      path: visitor.visitorPath("/linkrequest"),
      query: { integrationIds: channel.id },
    });
    const [request] = listOf(data.linkRequests).map(fieldsOf);
    const code = textOf(request?.code);
    if (channel.type === "whatsapp" && code) {
      const url = new URL("https://wa.me/");
      url.pathname = channel.phoneNumber ?? "";
      url.searchParams.set("text", labels.linkCode(code));
      return url.href;
    }
    const url = textOf(request?.url) ?? "";
    if (!URL.canParse(url) || new URL(url).protocol !== "https:") {
      throw new Error("The channel has no address");
    }
    return url;
  };
  return {
    /** Return the address of the channel for this visitor. */
    address: addressOf,
    attempted: (type: Channel["type"]) =>
      analytics.usage("channelLinkAttempted", { channelLink: type }),
    clear: () => links.clear(),
    /** Channels that already lead to this visitor. */
    get linked() {
      return core
        .app()
        .channels.filter(({ type }) => links.get(type)?.state === "linked");
    },
    /** Channels that this account offers and the visitor has not linked. */
    get list() {
      return config.channelLinking
        ? core
            .app()
            .channels.filter(({ type }) => links.get(type)?.state !== "linked")
        : [];
    },
    notice: (type: Channel["type"]) => links.get(type)?.state,
    /** The realtime service reports how linking goes. */
    report(event: Fields) {
      const client = fieldsOf(event.client);
      const link = linkOf(textOf(client.platform) ?? "");
      switch (event.type) {
        case "link": {
          link.state = "linked";
          link.clientId = textOf(client._id) ?? textOf(client.id);
          // Linking can join this visitor with one that the service knew.
          if (textOf(fieldsOf(event.appUser)._id)) {
            visitor.adopt(event);
          }
          break;
        }
        case "link:matched": {
          link.state = "pending";
          break;
        }
        case "link:failed": {
          link.state = "failed";
          break;
        }
        default: {
          link.state = undefined;
          break;
        }
      }
      core.changed();
    },
    async unlink(type: Channel["type"]) {
      const link = links.get(type);
      if (link?.clientId) {
        await rest.send({
          method: "DELETE",
          path: visitor.visitorPath(`/clients/${link.clientId}`),
        });
        links.delete(type);
        core.changed();
      }
    },
  };
};
export type Channels = ReturnType<typeof createChannels>;
