import { fieldsOf, isFields, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

import { defaultDownloads } from "./config.js";
import type { Config, LinkClick, LinkDetails } from "./config.js";
import { cloneFields, valueAt } from "./data.js";
import type { ClickDraft, Extension } from "./extension.js";
import { describeLink } from "./links.js";
import type { Runtime } from "./runtime.js";
import type { Store } from "./storage.js";

/** Details of a click, with any version that the page has rewritten. */
interface Click {
  data?: Fields | undefined;
  details: LinkDetails;
  xdm?: Fields | undefined;
}

const isLink = (details: LinkDetails) =>
  Boolean(
    details.linkUrl &&
    details.linkType &&
    details.linkName &&
    details.linkRegion
  );
const isActivity = (details: LinkDetails) =>
  Boolean(details.pageName && details.linkName && details.linkRegion) &&
  details.pageIDType !== undefined;

const xdmOf = (details: LinkDetails): Fields => ({
  eventType: "web.webinteraction.linkClicks",
  web: {
    webInteraction: {
      URL: details.linkUrl,
      linkClicks: { value: 1 },
      name: details.linkName,
      region: details.linkRegion,
      type: details.linkType,
    },
  },
});
const dataOf = (details: LinkDetails): Fields => ({
  __adobe: {
    analytics: {
      contextData: {
        a: {
          activitymap: {
            link: details.linkName,
            page: details.pageName,
            pageIDType: details.pageIDType,
            region: details.linkRegion,
          },
        },
      },
    },
  },
});

/** Read the details back from a click that the page has changed. */
const detailsFrom = ({ clickedElement, data, xdm }: LinkClick) => {
  const details: LinkDetails = { clickedElement };
  const link = valueAt(xdm, "web.webInteraction");
  if (isFields(link)) {
    details.linkName = textOf(link["name"]);
    details.linkRegion = textOf(link["region"]);
    details.linkType = textOf(link["type"]);
    details.linkUrl = textOf(link["URL"]);
  }
  const activity = valueAt(data, "__adobe.analytics.contextData.a.activitymap");
  if (isFields(activity)) {
    details.pageName = textOf(activity["page"]);
    details.linkName = textOf(activity["link"]) || details.linkName;
    details.linkRegion = textOf(activity["region"]) || details.linkRegion;
    if (activity["pageIDType"] !== undefined) {
      details.pageIDType = Number(activity["pageIDType"]);
    }
  }
  return details;
};

const filtered = (details: LinkDetails, config: Config): Click | undefined => {
  const { filterClickDetails } = config.clickCollection;
  if (filterClickDetails) {
    return filterClickDetails(details) === false ? undefined : { details };
  }
  const { onBeforeLinkClickSend } = config;
  if (!onBeforeLinkClickSend || !(isLink(details) || isActivity(details))) {
    return { details };
  }
  const click: LinkClick = {
    clickedElement: details.clickedElement,
    ...(isLink(details) && { xdm: xdmOf(details) }),
    ...(isActivity(details) && { data: dataOf(details) }),
  };
  return onBeforeLinkClickSend(click) === false
    ? undefined
    : { data: click.data, details: detailsFrom(click), xdm: click.xdm };
};

const storageKey = "clickData";
const createMemory = (store: Store) => ({
  load(): LinkDetails {
    // SAFETY: Only this module writes the value.
    return JSON.parse(store.read(storageKey) ?? "{}") as LinkDetails;
  },
  save({ clickedElement: _element, ...details }: LinkDetails) {
    store.write(storageKey, JSON.stringify(details));
  },
});

/** Adobe's Activity Map overlay is open, so clicks are not visits. */
const isOverlayOpen = () => document.querySelector("#cppXYctnr") !== null;

const allowedTypes = ({ clickCollection }: Config) =>
  new Map([
    ["download", clickCollection.downloadLinkEnabled],
    ["exit", clickCollection.externalLinkEnabled],
    ["other", clickCollection.internalLinkEnabled],
  ]);

export type InspectLink = (element: Element) => LinkDetails;

/** Measure link clicks, and join internal ones to the next page view if asked. */
export const clicksExtension = (
  { config, logger, signal }: Runtime,
  store: Store
): Extension & { inspect: InspectLink } => {
  const { clickCollection, clickCollectionEnabled } = config;
  const memory = createMemory(store);
  if (!clickCollectionEnabled) {
    const ignored = [
      ["onBeforeLinkClickSend", Boolean(config.onBeforeLinkClickSend)],
      [
        "downloadLinkQualifier",
        config.downloadLinkQualifier !== defaultDownloads,
      ],
    ] as const;
    for (const [name, present] of ignored) {
      if (present) {
        logger.warn(
          `The '${name}' configuration was provided but will be ignored because clickCollectionEnabled is false.`
        );
      }
    }
  }
  const inspectClick = (element: Element): Click => {
    const details = describeLink(element, config);
    if (!details) {
      return { details: {} };
    }
    const { pageName } = memory.load();
    if (pageName) {
      Object.assign(details, { pageIDType: 1, pageName });
    }
    const click = filtered(details, config);
    if (!click) {
      logger.info(
        "Clicked element properties were rejected by filter function."
      );
    }
    return click ?? { details: {} };
  };
  const click = ({ element, event }: ClickDraft) => {
    if (!clickCollectionEnabled) {
      return;
    }
    const { data, details, xdm } = inspectClick(element);
    // The page's filter can end consent.
    if (signal.aborted || isOverlayOpen()) {
      return;
    }
    const link = isLink(details);
    const type = details.linkType ?? "";
    if (link && allowedTypes(config).get(type) === false) {
      logger.info(
        `Cancelling link click event due to clickCollection.${type}LinkEnabled = false.`
      );
      return;
    }
    const canWait =
      clickCollection.eventGroupingEnabled &&
      (!config.onBeforeLinkClickSend || clickCollection.filterClickDetails);
    const internal =
      link &&
      type === "other" &&
      new URL(String(details.linkUrl), location.href).hostname ===
        location.hostname;
    if (link && !(canWait && internal)) {
      event.mergeXdm(xdm ?? xdmOf(details));
      event.mergeData(data ?? dataOf(details));
      const { pageIDType, pageName } = details;
      memory.save({ pageIDType, pageName });
    } else if (link || isActivity(details)) {
      memory.save(details);
    }
  };
  return {
    hooks: {
      click,
      event({ event }) {
        const name = valueAt(event.content(), "xdm.web.webPageDetails.name");
        if (name === undefined) {
          return;
        }
        if (clickCollection.eventGroupingEnabled && !isOverlayOpen()) {
          const details = memory.load();
          if (isLink(details)) {
            event.mergeXdm({ web: fieldsOf(xdmOf(details)["web"]) });
          }
          if (isActivity(details)) {
            event.mergeData(cloneFields(dataOf(details)));
          }
        }
        memory.save({ pageIDType: 1, pageName: String(name) });
      },
    },
    inspect: (element) => inspectClick(element).details,
    name: "ActivityCollector",
  };
};
