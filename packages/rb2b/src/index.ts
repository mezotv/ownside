import {
  consentGate,
  exposeGlobal,
  installOnce,
  later,
  pendingWork,
} from "@ownside/core/client";
import { installations } from "@ownside/core/lifecycle";
import type { Fields } from "@ownside/core/values";

import { cookieYesGrant, whenPermitted } from "./cookieyes.js";
import {
  askPartners,
  digests,
  findPlace,
  hasDigest,
  savedLocation,
} from "./partners.js";
import type { Place } from "./partners.js";
import { createStore, day, forgetStored } from "./store.js";
import type { LiveIntentClient, Rb2bGlobal, Rb2bOptions } from "./types.js";
import {
  identifiers,
  isAutomated,
  refusesSale,
  saveEmailDigest,
  saveHubSpotId,
  saveReferrer,
} from "./visitor.js";

export type * from "./types.js";

const startDelay = 3000;
const shortestVisit = 6000;
const emailDelay = 2000;
const verificationDelay = 2000;

/** Short patterns match the whole path. */
const matchesPath = (patterns: string[]) => {
  const path = location.pathname.toLowerCase();
  return patterns
    .map((pattern) => pattern.toLowerCase())
    .some((pattern) =>
      pattern.length <= 3 ? path === pattern : path.includes(pattern)
    );
};

const answerDashboard = (signal: AbortSignal, accountKey: string) => {
  if (!location.href.includes("verifyge=true")) {
    return;
  }
  const opener: Window | null = window.opener;
  if (opener && !opener.closed) {
    opener.postMessage(`verify_script~${accountKey}`, "*");
    later(signal, verificationDelay, () => window.close());
  } else {
    location.href = `https://app.rb2b.com/script/browser_verification?verification=${accountKey}&domain=${location.hostname}`;
  }
};

/** Create a client that neither reads nor writes page globals. */
export const createRb2b = ({
  accountKey,
  apiGateway = "9xgnrndqve",
  autoTrigger = true,
  companyCollection = true,
  consent = true,
  disableEvents = false,
  disableRepeats = false,
  domains = [],
  excludeOnUrl = [],
  externalCookie,
  geoFence = true,
  geography,
  identity = {},
  options,
  scriptUrl = `https://ddwl4m2hdecbv.cloudfront.net/b/${accountKey}/${accountKey}.js.gz`,
  triggerOnUrl = [],
  verification = false,
}: Rb2bOptions) => {
  if (!/^\w+$/u.test(accountKey)) {
    throw new TypeError("Missing or invalid RB2B account key");
  }
  const { settled, track } = pendingWork();
  let externalId: string | undefined;
  let active: AbortSignal | undefined;
  let collect: (() => void) | undefined;
  let wanted = false;
  let denied = false;
  const identityClients = new Set<LiveIntentClient>();
  const store = () => createStore(accountKey);

  /** Whether the site's rules select this page. */
  const isChosen = () =>
    autoTrigger ? !matchesPath(excludeOnUrl) : matchesPath(triggerOnUrl);

  const run = async (signal: AbortSignal) => {
    const startedAt = Date.now();
    const isEligible =
      !disableEvents &&
      !refusesSale() &&
      navigator.cookieEnabled &&
      !isAutomated() &&
      window.parent === window;
    if (!isEligible) {
      return;
    }
    // The original stores IDs first. Even its probe cookie waits for the answer here.
    await cookieYesGrant(signal);
    if (signal.aborted || refusesSale()) {
      return;
    }
    const saved = store();
    if (saved.read("_reb2bloaded") === "true") {
      return;
    }
    saved.save("_reb2bloaded", "true", { age: 1 });
    if (
      domains.length > 0 &&
      !domains.some((domain) => location.host.includes(domain))
    ) {
      return;
    }
    saveReferrer(saved);
    saveEmailDigest(saved);
    const { session, visitor } = identifiers(saved);
    if (saved.read("_reb2bignorerepeats")) {
      return;
    }

    let known = false;
    let found: Place = { inside: false, proxy: false };
    let sent = false;
    const visit = (): Fields => {
      const { referrer, title } = document;
      const details: Fields = {
        external_id: externalId,
        fbc: saved.read("_fbc"),
        fbp: saved.read("_fbp"),
        geo: savedLocation(saved),
        hs_hubspotutk: saved.readEncoded("_reb2butk"),
        last_referrer: referrer,
        options,
        referrer: saved.read("_reb2bref"),
        title,
      };
      return {
        account_data: digests(saved),
        extra_data: {
          ...Object.fromEntries(
            Object.entries(details).filter(([, value]) => value)
          ),
          guid: visitor,
          script_url: scriptUrl,
          session_id: session,
          url: location.href,
        },
        label: accountKey,
        type: "collect",
      };
    };
    const send = async () => {
      const isPerson = known && found.inside;
      const isCompany =
        companyCollection && !found.proxy && (found.inside || !geoFence);
      if (refusesSale() || !(isPerson || isCompany)) {
        return;
      }
      // The server expects Latin text, so the original removes all other characters.
      const text = JSON.stringify(visit()).replaceAll(/[^ -~]/gu, "");
      if (disableRepeats) {
        saved.save("_reb2bignorerepeats", "true", { age: 30 * day });
      }
      try {
        await fetch(
          `https://${apiGateway}.execute-api.us-west-2.amazonaws.com/b2b`,
          {
            body: btoa(text),
            headers: { "Content-Type": "application/json" },
            method: "POST",
            signal,
          }
        );
      } catch {
        // The original does not repeat failed requests.
      }
    };
    const copyCookies = () => {
      saveHubSpotId(saved);
      if (externalCookie) {
        externalId = saved.read(externalCookie);
      }
    };
    const collectOnce = async () => {
      if (sent || signal.aborted || !(known || companyCollection)) {
        return;
      }
      copyCookies();
      sent = true;
      await send();
    };

    const lookUp = async () => {
      found = await findPlace(signal, saved, geography);
      if (found.inside && !signal.aborted) {
        known =
          hasDigest(saved) ||
          (await askPartners(signal, saved, identity, found.proxy, (client) => {
            identityClients.add(client);
            if (denied) {
              client.consent?.(false);
            }
          }));
      }
    };
    let looking: Promise<void> | undefined;
    const lookUpOnce = () => {
      looking ??= lookUp();
      return looking;
    };
    const visitOnce = async () => {
      await lookUpOnce();
      await collectOnce();
    };
    collect = () => track(visitOnce());
    if (wanted) {
      await visitOnce();
    } else if (isChosen()) {
      // A page that the rules leave out asks nobody about its visitor.
      await lookUpOnce();
    }
    later(signal, Math.max(0, startedAt + shortestVisit - Date.now()), () => {
      copyCookies();
      if (isChosen()) {
        track(visitOnce());
      }
    });
  };

  const gate = consentGate((signal) => {
    active = signal;
    if (refusesSale()) {
      return;
    }
    later(signal, startDelay, () => track(run(signal)));
    const { href } = location;
    if (
      href.includes("utm_medium=email") &&
      href.includes("utm_source=hs_email")
    ) {
      later(signal, emailDelay, () =>
        whenPermitted(signal, () => saveHubSpotId(store()))
      );
    }
    if (verification) {
      answerDashboard(signal, accountKey);
    }
  });
  const setConsent = (granted: boolean) => {
    denied = !granted;
    if (!granted) {
      for (const client of identityClients) {
        client.consent?.(false);
      }
      identityClients.clear();
    }
    gate.consent(granted);
    if (!granted) {
      collect = undefined;
      wanted = false;
      externalId = undefined;
      forgetStored(accountKey);
    }
  };
  if (consent) {
    setConsent(true);
  }
  return {
    /** Attach your own visitor ID to the visit. */
    assignIdentity(id: number | string) {
      if (!id || !active || !gate.active || refusesSale()) {
        return;
      }
      const own = String(id);
      externalId = own;
      whenPermitted(active, () =>
        store().save("_reb2beid", own, { age: 360 * day, copy: true })
      );
    },
    /** Send this visit as soon as the visitor's location is known. Each page sends one at most. */
    collect() {
      if (collect) {
        collect();
      } else if (gate.active) {
        wanted = true;
      }
    },
    dispose() {
      gate.dispose();
      collect = undefined;
    },
    flush: settled,
    /** A denial also deletes RB2B's cookies and storage entries. */
    setConsent,
  };
};
type Rb2bClient = ReturnType<typeof createRb2b>;

interface Host extends Window {
  _rb2bCleanup?: () => void;
  rb2bConfig?: { options?: Fields };
  reb2b?: Rb2bGlobal;
}
export interface Rb2bInstallation extends Rb2bClient {
  readonly reb2b: Rb2bGlobal;
}
const registry = installations<Host, Rb2bInstallation>();

/** Replace RB2B's account script and provide `window.reb2b`. */
export const installRb2b = (options: Rb2bOptions): Rb2bInstallation => {
  const host: Host = window;
  return installOnce(registry, host, () => {
    if (host.reb2b) {
      throw new Error("RB2B is already installed");
    }
    const settings = host.rb2bConfig?.options;
    const client = createRb2b({
      ...(settings && { options: settings }),
      ...options,
    });
    const reb2b: Rb2bGlobal = Object.freeze({
      assignIdentity: client.assignIdentity,
      collect: client.collect,
      loaded: true,
    });
    const restore = [exposeGlobal(host, "reb2b", reb2b)];
    const installation: Rb2bInstallation = {
      ...client,
      dispose() {
        client.dispose();
        for (const undo of restore) {
          undo();
        }
      },
      reb2b,
    };
    restore.push(
      exposeGlobal(host, "_rb2bCleanup", () => installation.dispose())
    );
    return installation;
  });
};
