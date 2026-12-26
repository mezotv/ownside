export const version = "9.74.25";
export const build = "d1c72e54";
/** Element ID that the original gives to its frame. Page code looks for it. */
export const hostId = "front-chat-iframe";
export const settingsHost = "https://chat.frontapp.com";
export const webhook = "https://chat-webhook.frontapp.com/front-chat";
export const homePage =
  "https://front.com/?utm_source=frontapp&utm_medium=in_app&utm_campaign=ongoing_front-chat_awareness_global";

/** The longest reply in bytes. No answer of the service comes close. */
export const longestReply = 10_000_000;

export const second = 1000;
export const minute = 60 * second;
export const hour = 60 * minute;
export const day = 24 * hour;

const region = /^[a-z\d-]{1,40}$/u;
/** The region comes from remote data and becomes part of a host name. */
export const serverOf = (name: string) =>
  `https://${region.test(name) ? name : "us-west-1"}-chat-server.frontapp.com`;
export const realtimeOf = (name: string) =>
  `wss://front-${name.startsWith("eu") ? "eu" : "us"}-realtime.ably.io/`;
