import type { Fields, Value } from "@ownside/core/values";

import type { ActiveConsent } from "./consent.js";
import type { Hub } from "./hub.js";
import type { Counters, Session } from "./session.js";
import type { Hosts, PageContext, SiteData } from "./site.js";
import type { SiteStorage } from "./storage.js";

/** JavaScript that a campaign variation carries. It is never run here. */
export interface CampaignScript {
  campaignId: number;
  /** The code of the variation, with its parameters filled in. */
  code: string;
  element?: HTMLElement | undefined;
  experienceId: number;
  /** The address of a script that the variation wants to load. */
  source?: string | undefined;
  variationId?: number | undefined;
}
/**
 * Arguments of Dynamic Yield's lifecycle hooks, in the original order.
 * Action campaigns pass their id as text and have no `beforeSmartExecution`.
 */
export interface LifecycleHooks {
  afterExperienceSelected?: (
    campaignId: number | string,
    campaignName: string,
    experienceName: string,
    experience: Fields
  ) => void;
  afterRcomResponse?: (response: Fields) => void;
  afterVariationRendered?: (
    campaignId: number | string,
    campaignName: string,
    experienceName: string,
    experience: Fields,
    variations: Fields[],
    element: Element | null
  ) => void;
  afterVariationSelected?: (
    campaignId: number | string,
    campaignName: string,
    experienceName: string,
    experience: Fields,
    variations: Fields[],
    isControl: boolean
  ) => void;
  beforeRcomRequest?: (
    widgetId: string,
    rules: Fields[],
    context: Value
  ) => void;
  beforeSmartExecution?: (campaignId: number, campaignName: string) => void;
}
export interface Hooks extends LifecycleHooks {
  /** Give the value of an evaluator, which the account writes as JavaScript. */
  evaluate?: (evaluator: {
    code: string;
    id?: string | undefined;
  }) => Value | Promise<Value>;
  onCampaignScript?: (script: CampaignScript) => void;
  /** Load the Findify script that the account names, such as with a script tag. */
  onFindifyScript?: (address: string) => void;
  onError?: (name: string, message: string) => void;
}

/** What every part of a running tag shares. */
export interface Runtime {
  consent: ActiveConsent;
  context: () => PageContext | undefined;
  counters: Counters;
  data: SiteData;
  enabled: (feature: string) => boolean;
  hooks: Hooks;
  hosts: Hosts;
  hub: Hub;
  /** Script nonce for style elements. */
  nonce?: string | undefined;
  /** The time by the server's clock. */
  now: () => Date;
  section: number;
  session: Session;
  signal: AbortSignal;
  /** `window.DY`: settings of the page and what the server knows of the visitor. */
  state: Fields;
  storage: SiteStorage;
  visitor: () => string;
}
