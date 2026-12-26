import type { Fields, Value } from "@ownside/core/values";
import {
  fieldsOf,
  isFields,
  isNumber,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";

import { idOf } from "../../forms/data.js";
import type { Hub } from "../context.js";
import { quietly } from "../quietly.js";
import { canUsePageTools, usePageTool } from "./page-tools.js";

/** What the tools need of the hub. */
type Tools = Pick<Hub, "locale" | "shop" | "signal">;
export interface ToolResult {
  content: Value;
  isError: boolean;
}
interface Line {
  imageUrl: string | null;
  linePrice: string | null;
  quantity: number;
  sellingPlan: string | null;
  title: string;
  variantId: string;
  variantTitle: string | null;
}
interface ToolCart extends Fields {
  currency: string | null;
  itemCount: number;
  lines: (Fields & Line)[];
  totalPrice: string | null;
}

const prefix = "gid://shopify/ProductVariant/";
const failed = (content: string): ToolResult => ({ content, isError: true });
const longId = (value: Value) => {
  const id = idOf(value);
  return id.startsWith("gid://") ? id : prefix + id;
};
const shortId = (id: string) => id.replace(prefix, "");
const orNull = (value: Value) => textOf(value) || null;

/** Stores count money in the smallest coin. Tools of a page can add how it is written. */
const priceOf = (value: Value, currency: string | null, locale: string) => {
  const amount = isFields(value) ? (value.display ?? value.amount) : value;
  if (!isNumber(amount) || !currency) {
    return orNull(amount);
  }
  return new Intl.NumberFormat(locale, { currency, style: "currency" }).format(
    amount / 100
  );
};

/** One form for the cart of the store and the cart that a tool of the page describes. */
export const describeCart = (
  data: Fields | undefined,
  locale: string
): ToolCart | undefined => {
  const items = data?.items ?? data?.line_items;
  if (!data || !Array.isArray(items)) {
    return;
  }
  const currency =
    orNull(data.currency) ?? orNull(fieldsOf(data.total_price).currency);
  return {
    currency,
    itemCount: numberOf(data.item_count) ?? 0,
    lines: listOf(items)
      .map(fieldsOf)
      .filter(({ quantity }) => quantity !== 0)
      .map((line) => {
        const item = isFields(line.item) ? line.item : line;
        const variant = orNull(item.variant_title);
        const plan = fieldsOf(
          fieldsOf(line.selling_plan_allocation).selling_plan
        );
        return {
          imageUrl: orNull(isFields(item.image) ? item.image.url : item.image),
          linePrice: priceOf(
            line.final_line_price ?? line.line_price,
            currency,
            locale
          ),
          quantity: numberOf(line.quantity) ?? 0,
          sellingPlan: orNull(plan.name),
          title: orNull(item.product_title) ?? textOf(item.title) ?? "",
          variantId: longId(item.variant_id ?? item.id),
          variantTitle: variant === "Default Title" ? null : variant,
        };
      }),
    totalPrice: priceOf(data.total_price, currency, locale),
  };
};

const countOf = (cart: ToolCart | undefined, id: string) =>
  (cart?.lines ?? [])
    .filter(({ variantId }) => variantId === id)
    .reduce((sum, { quantity }) => sum + quantity, 0);
const nameOf = (carts: (ToolCart | undefined)[], id: string) =>
  carts
    .flatMap((cart) => cart?.lines ?? [])
    .find(({ title, variantId }) => variantId === id && title)?.title ?? id;

/** Tell the agent what did not happen, so that it does not promise it. */
export const compareCarts = (
  wanted: Map<string, number>,
  before: ToolCart | undefined,
  after: ToolCart,
  problem?: string
): ToolResult => {
  const missed = [...wanted].filter(
    ([id, count]) => countOf(after, id) !== count
  );
  if (missed.length === 0 && !problem) {
    return { content: after, isError: false };
  }
  const name = (id: string) => nameOf([after, before], id);
  const done = [...wanted].filter(
    ([id, count]) =>
      countOf(after, id) === count && countOf(before, id) !== count
  );
  const notes = missed.map(([id, count]) => {
    const found = countOf(after, id);
    return found > 0
      ? `${name(id)}: ${found} instead of ${count}`
      : `${name(id)}: none instead of ${count}`;
  });
  const changes = done.map(([id, count]) =>
    count > 0 ? `${name(id)}: ${count}` : `${name(id)}: taken out`
  );
  const holds = after.lines
    .map(({ quantity, title }) => `${title} x${quantity}`)
    .join(", ");
  return failed(
    [
      ...(notes.length > 0
        ? [`The store did not accept every quantity. ${notes.join("; ")}.`]
        : []),
      ...(changes.length > 0 ? [`Updated: ${changes.join("; ")}.`] : []),
      ...(problem ? [`${problem.replace(/[.!?]?\s*$/u, "")}.`] : []),
      `Contents of the cart: ${holds || "none"}.`,
    ].join(" ")
  );
};

/** The quantities that the agent asks for, by variant. */
const readWanted = (input: Fields) =>
  new Map(
    listOf(fieldsOf(input.cart).line_items)
      .map(fieldsOf)
      .flatMap(({ item, quantity }) => {
        const id = idOf(fieldsOf(item).id);
        return id && isNumber(quantity) && quantity >= 0
          ? [[longId(id), quantity] as const]
          : [];
      })
  );

/** The same product can be in the cart twice, such as once with a subscription. */
const findDoubles = (cart: ToolCart, wanted: Map<string, number>) =>
  [...wanted].flatMap(([id, count]) => {
    const { length } = cart.lines.filter(({ variantId }) => variantId === id);
    return count > 0 && length > 1
      ? [`${nameOf([cart], id)} takes up ${length} rows of the cart`]
      : [];
  });

const readStoreCart = async ({ locale, shop }: Tools) =>
  describeCart(await shop.readCartData(), locale);

/** Take pieces away, line by line until enough are gone. */
const reduce = async (
  { shop }: Tools,
  data: Fields | undefined,
  fewer: Map<string, number>
) => {
  const updates: Record<string, number> = {};
  const left = new Map(fewer);
  for (const line of listOf(data?.items).map(fieldsOf)) {
    const id = longId(line.variant_id);
    const room = left.get(id);
    const quantity = numberOf(line.quantity) ?? 0;
    if (room !== undefined) {
      const kept = Math.min(quantity, room);
      left.set(id, room - kept);
      if (kept !== quantity) {
        updates[textOf(line.key) ?? shortId(id)] = kept;
      }
    }
  }
  if (Object.keys(updates).length > 0) {
    await shop.changeQuantities(updates);
  }
};

const changeStoreCart = async (
  hub: Tools,
  asked: Map<string, number>
): Promise<ToolResult> => {
  const { locale, shop } = hub;
  const data = await shop.readCartData();
  const before = describeCart(data, locale);
  if (!before) {
    return failed(
      "The cart is as it was, because the store did not return it."
    );
  }
  const wanted = new Map(
    [...asked].filter(([id, count]) => countOf(before, id) !== count)
  );
  const doubles = findDoubles(before, wanted);
  if (doubles.length > 0) {
    return failed(
      `The cart is as it was. ${doubles.join(". ")}. This tool cannot choose between them. The visitor can edit the quantity in the cart.`
    );
  }
  const items = listOf(data?.items).map(fieldsOf);
  const more = [...wanted].filter(([id, count]) => count > countOf(before, id));
  const fewer = new Map(
    [...wanted].filter(([id, count]) => count < countOf(before, id))
  );
  let problem: string | undefined;
  try {
    if (more.length > 0) {
      await shop.add(
        more.map(([id, count]) => {
          const line = items.find((item) => longId(item.variant_id) === id);
          const plan = fieldsOf(
            fieldsOf(line?.selling_plan_allocation).selling_plan
          );
          return {
            id: shortId(id),
            notes: fieldsOf(line?.properties),
            plan: idOf(plan.id) || undefined,
            quantity: count - countOf(before, id),
          };
        }),
        false
      );
    }
    await reduce(
      hub,
      more.length > 0 ? await shop.readCartData() : data,
      fewer
    );
  } catch (error) {
    problem = error instanceof Error ? error.message : "The store refused it";
  }
  await quietly(shop.showCart());
  const after = await readStoreCart(hub);
  return after
    ? compareCarts(asked, before, after, problem)
    : failed(
        `${problem ?? "The store took the request."} Its result is unknown. Call get_cart to check.`
      );
};

/** A page can offer tools of its own for the cart. They know carts that Shopify does not. */
const changePageCart = async (
  hub: Tools,
  asked: Map<string, number>
): Promise<ToolResult> => {
  const { locale, shop } = hub;
  const reply = await usePageTool(hub.signal, "get_cart", {});
  const before = describeCart(reply.data, locale);
  if (reply.isError || !reply.data || !before) {
    return failed(
      `The cart is as it was. ${reply.text ?? "The page did not return it."}`
    );
  }
  const doubles = findDoubles(before, asked);
  if (doubles.length > 0) {
    return failed(`The cart is as it was. ${doubles.join(". ")}.`);
  }
  const known = new Set<string>();
  const kept = listOf(reply.data.line_items)
    .map(fieldsOf)
    .flatMap((line) => {
      const id = longId(fieldsOf(line.item).id);
      known.add(id);
      const quantity = asked.get(id) ?? numberOf(line.quantity) ?? 0;
      return quantity > 0
        ? [
            {
              ...(isFields(line) && line.id && { id: line.id }),
              item: { id },
              quantity,
            },
          ]
        : [];
    });
  const added = [...asked]
    .filter(([id, count]) => count > 0 && !known.has(id))
    .map(([id, quantity]) => ({ item: { id }, quantity }));
  const cart = { line_items: [...kept, ...added] };
  const answer = await usePageTool(
    hub.signal,
    reply.data.id === "" ? "create_cart" : "update_cart",
    { cart }
  );
  if (answer.isError) {
    return failed(answer.text ?? "change_cart failed.");
  }
  await quietly(shop.showCart());
  const after = describeCart(answer.data, locale);
  return after
    ? compareCarts(asked, before, after)
    : {
        content:
          "The page took the request, but its reply has no cart. Call get_cart to check.",
        isError: false,
      };
};

export const readCartTool = async (hub: Tools): Promise<ToolResult> => {
  if (await canUsePageTools(["get_cart"])) {
    const { data, isError } = await usePageTool(hub.signal, "get_cart", {});
    const cart = isError ? undefined : describeCart(data, hub.locale);
    if (cart) {
      return { content: cart, isError: false };
    }
  }
  const cart = await readStoreCart(hub);
  return cart
    ? { content: cart, isError: false }
    : failed("The store did not return the cart.");
};

export const changeCartTool = async (
  hub: Tools,
  input: Fields
): Promise<ToolResult> => {
  const asked = readWanted(input);
  if (asked.size === 0) {
    return failed("Nothing was changed: change_cart needs line items.");
  }
  return (await canUsePageTools(["get_cart", "update_cart"]))
    ? changePageCart(hub, asked)
    : changeStoreCart(hub, asked);
};
