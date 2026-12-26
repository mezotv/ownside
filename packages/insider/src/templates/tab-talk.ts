import type {
  CampaignSettings,
  TabTalkSettings,
} from "../campaign-settings.js";
import { SECOND } from "../clock.js";
import type { CampaignParts } from "../custom-campaigns.js";
import { findAll } from "../elements.js";
import { EVENTS } from "../events.js";
import { CAMPAIGN_PREFIX } from "../names.js";
import type { Site } from "../site.js";
import type { TemplateLogs } from "./template-logs.js";

export const TAB_TALK = "tab-talk";
const iconId = "ins-tab-talk-dynamic-favicon";
const icons = [
  "shortcut",
  "icon",
  "shortcut icon",
  "icon shortcut",
  "apple-touch-icon",
]
  .map((name) => `link[rel="${name}"]`)
  .join(",");
const joiner = "\u200D";
const invisible = "\u200E";

/** Split a text into the parts that may leave the title together. */
const splitText = (text: string) => {
  const parts: string[] = [];
  let isJoined = false;
  for (const symbol of text) {
    // Emoji that a joiner connects stay whole. So does a joiner after an emoji.
    const { length } = parts;
    const previous = parts[length - 1] ?? "";
    const isEmoji = symbol.length === 2;
    if (
      length > 0 &&
      (isJoined || (symbol === joiner && previous.length > 1))
    ) {
      parts[length - 1] = previous + symbol;
    } else {
      parts.push(symbol);
    }
    isJoined = symbol === joiner && !isEmoji;
  }
  return parts;
};
/** Every title of the moving text, in order. */
const movingTitles = (message: string) => {
  const text = `${message} - `;
  let start = 0;
  return splitText(text).map((part) => {
    const title = text.slice(start) + text.slice(0, start);
    start += part.length;
    return title;
  });
};
const hasEmoji = (text: string) => [...text].length !== text.length;

/** Change the title and the icon of the page. The result puts them back. */
const animate = ({ animation, favicon, message }: TabTalkSettings) => {
  const { title } = document;
  const originals = findAll(icons)
    .filter(({ id }) => id !== iconId)
    .map((element) => ({ element, href: element.getAttribute("href") }));
  let timer: ReturnType<typeof setInterval> | undefined;
  if (animation === 0) {
    document.title = message;
  } else if (animation === 1) {
    const titles = movingTitles(message);
    let step = 0;
    timer = setInterval(
      () => {
        document.title = titles[step % titles.length] ?? message;
        step += 1;
      },
      hasEmoji(message) ? SECOND / 2 : SECOND / 5
    );
  } else {
    timer = setInterval(() => {
      document.title = document.title === message ? invisible : message;
    }, SECOND);
  }
  for (const { element } of originals) {
    element.setAttribute("href", favicon);
  }
  if (originals.length === 0) {
    const icon = document.createElement("link");
    icon.rel = "shortcut icon";
    icon.setAttribute("href", favicon);
    icon.id = iconId;
    document.head.append(icon);
  }
  return () => {
    clearInterval(timer);
    for (const { element, href } of originals) {
      if (href === null) {
        element.removeAttribute("href");
      } else {
        element.setAttribute("href", href);
      }
    }
    document.querySelector(`#${iconId}`)?.remove();
    document.title = title;
  };
};

/** Call visitors back through the title of the page while they look at another one. */
export const createTabTalk = (
  site: Site,
  parts: CampaignParts,
  logs: TemplateLogs
) => {
  const { bus, signal, store } = site;
  const { campaigns, expiry, resolver, triggers } = parts;
  let visible: CampaignSettings | undefined;
  let start: ReturnType<typeof setTimeout> | undefined;
  let stop: ReturnType<typeof setTimeout> | undefined;
  let restore: (() => void) | undefined;
  let isLeaving = false;

  const stopAnimation = () => {
    restore?.();
    restore = undefined;
  };
  const stopTimers = () => {
    clearTimeout(start);
    clearTimeout(stop);
    start = undefined;
    stop = undefined;
  };
  const callBack = (campaign: CampaignSettings, settings: TabTalkSettings) => {
    if (!campaigns.isControlGroup(campaign.id)) {
      restore = animate(settings);
    }
    logs.impression(campaign, false);
    expiry.update(campaign);
    bus.dispatch(EVENTS.infoCampaignShown, campaign);
    if (campaign.ac) {
      stop = setTimeout(stopAnimation, campaign.ac.i);
    }
  };
  const welcomeBack = (campaign: CampaignSettings) => {
    stopTimers();
    stopAnimation();
    const name = CAMPAIGN_PREFIX + campaign.id;
    const stored = store.entries().find((entry) => entry.name === name);
    const isOver = Date.now() > (stored?.expires ?? Number.POSITIVE_INFINITY);
    if (!isOver && !campaigns.status(campaign.id).joined) {
      logs.join(campaign);
      expiry.update(campaign);
    }
  };
  const followPage = () => {
    window.addEventListener(
      "pagehide",
      () => {
        isLeaving = true;
        clearTimeout(start);
        start = undefined;
      },
      { signal }
    );
    window.addEventListener(
      "pageshow",
      ({ persisted }) => {
        isLeaving &&= !persisted;
      },
      { signal }
    );
  };
  signal.addEventListener(
    "abort",
    () => {
      stopTimers();
      stopAnimation();
    },
    { once: true }
  );

  const show = (campaign: CampaignSettings) => {
    const { ttt: talk } = campaign;
    if (!talk || visible) {
      return;
    }
    visible = campaign;
    followPage();
    triggers.show(campaign, () => {
      if (document.visibilityState === "visible") {
        if (campaigns.storage(campaign.id)) {
          welcomeBack(campaign);
        }
      } else if (!start && !isLeaving) {
        start = setTimeout(() => callBack(campaign, talk), campaign.tto ?? 0);
      }
    });
  };
  return {
    showAll(list: CampaignSettings[]) {
      for (const campaign of resolver.resolve(list, [TAB_TALK])) {
        show(campaign);
      }
    },
  };
};
