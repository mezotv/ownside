import { fieldsOf } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import { isEmpty, isFilled, listIn, present } from "./checks.js";
import { actionsOf } from "./options.js";
import { itemsIn } from "./response.js";
import type {
  DeliveryResponse,
  LegacyOffer,
  OfferAction,
  OfferItem,
  OfferMetric,
  OfferOption,
} from "./types.js";

/** Changes whose content keeps its form: the new name and the older one. */
const sameContent = [
  ["appendHtml", "appendContent"],
  ["customCode", "customCode"],
  ["insertAfter", "insertAfter"],
  ["insertBefore", "insertBefore"],
  ["prependHtml", "prependContent"],
  ["replaceHtml", "replaceContent"],
  ["setHtml", "setContent"],
  ["setText", "setText"],
] as const;
const olderNames = new Map<string, string>(sameContent);
const newerNames = new Map<string, string>(
  sameContent.map(([newer, older]) => [older, newer])
);

const olderAction = (change: OfferAction): LegacyOffer[] => {
  const { content, cssSelector, selector, type = "" } = change;
  const place = { cssSelector, selector };
  const action = olderNames.get(type);
  if (action) {
    return [{ action, content, ...place }];
  }
  switch (type) {
    case "move":
    case "resize":
    case "setStyle": {
      return [{ action: "setStyle", style: content, ...place }];
    }
    case "rearrange": {
      const { from, to } = fieldsOf(content);
      return [{ action: type, from, to, ...place }];
    }
    case "redirect": {
      return [{ action: type, url: content }];
    }
    case "remove": {
      return [{ action: type, ...place }];
    }
    case "setAttribute": {
      const [[attribute, value] = []] = Object.entries(fieldsOf(content));
      return [{ action: type, attribute, value, ...place }];
    }
    case "setImageSource": {
      return [
        { action: "setAttribute", attribute: "src", value: content, ...place },
      ];
    }
    default: {
      return [];
    }
  }
};
const olderOption = (option: OfferOption): LegacyOffer[] => {
  if (option.type === "redirect") {
    // SAFETY: The content of a redirect is its address.
    return [{ action: "redirect", url: option.content as Value }];
  }
  return actionsOf(option).flatMap(olderAction);
};
const olderItem = (item: OfferItem): LegacyOffer[] => {
  const options = listIn(item.options);
  const contentOf = (wanted: string) =>
    options.filter(({ type }) => type === wanted).map(({ content }) => content);
  const html = contentOf("html");
  // SAFETY: Only options of the type "actions" hold changes instead of data.
  const json = contentOf("json") as Value[];
  return [
    ...options.flatMap(olderOption),
    ...(html.length > 0
      ? [{ action: "setContent", content: html.join("") }]
      : []),
    ...(json.length > 0 ? [{ action: "setJson", content: json }] : []),
    ...listIn(item.metrics)
      .filter(({ type }) => type === "click")
      .map(({ eventToken: clickTrackId, selector }) =>
        isFilled(selector)
          ? { action: "trackClick", clickTrackId, selector }
          : { action: "signalClick", clickTrackId }
      ),
  ];
};
/** Describe an answer in the form that `getOffer` has always returned. */
export const toLegacyOffers = (response: DeliveryResponse): LegacyOffer[] => {
  const { mboxes, pageLoad } = itemsIn(response);
  return [pageLoad ?? {}, ...mboxes].flatMap(olderItem);
};

const newerAction = (offer: LegacyOffer): OfferAction[] => {
  const { action, attribute, content, from, style = {}, to, value } = offer;
  const { cssSelector, selector } = offer;
  const place = { cssSelector, selector };
  const type = newerNames.get(action);
  if (type) {
    return [{ content, type, ...place }];
  }
  switch (action) {
    case "rearrange": {
      return [{ content: { from, to }, type: action, ...place }];
    }
    case "remove": {
      return [{ type: action, ...place }];
    }
    case "setAttribute": {
      return attribute === "src"
        ? [{ content: value, type: "setImageSource", ...place }]
        : [{ content: { [String(attribute)]: value }, type: action, ...place }];
    }
    case "setStyle": {
      const { height, left, top, width } = fieldsOf(style);
      const resizes = present(width) && present(height);
      const fallback = resizes ? "resize" : action;
      const moves = present(left) && present(top);
      return [{ content: style, type: moves ? "move" : fallback, ...place }];
    }
    default: {
      return [];
    }
  }
};
const plainOptions = (offer: LegacyOffer): OfferOption[] => {
  const { action, content, url } = offer;
  switch (action) {
    case "redirect": {
      return [{ content: url, type: "redirect" }];
    }
    case "setContent": {
      return [{ content, type: "html" }];
    }
    case "setJson": {
      return (Array.isArray(content) ? content : []).map((item) => ({
        content: item,
        type: "json",
      }));
    }
    default: {
      return [];
    }
  }
};
const clicksIn = (offers: LegacyOffer[], action: string): OfferMetric[] =>
  offers
    .filter((offer) => offer.action === action)
    .map(({ clickTrackId, selector }) => ({
      eventToken: clickTrackId,
      type: "click",
      ...(present(selector) && { selector }),
    }));

/** Content with a place of its own is a change. Other content fills the target. */
const isPlaced = ({ action, cssSelector, selector }: LegacyOffer) =>
  action !== "setContent" || (isFilled(selector) && isFilled(cssSelector));

/** Read offers in the older form, for the page load or for one mbox. */
export const fromLegacyOffers = (
  mbox: string,
  offers: LegacyOffer[],
  forPage: boolean
): DeliveryResponse => {
  if (!forPage) {
    const options = offers.flatMap(plainOptions);
    const metrics = clicksIn(offers, "signalClick");
    return {
      execute: {
        mboxes: [
          {
            name: mbox,
            ...(options.length > 0 && { options }),
            ...(metrics.length > 0 && { metrics }),
          },
        ],
      },
    };
  }
  const actions = offers.filter(isPlaced).flatMap(newerAction);
  const options = [
    ...offers
      .filter((offer) => offer.action !== "setContent" || !isPlaced(offer))
      .flatMap(plainOptions),
    ...(actions.length > 0 ? [{ content: actions, type: "actions" }] : []),
  ];
  const metrics = clicksIn(offers, "trackClick");
  const pageLoad = {
    ...(options.length > 0 && { options }),
    ...(metrics.length > 0 && { metrics }),
  };
  return isEmpty(pageLoad) ? {} : { execute: { pageLoad } };
};
