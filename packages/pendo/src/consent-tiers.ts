import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, isText, listOf } from "@ownside/core/values";

const modes = ["none", "whitelist", "all"] as const;
type TextMode = (typeof modes)[number];
export interface ConsentState {
  analytics: string[];
  guideAnalytics: string[];
  guides: boolean;
  identity: boolean;
  replay: boolean;
  textCollection: TextMode;
  utm: boolean;
}
/** The event type that each choice in a consent tier allows. */
const eventTypes = {
  agentResponse: "agent_response",
  clicks: "click",
  fieldChanges: "change",
  focus: "focus",
  formSubmits: "submit",
  identify: "identify",
  meta: "meta",
  objectMetadata: "objectMetadata",
  pageLoads: "load",
  prompt: "prompt",
  trackEvents: "track",
  userReaction: "user_reaction",
};
const guideEvents = [
  "guideActivity",
  "guideAdvanced",
  "guideDismissed",
  "guideNotSeen",
  "guideSeen",
  "guideSnoozeCanceled",
  "guideSnoozed",
  "guideTimeout",
  "pollResponse",
];
const nothing: ConsentState = {
  analytics: [],
  guideAnalytics: [],
  guides: false,
  identity: false,
  replay: false,
  textCollection: "none",
  utm: false,
};
const textMode = (value: Value): TextMode => {
  const name = value === "allowlist" ? "whitelist" : value;
  return modes.find((mode) => mode === name) ?? "none";
};
const stateOf = (tier: Fields): ConsentState => {
  const analytics = fieldsOf(tier.analytics);
  const events = fieldsOf(analytics.eventCollection);
  const enabled = analytics.enabled === true;
  return {
    analytics: enabled
      ? Object.entries(eventTypes)
          .filter(([name]) => events[name] === true)
          .map(([, type]) => type)
      : [],
    guideAnalytics:
      enabled && events.guideServing === true ? [...guideEvents] : [],
    guides: fieldsOf(tier.guides).enabled === true,
    identity: fieldsOf(tier.visitorIdentity).trackVisitors === true,
    replay: fieldsOf(tier.sessionReplay).enabled === true,
    textCollection: enabled ? textMode(events.textCollectionMode) : "none",
    utm: enabled && events.utmParameters === true,
  };
};
const union = (first: string[], second: string[]) => [
  ...new Set([...first, ...second]),
];
const merge = (first: ConsentState, second: ConsentState): ConsentState => ({
  analytics: union(first.analytics, second.analytics),
  guideAnalytics: union(first.guideAnalytics, second.guideAnalytics),
  guides: first.guides || second.guides,
  identity: first.identity || second.identity,
  replay: first.replay || second.replay,
  textCollection:
    modes.indexOf(second.textCollection) > modes.indexOf(first.textCollection)
      ? second.textCollection
      : first.textCollection,
  utm: first.utm || second.utm,
});
export const tierNames = (tiers: Value): string[] =>
  isText(tiers) ? [tiers] : listOf(tiers).filter((tier) => isText(tier));

/**
 * The cookie consent of a visitor. An account describes its tiers in
 * `cookieConsentCollection`. Without tiers everything that Pendo collects is allowed.
 */
export const createConsentTiers = (collection: () => Value) => {
  let state: ConsentState | undefined;
  return {
    allowsEvent: (type: string) =>
      !state || (state.identity && state.analytics.includes(type)),
    allowsGuideEvent: (type: string) =>
      !state || state.guideAnalytics.includes(type),
    allowsGuides: () => state?.guides ?? true,
    allowsIdentity: () => state?.identity ?? true,
    allowsUtm: () => state?.utm ?? true,
    current: () => state,
    set(tiers: Value) {
      const known = fieldsOf(collection());
      if (Object.keys(known).length === 0) {
        state = undefined;
        return;
      }
      const chosen = tierNames(tiers)
        .map((name) => known[name])
        .filter((tier) => tier !== undefined)
        .map((tier) => stateOf(fieldsOf(tier)));
      state = nothing;
      for (const tier of chosen) {
        state = merge(state, tier);
      }
    },
    textMode: (): TextMode => state?.textCollection ?? "all",
  };
};
export type ConsentTiers = ReturnType<typeof createConsentTiers>;
