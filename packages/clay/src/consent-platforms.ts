import { every, exposeGlobal, later } from "@ownside/core/client";
import { fieldsOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

type Listener = () => void;
interface Host extends Window {
  Cookiebot?: { consent?: Fields; hasResponse?: boolean };
  CookiebotOnAccept?: Listener;
  CookiebotOnDecline?: Listener;
  OneTrust?: { IsAlertBoxClosed?: () => boolean };
  OnetrustActiveGroups?: string;
  OptanonWrapper?: Listener;
  Transcend?: {
    consent?: Fields;
    onConsentChange?: (listener: (consent?: Fields) => void) => void;
  };
  airgap?: { getConsent?: () => Fields | undefined };
  getCkyConsent?: () => Fields;
}
/** Whether the visitor allows analytics or marketing. Undefined until they decide. */
type Choice = boolean | undefined;
interface Platform {
  isPresent: (host: Host) => boolean;
  read: (host: Host) => Choice;
  watch: (host: Host, signal: AbortSignal, changed: Listener) => void;
}
const interval = 500;

const extend = <
  Name extends "CookiebotOnAccept" | "CookiebotOnDecline" | "OptanonWrapper",
>(
  host: Host,
  signal: AbortSignal,
  name: Name,
  listener: Listener
) => {
  const previous = host[name];
  const restore = exposeGlobal(host, name, () => {
    previous?.();
    listener();
  });
  signal.addEventListener("abort", restore, { once: true });
};

const cookiebot: Platform = {
  isPresent: (host) => Boolean(host.Cookiebot),
  read({ Cookiebot }) {
    if (Cookiebot?.hasResponse && Cookiebot.consent) {
      const { marketing, statistics } = Cookiebot.consent;
      return Boolean(statistics || marketing);
    }
  },
  watch(host, signal, changed) {
    extend(host, signal, "CookiebotOnAccept", changed);
    extend(host, signal, "CookiebotOnDecline", changed);
    if (!host.Cookiebot?.hasResponse) {
      const stop = every(signal, interval, () => {
        if (host.Cookiebot?.hasResponse) {
          stop();
          changed();
        }
      });
    }
  },
};

const oneTrust: Platform = {
  isPresent: (host) => Boolean(host.OneTrust || host.OptanonWrapper),
  read({ OneTrust, OnetrustActiveGroups = "" }) {
    if (OneTrust?.IsAlertBoxClosed?.()) {
      return OnetrustActiveGroups.split(",").some((group) =>
        ["C0002", "C0004", "2", "4"].includes(group.trim())
      );
    }
  },
  watch(host, signal, changed) {
    extend(host, signal, "OptanonWrapper", () => {
      later(signal, 100, changed);
    });
  },
};

const airgapConsent = ({ airgap }: Host) => {
  try {
    const consent = airgap?.getConsent?.();
    return consent?.confirmed ? fieldsOf(consent.purposes) : undefined;
  } catch {
    // Transcend may still be starting.
  }
};
const transcend: Platform = {
  isPresent: (host) => Boolean(host.Transcend || host.airgap),
  read(host) {
    const purposes = airgapConsent(host);
    if (purposes) {
      return Boolean(purposes.Analytics || purposes.Advertising);
    }
    const consent = host.Transcend?.consent;
    return consent && Boolean(consent.analytics || consent.advertising);
  },
  watch(host, signal, changed) {
    host.Transcend?.onConsentChange?.(() => {
      if (!signal.aborted) {
        changed();
      }
    });
    if (host.airgap) {
      let last = JSON.stringify(airgapConsent(host));
      every(signal, interval, () => {
        const next = JSON.stringify(airgapConsent(host));
        if (next && next !== last) {
          last = next;
          changed();
        }
      });
    }
  },
};

const cookieYes: Platform = {
  isPresent: (host) => Boolean(host.getCkyConsent),
  read(host) {
    const consent = host.getCkyConsent?.();
    if (consent && consent.isUserActionCompleted !== false) {
      const choices = { ...consent, ...fieldsOf(consent.categories) };
      return Boolean(choices.analytics || choices.advertisement);
    }
  },
  watch(_host, signal, changed) {
    document.addEventListener("cookieyes_consent_update", changed, { signal });
  },
};

/** Follow the first consent platform that is already on the page. Reports its current choice at once. */
export const followPlatform = (
  signal: AbortSignal,
  decided: (isAllowed: boolean) => void
) => {
  const host: Host = window;
  const platform = [cookiebot, oneTrust, transcend, cookieYes].find((entry) =>
    entry.isPresent(host)
  );
  if (!platform) {
    return;
  }
  const report = () => {
    const isAllowed = platform.read(host);
    if (isAllowed !== undefined) {
      decided(isAllowed);
    }
  };
  report();
  platform.watch(host, signal, report);
};
