import { request } from "@ownside/core/request";
import {
  fieldsOf,
  isFields,
  isFlag,
  isNumber,
  isText,
  listOf,
  numberOf,
  parseFields,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import { parseColor } from "@ownside/widget/theme";

import { isLocale } from "./labels.js";
import type { FrontChatLocale } from "./labels.js";
import type { Setup } from "./options.js";
import { day, hour, longestReply, minute, settingsHost } from "./wire.js";

export interface Hours {
  days: readonly number[];
  /** Minutes after midnight. */
  end: number;
  start: number;
}
export interface Look {
  /** False hides the names or the pictures of teammates. */
  avatars: boolean;
  names: boolean;
}
export interface Settings {
  alwaysScroll: boolean;
  blackSecondary: boolean;
  bottom: number;
  channel: string;
  color: string;
  company?: string;
  defaultLauncher: boolean;
  email: {
    asks: boolean;
    contact: boolean;
    name: boolean;
    prompt: string;
  };
  expandOnShow: boolean;
  hasLogo: boolean;
  heading: string;
  hidden: {
    close: boolean;
    expand: boolean;
    header: boolean;
  };
  hideOutsideHours: boolean;
  hours: readonly Hours[];
  keepOpen: boolean;
  knowledgeBase?: { id: number; url: string };
  left: boolean;
  locale: FrontChatLocale;
  mimeTypes?: readonly string[];
  pushes: boolean;
  poweredBy: boolean;
  privacy?: { link?: string; message: string };
  refreshAfter: number;
  region: string;
  reloadOnClose: boolean;
  shows: Look;
  side: number;
  sound: {
    mutable: boolean;
    name: "fun" | "twig";
    when: "always" | "never" | "when_unfocused";
  };
  subHeading: string;
  timezone?: string;
  webview: boolean;
  welcome?: string;
}

/** Init options that replace a setting of the account. */
const overrides = [
  "color",
  "isMobileWebview",
  "notificationSound",
  "shouldAlwaysScrollOnMessage",
  "shouldExpandOnShowWindow",
  "shouldHideCloseButton",
  "shouldHideExpandButton",
  "shouldHideHeader",
  "shouldMobileRefreshOnClose",
  "useDefaultLauncher",
  "welcomeMessageAppearance",
];
const defaultColor = "#cbd400";
const defaultSpacing = 20;
const longest = 7 * day;

/** Relative luminance, from 0 for black to 1 for white. */
export const brightness = (color: string) => {
  const [red = 0, green = 0, blue = 0] = (parseColor(color) ?? []).map(
    (part) => {
      const share = part / 255;
      return share <= 0.03928
        ? share / 12.92
        : ((share + 0.055) / 1.055) ** 2.4;
    }
  );
  return 0.2126 * red + 0.7152 * green + 0.0722 * blue;
};
export const isDark = (color: string) => {
  const parts = parseColor(color) ?? [0, 0, 0];
  return (Math.max(...parts) + Math.min(...parts)) / 510 < 0.44;
};

const clock = /^(?<hours>\d{1,2}):(?<minutes>\d{2})/u;
const minutesOf = (value: Value) => {
  const { hours, minutes } = clock.exec(textOf(value) ?? "")?.groups ?? {};
  return hours && minutes ? Number(hours) * 60 + Number(minutes) : undefined;
};
const readHours = (rules: Value): Hours[] =>
  listOf(rules).flatMap((rule) => {
    const { days, timerange } = fieldsOf(rule);
    const { end_time: until, start_time: from } = fieldsOf(timerange);
    const end = minutesOf(until);
    const start = minutesOf(from);
    return end === undefined || start === undefined
      ? []
      : [{ days: listOf(days).filter(isNumber), end, start }];
  });

const soundWhen = (value: Value) =>
  value === "always" || value === "when_unfocused" ? value : "never";

const readEmail = (value: Value): Settings["email"] => {
  const { enabled, mode, prompt, requiredInfo } = fieldsOf(value);
  const contact = mode === "REQUIRED";
  // An entry with neither a mode nor a switch comes from old accounts and is on.
  const switchedOn = isFields(value) && (enabled ?? true) === true;
  return {
    asks: mode === "OPTIONAL" || (!mode && switchedOn),
    contact,
    name: contact && requiredInfo === "NAME_AND_EMAIL",
    prompt: textOf(prompt) ?? "",
  };
};
const readPrivacy = (value: Value): Settings["privacy"] => {
  const { enabled, message, privacyPolicyLink: link } = fieldsOf(value);
  const text = textOf(message);
  return enabled === true && text
    ? { message: text, ...(isText(link) && link && { link }) }
    : undefined;
};
const readSecondary = (data: Fields, color: string) =>
  data.shouldUseBlackSecondaryColor === undefined
    ? brightness(color) > 0.5
    : data.shouldUseBlackSecondaryColor === true &&
      textOf(data.secondaryColor)?.toLowerCase() === "#000";
const readTypes = (value: Value) =>
  Array.isArray(value) ? value.filter(isText) : undefined;
const flag = (value: Value, fallback = false) =>
  isFlag(value) ? value : fallback;
const within = (value: Value, fallback: number, most: number) =>
  Math.min(most, Math.max(0, numberOf(value) ?? fallback));

/** Join the remote settings with the init options of the page, which win. */
export const readSettings = (remote: Fields, setup: Setup): Settings => {
  const data = { ...remote };
  for (const name of overrides) {
    if (setup.appearance[name] !== undefined) {
      data[name] = setup.appearance[name];
    }
  }
  const given = textOf(data.color) ?? "";
  const color = parseColor(given) ? given : defaultColor;
  const placement = fieldsOf(data.widgetPlacement);
  const sound = fieldsOf(data.notificationSound);
  const hours = fieldsOf(data.onlineHours);
  const locale = textOf(data.widgetLocale) ?? "en";
  const mimeTypes = readTypes(data.permittedMimeTypes);
  const privacy = readPrivacy(data.gdprCompliance);
  return {
    alwaysScroll: flag(data.shouldAlwaysScrollOnMessage),
    blackSecondary: readSecondary(remote, color),
    bottom: within(placement.widgetBottomSpacing, defaultSpacing, 5000),
    channel: textOf(data.frontChatChannelToken) ?? "",
    color,
    ...(isText(data.companyName) && { company: data.companyName }),
    defaultLauncher: flag(data.useDefaultLauncher, true),
    email: readEmail(data.emailCapture),
    expandOnShow: flag(data.shouldExpandOnShowWindow),
    hasLogo: Boolean(data.hasUploadedLogo),
    heading: textOf(data.heading) || "Front",
    hidden: {
      close: flag(data.shouldHideCloseButton),
      expand: flag(data.shouldHideExpandButton),
      header: flag(data.shouldHideHeader),
    },
    hideOutsideHours: hours.shouldHideWhenOutsideOnlineHours === true,
    hours: readHours(hours.rules),
    keepOpen: flag(data.shouldOptOutEndConversation),
    left: placement.widgetPlacementLocation === "bottom_left",
    locale: isLocale(locale) ? locale : "en",
    ...(mimeTypes && { mimeTypes }),
    poweredBy: false,
    ...(privacy && { privacy }),
    pushes: fieldsOf(data.pushMessage).enabled === true,
    refreshAfter: within(
      data.widgetConversationRefreshTimeThreshold,
      6 * hour,
      longest
    ),
    region: textOf(data.region) || "us-west-1",
    reloadOnClose: flag(data.shouldMobileRefreshOnClose),
    shows: { avatars: true, names: true },
    side: within(placement.widgetSideSpacing, defaultSpacing, 5000),
    sound: {
      mutable: sound.shouldDisplayMuteButton === true,
      name: sound.sound === "twig" ? "twig" : "fun",
      when: soundWhen(sound.status),
    },
    subHeading: textOf(data.subHeading) ?? "",
    ...(isText(hours.timezone) && { timezone: hours.timezone }),
    webview: flag(data.isMobileWebview),
    ...(isText(data.welcomeMessageAppearance) && {
      welcome: data.welcomeMessageAppearance,
    }),
  };
};

/** Add what the account's plan allows. */
export const applyBilling = (settings: Settings, billing: Fields) => {
  const details = fieldsOf(billing.hideTeammateDetails);
  settings.shows = {
    avatars: details.hideTeammateAvatars !== true,
    names: details.hideTeammateNames !== true,
  };
  settings.poweredBy = billing.shouldRenderPoweredBy === true;
  const id = numberOf(billing.knowledgeBaseId);
  if (id !== undefined) {
    settings.knowledgeBase = {
      id,
      url: textOf(billing.knowledgeBaseUrl) ?? "",
    };
  }
};

const weekdays = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
/** Whether someone is there. Missing or invalid hours count as always open. */
export const isOnline = (
  { hours, timezone }: Pick<Settings, "hours" | "timezone">,
  now = Date.now()
) => {
  if (!timezone || !hours.length) {
    return true;
  }
  try {
    const parts = Object.fromEntries(
      new Intl.DateTimeFormat("en-US", {
        hour: "2-digit",
        hourCycle: "h23",
        minute: "2-digit",
        timeZone: timezone,
        weekday: "short",
      })
        .formatToParts(now)
        .map(({ type, value }) => [type, value])
    );
    const today = weekdays.indexOf(parts.weekday ?? "");
    const time = Number(parts.hour) * 60 + Number(parts.minute);
    return hours.some(({ days, end, start }) => {
      if (end >= start) {
        return days.includes(today) && time >= start && time <= end;
      }
      return (
        (days.includes(today) && time >= start) ||
        (days.includes((today + 6) % 7) && time <= end)
      );
    });
  } catch {
    return true;
  }
};

export const loadSettings = async (chatId: string, signal: AbortSignal) => {
  const { status, text } = await request({
    longest: longestReply,
    method: "GET",
    signal,
    url: `${settingsHost}/${encodeURIComponent(chatId)}/settings?v=${Date.now()}`,
  });
  return status === 200 ? parseFields(text) : undefined;
};

/** The service answers with the address of the picture that the account uploaded. */
export const findLogo = async (chatId: string, signal: AbortSignal) => {
  if (signal.aborted) {
    return;
  }
  const { promise, resolve } = Promise.withResolvers<string | undefined>();
  const address = `${settingsHost}/${encodeURIComponent(chatId)}/logo?v=${Date.now()}`;
  const xhr = new XMLHttpRequest();
  xhr.open("HEAD", address);
  xhr.timeout = minute;
  xhr.addEventListener("loadend", () =>
    resolve(
      xhr.status >= 200 && xhr.status < 300
        ? xhr.responseURL || address
        : undefined
    )
  );
  signal.addEventListener("abort", () => xhr.abort(), { once: true });
  xhr.send();
  return await promise;
};
