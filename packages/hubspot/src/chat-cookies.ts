import { cookieEntries, writeCookie } from "@ownside/core/cookies";
import { fieldsOf, numberOf, parseFields } from "@ownside/core/values";

import type { Edge, Spot } from "./chat-place.js";

const minute = 60_000;
const day = 1440 * minute;
export const lifetimes = {
  day,
  halfHour: 30 * minute,
  sixMonths: 180 * day,
};
/** HubSpot's names, which its pages and support articles refer to. */
export const chatCookies = {
  isOpen: "hs-messages-is-open",
  layout: "hs-spotlight-layout",
  noWelcome: "hs-messages-hide-welcome-message",
  position: "hs-messages-widget-position",
  size: "hs-messages-widget-size",
  spotlightSize: "hs-spotlight-widget-size",
  visitor: "messagesUtk",
};

export const chatDomain = () => location.hostname.replace(/^www\./u, "");
export const readChatCookie = (name: string) =>
  cookieEntries().find(([key]) => key === name)?.[1] ?? "";
export const saveChatCookie = (
  name: string,
  value: string,
  lifetime: number
) => {
  const expires = new Date(Date.now() + lifetime).toUTCString();
  const secure = location.protocol === "https:" ? "; Secure" : "";
  writeCookie(
    name,
    value,
    `expires=${expires}; domain=.${chatDomain()}; path=/; SameSite=Lax${secure}`
  );
};
export const removeChatCookie = (name: string) => saveChatCookie(name, "", -1);

const positionName = (edge: Edge) => `${chatCookies.position}_${edge}`;
export const readPosition = (edge: Edge): Spot | undefined => {
  const { bottom, horizontal } = fieldsOf(
    parseFields(readChatCookie(positionName(edge)))
  );
  const spot = { bottom: numberOf(bottom), horizontal: numberOf(horizontal) };
  return spot.bottom === undefined || spot.horizontal === undefined
    ? undefined
    : { bottom: spot.bottom, horizontal: spot.horizontal };
};
export const savePosition = (edge: Edge, { bottom, horizontal }: Spot) =>
  saveChatCookie(
    positionName(edge),
    `{"horizontal":${horizontal},"bottom":${bottom}}`,
    lifetimes.halfHour
  );
export const removePosition = (edge: Edge) =>
  removeChatCookie(positionName(edge));

const { position, ...others } = chatCookies;
export const chatCookieNames = [
  ...Object.values(others),
  `${position}_left`,
  `${position}_right`,
];
/** Remove everything that the chat keeps in this browser. */
export const forgetChat = () => {
  for (const name of chatCookieNames) {
    removeChatCookie(name);
  }
};
