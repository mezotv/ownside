import type { Fields, Value } from "@ownside/core/values";
import { fieldsOf, listOf, parseFields, textOf } from "@ownside/core/values";

import type { Engagement, EngagementHost } from "./engagement.js";
import { engagementOf } from "./engagement.js";
import { GuideMemory } from "./guide-memory.js";
import type { GuideParameters } from "./guide-routes.js";
import {
  clearGuideParameters,
  readGuideParameters,
  resolved,
  storedParameters,
} from "./guide-routes.js";
import type { GuideStore } from "./guide-store.js";
import type { Settings } from "./settings.js";
import { keyOfId } from "./text.js";
import { withCacheKey } from "./transport.js";
import { visitFacts } from "./visit-facts.js";

const demandKey = "apt.aptOdGuideId";
const demandTime = 30_000;
const cleanDelay = 1500;

/** Where an engagement that people asked for comes from. */
export interface DemandOrigin {
  article?: string | undefined;
  category?: string | undefined;
  center?: string | undefined;
  search?: string | undefined;
}
export type ShowKept = (answer: Value, origin?: Fields) => void;

/** Keep the guide of a link that leads to another page. */
export const keepDemand = (id: string, store: GuideStore) =>
  store.set(demandKey, JSON.stringify({ guideId: id, timestamp: Date.now() }));
/** Read the guide that a link of the knowledge center asked for. */
const takeDemand = (store: GuideStore) => {
  const wanted = parseFields(store.get(demandKey));
  store.remove(demandKey);
  const isFresh = Date.now() <= Number(wanted?.timestamp) + demandTime;
  return isFresh ? textOf(wanted?.guideId) : undefined;
};
/** What PX has to know to send one certain engagement. */
const demandFacts = (host: EngagementHost, origin: DemandOrigin): Fields => ({
  ...visitFacts(host),
  ...Object.fromEntries([
    ["at", "kc"],
    ["kcid", origin.center],
    ["catid", origin.category],
    ["recId", origin.article || null],
    ["searchTerm", origin.search],
  ]),
});
/** Fetch and show an engagement that a person asked for. */
export const showOnDemand = (
  id: string,
  origin: DemandOrigin,
  host: EngagementHost,
  store: GuideStore,
  show: ShowKept
) => {
  const { settings, transport, visitor } = host;
  store.set("apt.engagementSessionId", String(visitor.sessionId));
  transport.send(
    `${settings.api}/v1/engagement/ondemand/${visitor.product}/${encodeURIComponent(id)}`,
    { parameters: demandFacts(host, origin) },
    (answer) =>
      show(
        answer,
        Object.fromEntries([
          ["kcid", origin.center],
          ["catid", origin.category],
          ["recId", origin.article || null],
        ])
      )
  );
};

/** Tie a guide to the badge that opened it, if its first step asks for that. */
const stuckTo = (answer: Fields, elementId: string): Fields => {
  const content = fieldsOf(answer.content);
  const [first, ...others] = listOf(content.steps);
  const step = fieldsOf(first);
  if (
    content.contentType !== "IN_APP_GUIDE" ||
    step.type !== "TOOLTIP" ||
    step.sequenceNumber !== 0 ||
    !step.stickToBadge
  ) {
    return answer;
  }
  const stuck = {
    ...step,
    cssSelector: `#${elementId}`,
    matchCssSelector: true,
  };
  return { ...answer, content: { ...content, steps: [stuck, ...others] } };
};
/** Fetch and show the engagement of a badge that a person pressed. */
export const showFromBadge = (
  id: string,
  elementId: string,
  host: EngagementHost,
  show: ShowKept
) => {
  const { settings, transport, visitor } = host;
  const parameters: Fields = {
    ...withCacheKey(visitor.facts),
    ...Object.fromEntries([
      ["gcx", JSON.stringify(host.globalContext.value)],
      ...Object.entries(host.webContext()),
      ["at", "b"],
    ]),
  };
  transport.send(
    `${settings.api}/v1/engagement/ondemand/${visitor.product}/${encodeURIComponent(id)}`,
    { parameters },
    (answer) => show(stuckTo(answer, elementId))
  );
};

/** Whether the previous step of a guide leads to this page. */
const isExpected = (
  { content }: Engagement,
  memory: GuideMemory,
  settings: Settings
) => {
  const step = memory.step ?? "";
  const previous = memory.previousOf(step);
  const found = listOf(content.steps)
    .map((item) => fieldsOf(item))
    .find(({ id }) => id === previous?.id);
  if (!previous || !found) {
    return false;
  }
  const target = resolved(fieldsOf(found.navigation).nextStepUrl);
  return settings.matches(target, window.location.href);
};
/** What the page before this one, or its address, says about a guide. */
export interface Arrival {
  known: string | undefined;
  parameters: GuideParameters;
  wanted: string | undefined;
}
const ongoingFacts = (
  { globalContext, settings, visitor }: EngagementHost,
  { activation }: GuideParameters,
  store: GuideStore,
  memory: GuideMemory
) => {
  const session =
    store.get("apt.engagementSessionId") ?? String(visitor.sessionId);
  const facts: Fields = {
    ...withCacheKey(visitor.facts),
    ...Object.fromEntries([["gcx", JSON.stringify(globalContext.value)]]),
    s: session,
  };
  if (activation) {
    facts.at = activation;
  }
  const known = memory.visitor;
  if (settings.is("crossProductEngagement") && known) {
    facts.ai = known.ai;
    facts.v = session;
    facts.p = keyOfId(session);
  }
  return facts;
};
/** Read and remove the guide in the address before anything watches it. */
export const readArrival = (
  { settings }: EngagementHost,
  store: GuideStore
): Arrival => {
  const wanted = takeDemand(store);
  const known = store.get("apt.guideId");
  const parameters = readGuideParameters(
    settings,
    parseFields(storedParameters())
  );
  clearGuideParameters(settings);
  return { known, parameters, wanted };
};
/** Go on with a guide that led to this page. */
export const resumeGuide = (
  { known, parameters, wanted }: Arrival,
  host: EngagementHost,
  store: GuideStore,
  show: ShowKept
) => {
  const { settings, transport, visitor } = host;
  const timer = setTimeout(() => clearGuideParameters(settings), cleanDelay);
  host.signal.addEventListener("abort", () => clearTimeout(timer), {
    once: true,
  });
  if (wanted) {
    const center = store.get("apt.kcId");
    const category = store.get("apt.kcCatId");
    const article = store.get("apt.recId");
    showOnDemand(wanted, { article, category, center }, host, store, show);
  }
  const guide = parameters.guide ?? known;
  if (!guide) {
    return;
  }
  const memory = new GuideMemory(store);
  const facts = ongoingFacts(host, parameters, store, memory);
  const product = String(facts.p ?? visitor.product);
  transport.send(
    `${settings.api}/v1/engagement/ongoing/${product}/${encodeURIComponent(guide)}`,
    { parameters: facts },
    (answer) => {
      if (
        parameters.guide ||
        isExpected(engagementOf(answer), memory, host.settings)
      ) {
        show(answer);
      }
    }
  );
};
