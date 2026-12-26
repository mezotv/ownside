import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, textOf } from "@ownside/core/values";

import { idOf } from "../../forms/data.js";
import type { Hub } from "../context.js";
import { button } from "../parts.js";
import type { ButtonOptions } from "../parts.js";
import { holding } from "./kit.js";

export const noteOrder = (hub: Hub, name: string, order: Fields) =>
  hub.reporter.track(name, {
    "Line Items": order.lineItems,
    Order: order,
    "Order ID": order.id,
    "Order Name": order.orderName,
  });

/** A button for an order. All but the first look alike. */
export const action = (text: string, options: ButtonOptions) =>
  button(text, { isFull: true, variant: "secondary", ...options });
/** A button that opens another page in a tab of its own. */
export const outside = (text: string, href: string, onClick: () => void) =>
  action(text, { href, onClick, opensTab: true });

/** Loop starts a return through Klaviyo. */
const buildLoopReturn = (
  hub: Hub,
  signal: AbortSignal,
  order: Fields,
  onClick: () => void
) => {
  const { client, say } = hub;
  const work = async () => {
    const reply = await client
      .askAsMember(
        `orders/${encodeURIComponent(idOf(order.id))}/initiate-return`,
        {
          method: "POST",
        }
      )
      .catch((): Value => undefined);
    const { metaData, responseType } = fieldsOf(reply);
    const address = textOf(fieldsOf(metaData).url);
    if (responseType !== "deep_link" || !address || !URL.canParse(address)) {
      hub.toast(
        say("customerHub.order.toast.returnInitiated.error", {
          orderName: order.orderName,
        }),
        { icon: "bad" }
      );
      return;
    }
    const { href, protocol } = new URL(address);
    const show = () => {
      if (["http:", "https:"].includes(protocol)) {
        window.open(href, "_blank", "noopener");
      }
    };
    show();
    hub.toast(say("customerHub.order.toast.returnInitiated"), {
      action: {
        onClick: show,
        text: say("customerHub.order.toast.returnInitiated.button"),
      },
      icon: "good",
    });
    noteOrder(hub, "Customer Hub Clicked Start Return", order);
  };
  const node = action(say("customerHub.order.button.startReturn"), {
    onClick: () => {
      onClick();
      void holding(node, signal, work);
    },
  });
  return node;
};

const canStartReturn = (
  { session, settings }: Hub,
  status: string,
  order: Fields
) =>
  session.standing === "member" &&
  settings.isPersonal &&
  settings.section("returns").enabled === true &&
  (["DELIVERED", "FULFILLED"].includes(status) || order.sourceName === "pos");

/** A button that starts a return in the app of the merchant. */
export const returnTarget = (
  hub: Hub,
  signal: AbortSignal,
  status: string,
  order: Fields,
  onClick: () => void
) => {
  const { say, settings } = hub;
  const { provider, returnsUrl, returnsUrlTemplate } =
    settings.section("returns");
  if (!canStartReturn(hub, status, order)) {
    return;
  }
  if (provider === "loop") {
    return buildLoopReturn(hub, signal, order, onClick);
  }
  const template = textOf(returnsUrlTemplate) ?? "";
  const name = textOf(order.orderName) ?? "";
  const target = template
    .replace("{returns_url}", () => textOf(returnsUrl) ?? "")
    .replace("{order_number}", () =>
      template.includes("/api/instant") ? name.replace("#", "") : name
    )
    .replace("{email}", () => textOf(order.customerEmail) ?? "");
  return target
    ? outside(say("customerHub.order.button.startReturn"), target, () => {
        onClick();
        noteOrder(hub, "Customer Hub Clicked Start Return", order);
      })
    : undefined;
};
