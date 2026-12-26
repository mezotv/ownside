import { later } from "@ownside/core/client";
import { cookieEntries } from "@ownside/core/cookies";
import type { Fields, Value } from "@ownside/core/values";
import { numberOf, textOf, fieldsOf } from "@ownside/core/values";
import type { Child } from "@ownside/widget/dom";
import { element } from "@ownside/widget/dom";

import { idOf } from "../../forms/data.js";
import type { Hub } from "../context.js";
import { HubError } from "../hub-error.js";
import { live } from "../live.js";
import { colorsOf, radiiOf, write } from "../look.js";
import {
  blockClass,
  drawBlock,
  noteView,
  readBlocks,
} from "../pages/blocks.js";
import { box } from "../parts.js";
import { Query } from "../queries.js";
import { fillElements } from "./elements.js";
import { fillForPerson } from "./person.js";

const tag = "klaviyo-content-block";
const serviceId = /^[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12}$/iu;
const tries = 3;

const standings = {
  guest: "logged_out",
  member: "logged_in",
  recognized: "identified",
};

/** The font of a merchant, unless it is the one of the page. */
const ownFont = (font: Value) => (font === "inherit" ? undefined : font);
const pixels = (value: Value) =>
  numberOf(value) === undefined ? undefined : `${numberOf(value)}px`;

/** The look of a block that comes with the settings of the hub. */
const writeOwnLook = (selector: string, style: Fields) =>
  write(selector, {
    "background-content": style.cardBackgroundColor,
    "button-primary": style.buttonFillColor,
    "font-family": style.paragraphFontFamily,
    "font-weight-heading": style.headingFontWeight,
    "font-weight-normal": style.paragraphFontWeight,
    "heading-font-family": style.headingFontFamily,
    "heading-text-primary": style.cardHeadingColor,
    "text-primary": style.cardParagraphColor,
    "text-primary-inverse": style.buttonTextColor,
    ...(style.shape && radiiOf(style.shape)),
  });

const declare = (
  selector: string,
  styles: Record<string, string | undefined>
) =>
  `${selector}{${Object.entries(styles)
    .flatMap(([name, value]) => (value ? [`${name}:${value}`] : []))
    .join(";")}}`;

/** The look of a block that the service chose for the visitor. */
const writeServiceLook = (selector: string, style: Fields) => {
  const sides = [
    style.paddingTop,
    style.paddingRight,
    style.paddingBottom,
    style.paddingLeft,
  ].map(pixels);
  const heading = textOf(style.cardHeadingColor);
  const text = textOf(style.cardParagraphColor);
  const colors = colorsOf(text, heading);
  return [
    declare(selector, {
      "max-width": pixels(style.maxSectionWidth),
      padding: sides.some(Boolean)
        ? sides.map((side) => side ?? "0px").join(" ")
        : undefined,
    }),
    write(`${selector} .kl-hub-surface-content`, {
      "background-content": style.cardBackgroundColor,
      "font-family": ownFont(style.paragraphFontFamily),
      "font-weight-heading": style.headingFontWeight,
      "font-weight-normal": style.paragraphFontWeight,
      "heading-font-family": ownFont(style.headingFontFamily),
      ...(style.shape && radiiOf(style.shape)),
      ...Object.fromEntries(
        Object.entries(colors).filter(([name]) =>
          name.startsWith("heading") ? heading : text
        )
      ),
    }),
    pixels(style.imageWidth) || pixels(style.imageHeight)
      ? declare(`${selector} img`, {
          height: pixels(style.imageHeight),
          "max-width": "100%",
          "object-fit": "cover",
          width: pixels(style.imageWidth),
        })
      : "",
    textOf(style.customCss) ?? "",
  ].join("\n");
};

/** Show a block in its place, and report what the visitor does with it. */
const place = (
  { reporter }: Hub,
  signal: AbortSignal,
  id: string,
  {
    block,
    className,
    name,
    isReported,
    writeLook,
  }: {
    block: Fields;
    className: string;
    isReported: boolean;
    name: string;
    writeLook: (selector: string) => string | undefined;
  }
) => {
  const details = { "Content Block": name };
  const selector = `[data-kl-block-id="${CSS.escape(id)}"]`;
  const node = drawBlock(block, {
    className: `kl-hub-content-block ${className}`.trim(),
    onClick: () =>
      reporter.track("Customer Hub Clicked Content Block", details, {
        isUse: false,
      }),
    selector,
  });
  if (isReported) {
    noteView(
      { reporter, signal },
      node,
      "Customer Hub Viewed Content Block",
      details
    );
  }
  const look = writeLook(selector);
  const root = box(
    "k-placed",
    look ? element("style", {}, look) : undefined,
    node
  );
  root.dataset.klBlockId = id;
  return root;
};

const drawOwnBlock = (hub: Hub, signal: AbortSignal, id: string) => {
  const query = hub.store.get("contentBlocks");
  // The service counts views only of blocks that are there from the start.
  const isReported = query.status === "ready";
  return live(signal, [query], (own) => {
    const block = readBlocks(hub).find((item) => idOf(item.id) === id);
    if (!block) {
      return [];
    }
    const name = textOf(block.name) ?? "";
    return [
      place(hub, own, id, {
        block,
        className: blockClass(name),
        isReported,
        name,
        writeLook: (selector) =>
          block.style
            ? writeOwnLook(selector, fieldsOf(block.style))
            : undefined,
      }),
    ];
  });
};

/** Ask the service which block this visitor gets. It can need a moment to know them. */
const askForBlock = async (hub: Hub, signal: AbortSignal, id: string) => {
  const { client, locale, session, tracker } = hub;
  const token =
    tracker.identity.exchangeId ??
    cookieEntries().find(([name]) => name === "_kx")?.[1] ??
    "";
  for (let count = 1; ; count += 1) {
    try {
      // oxlint-disable-next-line no-await-in-loop -- Each try follows the last one.
      return await client.ask("storefront/block", {
        body: {
          block_id: id,
          kx_token: token,
          locale: locale || "default",
          request_context: {
            auth_state: standings[session.standing],
            cart_total: null,
            current_time: new Date().toISOString(),
            kx_token: token || null,
            url: location.pathname,
          },
        },
        method: "POST",
        signal,
      });
    } catch (error) {
      if (
        !(error instanceof HubError) ||
        error.status !== 429 ||
        count >= tries
      ) {
        throw error;
      }
      const { promise, resolve } = Promise.withResolvers<null>();
      later(signal, (error.wait ?? 2) * 1000, () => resolve(null));
      // oxlint-disable-next-line no-await-in-loop -- Each try follows the last one.
      await promise;
    }
  }
};

const drawServiceBlock = (hub: Hub, signal: AbortSignal, id: string): Child => {
  const query = new Query(() => askForBlock(hub, signal, id));
  return live(signal, [query], (own) => {
    const { styleConfig, ...block } = fieldsOf(query.data);
    return block.visible
      ? [
          place(hub, own, id, {
            block: { target: "_self", ...block },
            className: "",
            isReported: false,
            name: id,
            writeLook: (selector) =>
              styleConfig
                ? writeServiceLook(selector, fieldsOf(styleConfig))
                : undefined,
          }),
        ]
      : [];
  });
};

/** The blocks of the merchant that stand in the pages of the store. */
export const startContentBlocks = (hub: Hub) => {
  fillElements(hub.signal, tag, ["block-id"], (node, signal) => {
    const id = node.getAttribute("block-id");
    if (id) {
      fillForPerson(hub, node, signal, (own) =>
        serviceId.test(id)
          ? drawServiceBlock(hub, own, id)
          : drawOwnBlock(hub, own, id)
      );
    }
  });
};
