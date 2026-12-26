import { followPlatform } from "./consent-platforms.js";
import { forgetDigests } from "./digests.js";
import { forgetOrganisation } from "./organisation.js";
import { keepTabValues, lastingStore, tabStore, year } from "./store.js";
import type { Store } from "./store.js";

const refusal = "consent_denied";
/**
 * `granted` keeps identifiers across visits, `tab` keeps them until the tab closes,
 * and `stopped` neither stores nor sends anything.
 */
export type Mode = "granted" | "stopped" | "tab";

interface ConsentOptions {
  changed: (mode: Mode, store: Store) => void;
  choice: boolean | undefined;
  /** What a refusal means: Clay's own cookieless mode, or a full stop. */
  cookieless: boolean;
  prefix: string;
  /** Whether the account waits for permission before it stores anything lasting. */
  waits: boolean;
}

export const consentKeeper = (
  signal: AbortSignal,
  { changed, choice, cookieless, prefix, waits }: ConsentOptions
) => {
  const tab = tabStore(prefix);
  const lasting = lastingStore(prefix);
  const refused: Mode = cookieless ? "tab" : "stopped";
  let isHeld = choice === false;
  let mode: Mode = "stopped";
  let isReady = false;

  const move = (next: Mode) => {
    if (next === mode) {
      return;
    }
    mode = next;
    if (next === "granted") {
      keepTabValues(tab, lasting);
    }
    if (isReady) {
      changed(mode, next === "granted" ? lasting : tab);
    }
  };
  const hasRefused = () => lasting.read(refusal) !== null;
  const forget = () => {
    lasting.clear();
    if (refused === "stopped" || isHeld) {
      tab.clear();
      forgetDigests();
      forgetOrganisation();
    }
  };
  const give = () => {
    isHeld = false;
    lasting.remove(refusal);
    move("granted");
  };
  const start = () => {
    if (hasRefused()) {
      move(refused);
    } else {
      const isKnown = Boolean(
        lasting.read("device_id") || lasting.read("session")
      );
      move(waits && !isKnown ? "tab" : "granted");
    }
  };

  let platform: boolean | undefined;
  followPlatform(signal, (isAllowed) => {
    platform = isAllowed;
    if (isHeld || !isReady) {
      return;
    }
    if (!isAllowed) {
      forget();
      move(refused);
    } else if (!hasRefused()) {
      move("granted");
    }
  });
  if (!isHeld) {
    if (choice) {
      give();
    } else if (platform === undefined) {
      start();
    } else {
      move(platform && !hasRefused() ? "granted" : refused);
    }
  }
  isReady = true;

  return {
    /** The visitor refuses. This is remembered for a year. */
    deny() {
      forget();
      lasting.write(refusal, "1", { cookie: true, expires: year });
      move(refused);
    },
    give,
    /** Stop at once, whatever a refusal means otherwise. */
    halt() {
      isHeld = true;
      forget();
      move("stopped");
    },
    get mode() {
      return mode;
    },
    get store() {
      return mode === "granted" ? lasting : tab;
    },
  };
};
export type ConsentKeeper = ReturnType<typeof consentKeeper>;
