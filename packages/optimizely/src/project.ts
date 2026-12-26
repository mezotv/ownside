import type { Fields, Value } from "@ownside/core/values";

import type { PublicApi } from "./client.js";

/** Nested lists such as `["and", ["or", condition], "audience ID"]`. */
export type Condition = Fields | string | null | Condition[];

/** Code that ran inside the snippet. */
export type Plugin = (api: Pick<PublicApi, "get" | "push">) => void;

export interface WeightRange {
  endOfRange: number | null;
  entityId: string;
}
export interface TagLocator {
  apiName: string;
  category?: string | undefined;
  /** A CSS selector, or a function for locators of the type `javascript`. */
  locator: string | (() => Value);
  locatorType: string;
  valueType: string;
}
export type PageActivator = (
  activate: (options?: Fields) => void,
  page: { readonly isActive: boolean; pageId: string }
) => void;
/** Page code. It returns whether a page condition holds. */
export type PageCheck = () => boolean;

export interface PageDefinition {
  /** `callback` pages receive a function, `polling` pages report readiness. */
  activationCode?: PageActivator | PageCheck | null | undefined;
  activationType?: string | null | undefined;
  apiName?: string | undefined;
  category?: string | undefined;
  deactivationEnabled?: boolean | undefined;
  id: string;
  name?: string | null | undefined;
  staticConditions?: PageCondition | undefined;
  tags?: TagLocator[] | undefined;
  undoOnDeactivation?: boolean | undefined;
}
export interface CodeCondition {
  type: "custom_code";
  value: PageCheck;
}
export type PageCondition =
  | CodeCondition
  | Fields
  | string
  | null
  | PageCondition[];

/** Work that a project defined as code. */
export type ChangeCode = () => void;

export interface Change {
  attributes?: Fields | undefined;
  css?: Fields | undefined;
  dependencies?: string[] | undefined;
  allowAdditionalRedirect?: boolean | undefined;
  /** The address of a redirect, or a function that returns it. */
  dest?: string | (() => string) | undefined;
  hidePage?: boolean | undefined;
  id: string;
  name?: string | undefined;
  operator?: string | undefined;
  preserveParameters?: boolean | undefined;
  selector?: string | undefined;
  src?: string | undefined;
  type: string;
  value?: string | ChangeCode | undefined;
  widget_id?: string | undefined;
}
export interface Action {
  changes: Change[];
  pageId?: string | undefined;
  viewId?: string | undefined;
}
export interface Variation {
  actions?: Action[] | undefined;
  id: string;
  name?: string | null | undefined;
}
export interface BehaviorAttribute {
  featureName: string;
  id: string;
  vbaKind?: string | undefined;
  vbaWindow: number;
}
export interface ExperimentMetadata {
  allocationPolicy?: string | undefined;
  cmabAttributes?: {
    customAttributes: { clientApiName?: string; id: string; type: string }[];
    standardAttributes: { id: string; type: string }[];
    vbaAttributes?: BehaviorAttribute[];
  };
  layerId?: string | undefined;
}
export interface Experiment {
  audienceIds?: Condition | null | undefined;
  audienceName?: string | undefined;
  bucketingStrategy?: string | null | undefined;
  campaignName?: string | null | undefined;
  changes?: Change[] | null | undefined;
  deployed?: boolean | undefined;
  experimentMetadata?: ExperimentMetadata | undefined;
  groupId?: string | null | undefined;
  id: string;
  integrationSettings?: Fields | null | undefined;
  name?: string | null | undefined;
  variations: Variation[];
  weightDistributions?: WeightRange[] | null | undefined;
}
export interface Campaign {
  activation?: { timeout?: number | null } | null | undefined;
  changes?: Change[] | null | undefined;
  concluded?: boolean | undefined;
  decisionMetadata?: {
    experimentPriorities?: WeightRange[][];
    experimentWeights?: Record<string, number>;
    offerConsistency?: boolean;
  } | null;
  experiments: Experiment[];
  groupId?: string | null | undefined;
  holdback?: number | undefined;
  id: string;
  integrationSettings?: Fields | null | undefined;
  integrationStringVersion?: number | undefined;
  name?: string | null | undefined;
  pageIds?: string[] | undefined;
  policy: string;
  viewIds?: string[] | undefined;
}
export interface Audience {
  conditions: Condition[];
  id: string;
  name?: string | undefined;
}
export interface Group {
  id: string;
  name?: string | undefined;
  policy?: string | undefined;
  weightDistributions: WeightRange[];
}
export interface EventDefinition {
  apiName: string;
  category?: string | undefined;
  config?: { selector?: string } | null | undefined;
  eventFilter?: { filterType?: string; selector: string } | null | undefined;
  eventType: string;
  id: string;
  name?: string | null | undefined;
  pageId?: string | null | undefined;
  viewId?: string | null | undefined;
}
export interface Dimension {
  apiName?: string | null | undefined;
  id: string;
  name?: string | null | undefined;
  segmentId?: string | null | undefined;
}
export interface ExclusionRule {
  ip?: { value: string } | undefined;
  user_agent?: { value: string } | undefined;
}
export interface CustomerIdLocator {
  dcp_datasource_id?: string | undefined;
  is_optimizely?: boolean | undefined;
  name?: string | undefined;
  type: string;
}

/** The JSON that Optimizely publishes with a snippet. */
export interface Project {
  accountId: string;
  anonymizeIP?: boolean | null;
  audiences?: Audience[];
  dcpKeyfieldLocators?: CustomerIdLocator[];
  dcpServiceId?: string | null;
  dimensions?: Dimension[];
  events?: EventDefinition[];
  experimental?: Fields;
  groups?: Group[];
  holdback?: number;
  integrationSettings?: (Fields & { id: string })[];
  layers?: Campaign[];
  listTargetingKeys?: Fields[];
  namespace?: string;
  /** Code that the project runs before the first command. */
  plugins?: Plugin[] | null;
  projectId: string;
  /** Project JavaScript, moved into the application as a function. */
  projectJS?: (() => void) | null;
  revision: string;
  snippetId?: string | null;
  tagGroups?: Fields[];
  trafficExclusion?: {
    enabled?: boolean;
    mode?: string;
    rules?: ExclusionRule[];
  } | null;
  views?: PageDefinition[];
  visitorAttributes?: { id: string; rule_json?: string }[];
  visitorIdLocator?: { name: string; type: string } | null;
}

export const isSingleExperiment = (policy: string) =>
  policy === "single_experiment" || policy === "multivariate";

const prepareExperiment = (
  campaign: Campaign,
  experiment: Experiment
): Experiment => {
  const single = isSingleExperiment(campaign.policy);
  const prepared = {
    ...experiment,
    variations: (experiment.variations ?? []).map((variation) =>
      variation.actions
        ? {
            ...variation,
            actions: variation.actions.map((action) => ({
              ...action,
              pageId: action.pageId || action.viewId,
            })),
          }
        : variation
    ),
  };
  if (single && campaign.groupId) {
    return { ...prepared, groupId: campaign.groupId };
  }
  return single || experiment.campaignName
    ? prepared
    : { ...prepared, campaignName: campaign.name };
};

const prepareCampaign = (campaign: Campaign): Campaign => {
  const experiments = campaign.experiments ?? [];
  return {
    ...campaign,
    experiments: experiments.map((item) => prepareExperiment(campaign, item)),
    pageIds: experiments.length
      ? (campaign.pageIds ?? campaign.viewIds)
      : campaign.pageIds,
  };
};

// Numeric IDs give these records the order in which the original visits them.
const index = <Item extends { id: string }>(items: Item[] | null = []) =>
  Object.fromEntries((items ?? []).map((item) => [item.id, item]));

const emptyLists = {
  audiences: [],
  dimensions: [],
  events: [],
  groups: [],
  integrationSettings: [],
  layers: [],
  views: [],
  visitorAttributes: [],
} satisfies Partial<Project>;

/** Look up published items by ID. */
export const createCatalog = (project: Project) => ({
  ...project,
  attributes: index(project.visitorAttributes),
  audiences: index(project.audiences),
  campaigns: index((project.layers ?? []).map(prepareCampaign)),
  dimensions: index(project.dimensions),
  events: index(
    (project.events ?? []).map((event) => ({
      ...event,
      pageId: event.pageId || event.viewId,
    }))
  ),
  groups: index(project.groups),
  integrations: index(project.integrationSettings),
  namespace: project.namespace ?? project.projectId,
  pages: index(project.views),
});
export type Catalog = ReturnType<typeof createCatalog>;

/** Add the items that a page passes to the `load` command. */
export const extendCatalog = (
  current: Catalog,
  project: Partial<Project>
): Catalog => {
  const added = createCatalog({ ...current, ...emptyLists, ...project });
  return {
    ...added,
    attributes: { ...current.attributes, ...added.attributes },
    audiences: { ...current.audiences, ...added.audiences },
    campaigns: { ...current.campaigns, ...added.campaigns },
    dimensions: { ...current.dimensions, ...added.dimensions },
    events: { ...current.events, ...added.events },
    groups: { ...current.groups, ...added.groups },
    integrations: { ...current.integrations, ...added.integrations },
    pages: { ...current.pages, ...added.pages },
  };
};
