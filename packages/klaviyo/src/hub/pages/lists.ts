import { fieldsOf, listOf, textOf } from "@ownside/core/values";

import { idOf } from "../../forms/data.js";
import { readProduct } from "../../recommendations/products.js";
import type { PageContext } from "../context.js";
import { box, button, emptyPage } from "../parts.js";
import {
  buildGoodsList,
  goodsListBone,
  hiddenParts,
  noteServed,
  readRecommendations,
  readViewed,
} from "../shelves.js";
import { whileBusy } from "./kit.js";
import { startShopping } from "./orders.js";

export const buildViewedPage = (context: PageContext) => {
  const { hub, live, setTitle } = context;
  const { say, session, store } = hub;
  setTitle(say("customerHub.forYou.recentlyViewed"));
  const query = store.get("recentlyViewed");
  return live([query], (signal) => {
    if (session.standing !== "guest" && query.status === "loading") {
      return [goodsListBone()];
    }
    const products = readViewed(hub);
    return [
      products.length === 0
        ? emptyPage(
            undefined,
            say("customerHub.titles.empty"),
            say("customerHub.products.recentlyViewed.page.empty.description"),
            startShopping(context)
          )
        : buildGoodsList(hub, signal, products, {
            origin: { place: "Recently viewed" },
            reads: true,
          }),
    ];
  });
};

/** Lets customers send their favorites to somebody. */
const buildShare = ({ hub, signal }: PageContext) => {
  const { client, reporter, say, settings } = hub;
  if (settings.section("wishlists").allowWishlistSharing === false) {
    return;
  }
  let address = "";
  const findAddress = async () => {
    if (!address) {
      const { token } = fieldsOf(
        await client.mine("favorites/share", { method: "POST" })
      );
      address = `${location.origin}${location.pathname}#k-hub/favorites/shared/${textOf(token) ?? ""}`;
    }
    return address;
  };
  const copy = async () => {
    const work = findAddress();
    try {
      // Safari allows the copy only when it starts with the click.
      await navigator.clipboard.write([
        new ClipboardItem({
          "text/plain": work.then(
            (text) => new Blob([text], { type: "text/plain" })
          ),
        }),
      ]);
      hub.toast(say("customerHub.products.wishlist.share.copiedToClipboard"));
    } catch {
      hub.toast(say("customerHub.products.wishlist.share.copyError"), {
        icon: "bad",
      });
    }
    if (address) {
      reporter.track("Customer Hub Clicked Share Favorites", {
        "Share URL": address,
      });
    }
  };
  const node = button(say("customerHub.products.wishlist.share.button"), {
    className: "kl-hub-share-favorites-button",
    icon: "share",
    size: "small",
    variant: "tertiary",
  });
  node.addEventListener("click", whileBusy(signal, copy));
  return box("k-row k-middle", node);
};

export const buildFavoritesPage = (context: PageContext) => {
  const { hub, live, setTitle } = context;
  const { favorites, say, session } = hub;
  const { query } = favorites;
  setTitle(say("customerHub.forYou.wishlistItems"));
  return live([query], (signal) => {
    if (query.status === "loading") {
      return [goodsListBone()];
    }
    const { products } = favorites;
    return [
      products.length === 0
        ? emptyPage(
            "heart",
            say("customerHub.products.wishlist.empty.title"),
            say("customerHub.products.wishlist.empty.subtitle"),
            startShopping(context)
          )
        : buildGoodsList(
            hub,
            signal,
            products,
            {
              origin: { place: "Favorites" },
              reads: session.standing !== "member",
            },
            session.standing === "guest" ? undefined : buildShare(context)
          ),
    ];
  });
};

/** The favorites of somebody who sent a link. */
export const buildSharedPage = (context: PageContext) => {
  const { hub, live, parts, setTitle } = context;
  const { client, say, store } = hub;
  const [token = ""] = parts;
  const query = store.keyed(`shared ${token}`, () =>
    client.ask(
      `favorites/${client.account}/shared/${encodeURIComponent(token)}`
    )
  );
  return live([query], (signal) => {
    if (query.status === "loading") {
      return [goodsListBone()];
    }
    const reply = fieldsOf(query.data);
    const name = textOf(reply.firstName);
    setTitle(
      name
        ? say("customerHub.products.wishlist.share.title", { name })
        : say("customerHub.forYou.wishlistItems")
    );
    if (query.status === "error") {
      return [
        emptyPage(
          "heart",
          say("customerHub.products.wishlist.share.expired.title"),
          say("customerHub.products.wishlist.share.expired.subtitle")
        ),
      ];
    }
    const products = listOf(reply.products).map(readProduct);
    const owner = idOf(reply.profileId);
    return [
      products.length === 0
        ? emptyPage(
            "heart",
            say("customerHub.products.wishlist.empty.title"),
            say("customerHub.products.wishlist.share.empty.subtitle")
          )
        : buildGoodsList(hub, signal, products, {
            origin: {
              more: owner ? { "Shared By Profile ID": owner } : {},
              place: "Shared Favorites",
            },
          }),
    ];
  });
};

export const buildRecommendedPage = (context: PageContext) => {
  const { hub, live, setTitle } = context;
  const { say, store } = hub;
  setTitle(say("customerHub.forYou.topPicksForYou"));
  return live([store.get("recommendations")], (signal) => {
    const { products, query, selection } = readRecommendations(hub);
    if (query.status === "loading") {
      return [goodsListBone()];
    }
    noteServed(hub, selection);
    return [
      products.length === 0
        ? emptyPage(
            undefined,
            say("customerHub.titles.empty"),
            say("customerHub.products.recommended.empty"),
            startShopping(context)
          )
        : buildGoodsList(hub, signal, products, {
            hides: hiddenParts(hub),
            origin: { place: "Recommended", selection },
          }),
    ];
  });
};
