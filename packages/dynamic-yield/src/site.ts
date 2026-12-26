import type { Fields, Value } from "@ownside/core/values";

export type Flag = boolean | 0 | 1;
export type Identifier = string | number;

/** The page context from Dynamic Yield's web implementation guide. */
export interface PageContext {
  type: string;
  data?: string[];
  lng?: string;
}

export interface ExperimentVariation {
  id: number;
  name: string;
  html?: string;
  htmlPos?: string;
  props?: Record<string, string>;
  /** JavaScript that `execute()` hands to `onCampaignScript`. */
  script?: string;
  weight?: number | null;
}
export interface ControlGroup {
  method?: string | number;
  share?: string | number;
  varIds?: string | number;
}
/** One entry of `oexps`. */
export interface Experiment {
  attributionMethod?: string | number;
  attributionTtlS?: number;
  audiences: number[];
  /** Run the code of the variations as soon as they are chosen. */
  autoExecuteAction?: boolean;
  autoScrollSpeed?: number;
  calcExpirationPeriodMs?: number;
  controlGroup?: ControlGroup;
  elementHeight?: number;
  elementWidth?: number;
  isExplicitlyAttributed?: boolean;
  isIgnoreReweightInc?: boolean;
  isVarRimpOnGet?: boolean;
  name: string;
  reportVersion?: number;
  reweightId?: number | null;
  slideCount?: number;
  /** 0 for a visitor, 1 for a session and 2 for a page view. */
  stickiness?: string | number;
  traffic?: number;
  type?: number;
  variations: ExperimentVariation[];
  version: number;
  versionHash?: string;
  weightMechanism?: string | number;
  weightSubMechanism?: string | number;
}

export interface Condition {
  condType: string;
  conds?: Condition[];
  not?: Flag;
  [key: string]: Value;
}
export interface EmbedOptions {
  conditions?: Value[];
  container?: Fields;
  delay?: number;
  enabled?: boolean;
  inIframe?: boolean;
  repeats?: number;
  replaceOption?: string;
  selector: string;
  variations?: Fields;
}
/** One variation of a campaign experience. Code fields are URI encoded. */
export interface Variation extends Fields {
  cssCode?: string;
  htmlCode?: string;
  jsCode?: string;
  name?: string;
  params?: string;
  renderType?: string;
  resources?: string;
}
export interface SmartObject extends Fields {
  experiment: number;
  frequency?: number;
  height?: number;
  id: number;
  name?: string;
  objectType: number;
  variations: Record<string, Variation>;
  width?: number;
}
export interface Rule {
  ruleDisjs?: Value[];
  smartObject: SmartObject;
  ttw?: number;
  [key: string]: Value;
}
/** One campaign: an entry of `otags`. */
export interface Campaign {
  campaignDeps?: string[];
  containsSessionStickiness?: boolean;
  containsVersionStickiness?: boolean;
  displayName?: string;
  embedOptions?: EmbedOptions;
  gaScriptType?: string;
  hasRcom?: boolean;
  ignoreHooks?: boolean;
  internal?: boolean;
  isMultiTouch?: boolean;
  isMuse?: boolean;
  isSPACompat?: boolean;
  isTouchPoint?: boolean;
  name: string;
  pageEventDisjs?: Value[];
  placements?: Value[];
  previewKey?: string;
  priority?: number | null;
  rules: Rule[];
  showOnce?: boolean;
  subType: string;
  tagManagerData?: Fields;
  touchPointIds?: string[];
  ttw?: number;
  waitForServerToReply?: Value;
  [key: string]: Value | Rule[] | EmbedOptions;
}
export interface Hosts {
  asyncPx: string;
  cdn: string;
  cdnPrefix?: string;
  direct?: string;
  link: string;
  llm?: string;
  metadata: string;
  /** Answers questions of the Shopping Muse chat. */
  museServerExternalHost?: string;
  /** Opt-in and opt-out host. `%s` stands for the region. */
  pii: string;
  px: string;
  rcom: string;
  st: string;
  /** Where the original loads its Shopping Muse chat from. Nothing loads here. */
  shoppingMuse?: string;
  /** Receives performance reports, when the section collects them. */
  stats?: string;
}
export interface SectionConfig extends Fields {
  context_fallback?: Value;
  context_rules?: Value[];
  primary_identifier?: Value;
  secondary_identifiers?: string[];
  url_normalization_method?: string;
}

/** The campaign data that `api_dynamic.js` publishes as `window.DYExps`. */
export interface SiteData {
  expSesMs?: number;
  hosts?: Partial<Hosts>;
  /** Evaluators: JavaScript of the account that the `evaluate` hook answers. */
  oevals?: Record<string, { code?: string; type?: string }>;
  oexps?: Record<string, Experiment>;
  otags?: Record<string, Campaign>;
  rcom?: { tpls?: Fields; widgets?: Fields };
  section?: number;
  sectionConfig?: SectionConfig;
  sectionFeatures?: Record<string, { enabled?: boolean; value?: Value }>;
  translations?: Fields;
}

const usHosts: Hosts = {
  asyncPx: "async-px.dynamicyield.com",
  cdn: "cdn.dynamicyield.com",
  link: "link.dynamicyield.com",
  llm: "https://direct.dy-api.com/gen-variation",
  metadata: "https://gw.metadata.dynamicyield.com",
  pii: "opt.%s.dynamicyield.com",
  px: "px.dynamicyield.com",
  rcom: "rcom.dynamicyield.com",
  st: "st.dynamicyield.com",
};
export const hostsFor = (region: "eu" | "us"): Hosts =>
  region === "us"
    ? usHosts
    : {
        ...usHosts,
        asyncPx: "async-px-eu.dynamicyield.com",
        cdn: "cdn-eu.dynamicyield.com",
        direct: "direct-eu.dy-api.com",
        px: "px-eu.dynamicyield.com",
        rcom: "rcom-eu.dynamicyield.com",
        st: "st-eu.dynamicyield.com",
      };
