import { replyText } from "@ownside/core/request";

/** The build whose behavior this package follows. */
export const version = "8009868";
/** Zendesk's reporting endpoints expect this constant from every web widget. */
export const reportClient = "1B752747-577B-429A-A0E0-83861AF69088";
export const configOrigin = "https://ekr.zdassets.com";

const longestReply = 10_000_000;
/** Read a reply. One that is too long, or that comes after a refusal, is empty. */
export const bodyOf = async (response: Response, signal?: AbortSignal) =>
  (await replyText(response, longestReply, signal)) ?? "";

/** 32 hexadecimal digits, as Zendesk stores its IDs. */
export const createId = () => crypto.randomUUID().replaceAll("-", "");

const alphabet =
  "ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789_-";
/** A 21-character ID for a message that the service has not confirmed. */
export const temporaryId = () =>
  Array.from(
    crypto.getRandomValues(new Uint8Array(21)),
    (value) => alphabet[value % 64]
  ).join("");
