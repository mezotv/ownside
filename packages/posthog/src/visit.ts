import { readCookie } from "@ownside/core/cookies";

import type { Config } from "./options.js";
import type { Persistence } from "./persistence.js";
import { stored } from "./property-names.js";
import type { Session } from "./session.js";
import {
  campaignOf,
  describeTouch,
  direct,
  firstTouch,
  maskReferrer,
  referringDomain,
  searchOf,
} from "./urls.js";
import {
  isMissing,
  isRecord,
  presentOnly,
  recordOf,
  textOf,
} from "./values.js";
import type { Properties } from "./values.js";

const bare = (name: string) => name.replace(/^\$/u, "");
const prefixed = (prefix: string, values: Properties) =>
  Object.fromEntries(
    Object.entries(values).map(([name, value]) => [prefix + bare(name), value])
  );

const readTouch = (saved: Properties, config: Config) => {
  const url = textOf(saved.u);
  const referrer = textOf(saved.r) ?? direct;
  return describeTouch(url ? { r: referrer, u: url } : { r: referrer }, config);
};

/** Remember how the visitor arrived, for this session and for their first visit. */
export const createVisit = (
  config: () => Config,
  persistence: () => Persistence,
  sessionStore: () => Persistence
) => {
  let lastUrl: string | undefined;

  const readCampaign = (): Properties | undefined => {
    if (document.URL === lastUrl) {
      return;
    }
    lastUrl = document.URL;
    const campaign: Properties = campaignOf(document.URL, config(), readCookie);
    if (Object.values(campaign).every(isMissing)) {
      return;
    }
    sessionStore().register(campaign);
    return campaign;
  };

  const initial = () => {
    const store = persistence();
    const first = store.get(stored.initialPerson);
    return {
      ...prefixed("$initial_", recordOf(store.get("$initial_referrer_info"))),
      ...prefixed("$initial_", recordOf(store.get("$initial_campaign_params"))),
      ...(isRecord(first) && prefixed("$initial_", readTouch(first, config()))),
    };
  };

  const entry = () => {
    const saved = recordOf(persistence().get(stored.sessionProps)).props;
    return isRecord(saved) ? readTouch(saved, config()) : {};
  };

  return {
    /** Update stored visit details. Returns campaign parameters that are new. */
    capture() {
      const { save_campaign_params: campaigns, save_referrer: referrers } =
        config();
      const store = sessionStore();
      if (document.referrer) {
        store.register(searchOf(maskReferrer(config())));
      }
      const campaign = campaigns ? readCampaign() : undefined;
      if (referrers) {
        store.registerOnce({
          $referrer: maskReferrer(config()) || direct,
          $referring_domain: referringDomain(document.referrer || direct),
        });
      }
      const { props } = persistence();
      const known =
        props.$initial_campaign_params ||
        props.$initial_referrer_info ||
        (stored.initialPerson in props &&
          props[stored.initialPerson] !== "None");
      if ((campaigns || referrers) && !known) {
        persistence().registerOnce({
          [stored.initialPerson]: { ...firstTouch(config()) },
        });
      }
      return campaign;
    },
    /** Describe the first page of the session, and keep that description for its whole length. */
    follow(session: Session) {
      return session.onChange((sessionId) => {
        const saved = recordOf(persistence().get(stored.sessionProps));
        if (saved.sessionId !== sessionId) {
          persistence().register({
            [stored.sessionProps]: {
              props: { ...firstTouch(config()) },
              sessionId,
            },
          });
        }
      });
    },
    /** Properties that PostHog stores once per person. */
    initial,
    sessionProperties: () =>
      Object.fromEntries(
        Object.entries(presentOnly(entry())).map(([name, value]) => [
          `$session_entry_${name === "$current_url" ? "url" : bare(name)}`,
          value,
        ])
      ),
    setOnce: () => ({ ...initial(), ...entry() }),
  };
};
export type Visit = ReturnType<typeof createVisit>;
