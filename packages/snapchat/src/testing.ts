import { readStorage, writeStorage } from "@ownside/core/storage";
import { parseFields, textOf } from "@ownside/core/values";

import { addressId } from "./identity.js";
import { isUuid } from "./tokens.js";

const key = "_scTestEvent";
const duration = 3_600_000;
const trusted =
  /^https:\/\/(?:[\w-]+\.)*(?:snapchat\.com|snap-dev\.net|sc-corp\.net)$/iu;

interface Parts {
  /** Whether the site knows a pixel. Anyone can put another one in an address. */
  isKnown: (pixel: string) => boolean;
  signal: AbortSignal;
  use: (pixel: string) => void;
}
/**
 * Follow Snap's event test tool, which sends all events to one test pixel for an hour.
 * Call the result after each new pixel, because the address is read before any is known.
 */
export const observeTestMode = ({ isKnown, signal, use }: Parts) => {
  const start = (pixel: string) => {
    use(pixel);
    writeStorage("localStorage", key, `${pixel}|${Date.now()}`);
  };
  const [text, since] = (readStorage("localStorage", key) ?? "").split("|");
  let saved =
    text && isUuid(text) && Number(since) > Date.now() - duration
      ? text.toLowerCase()
      : undefined;
  let requested =
    addressId("ScTestModeId", location.href) ??
    addressId("ScTestModeId", document.referrer);
  const check = () => {
    if (requested && isKnown(requested)) {
      start(requested);
      requested = undefined;
      saved = undefined;
    } else if (saved && isKnown(saved)) {
      use(saved);
      saved = undefined;
    }
  };
  check();
  window.addEventListener(
    "message",
    ({ data, origin, source }: MessageEvent<string>) => {
      if (!trusted.test(origin)) {
        return;
      }
      const message = parseFields(data);
      const pixel = textOf(message?.pixel_id)?.toLowerCase();
      if (message?.is_test && pixel && isKnown(pixel)) {
        start(pixel);
        requested = undefined;
        saved = undefined;
        source?.postMessage("Test-Event: sent", { targetOrigin: origin });
      }
    },
    { signal }
  );
  return check;
};
export const clearTestMode = () => writeStorage("localStorage", key, null);
