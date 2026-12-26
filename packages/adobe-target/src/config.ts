import type { Fields } from "@ownside/core/values";

import type { ConsentChoice } from "./consent.js";
import type { BeforeSend } from "./event.js";
import type { DebugSwitch, Logger } from "./logger.js";
import { accepted, isOptions } from "./options.js";
import type { Options } from "./options.js";
import type { ConfigOverrides } from "./requests.js";
import {
  all,
  between,
  exactRecord,
  deprecated,
  domain,
  fallback,
  filledText,
  flag,
  handler,
  known,
  list,
  oneOf,
  openRecord,
  overrides,
  pattern,
  required,
  schema,
  recordOf,
  text,
} from "./schema.js";
import type { Rule, Schema } from "./schema.js";

/** Details of a clicked link that the page can change or refuse. */
export interface LinkDetails {
  clickedElement?: Element | undefined;
  linkName?: string | undefined;
  linkRegion?: string | undefined;
  linkType?: string | undefined;
  linkUrl?: string | undefined;
  pageIDType?: number | undefined;
  pageName?: string | undefined;
}
export interface LinkClick {
  clickedElement?: Element | undefined;
  data?: Fields | undefined;
  xdm?: Fields | undefined;
}
export interface ClickCollection {
  downloadLinkEnabled: boolean;
  eventGroupingEnabled: boolean;
  externalLinkEnabled: boolean;
  /** Return false to ignore a click. */
  filterClickDetails?: (details: LinkDetails) => boolean | undefined;
  internalLinkEnabled: boolean;
  sessionStorageEnabled: boolean;
}
export type InteractionMode = "always" | "decoratedElementsOnly" | "never";
export interface Config {
  advertising?: {
    advertiserSettings?: { advertiserId: string; enabled: boolean }[];
    dspEnabled?: boolean;
    id5PartnerId?: string;
    rampIdJSPath?: string;
  };
  autoCollectPropositionInteractions: Record<string, InteractionMode>;
  clickCollection: ClickCollection;
  clickCollectionEnabled: boolean;
  context: string[];
  datastreamId: string;
  debugEnabled: boolean;
  defaultConsent: ConsentChoice;
  downloadLinkQualifier: string;
  edgeBasePath: string;
  edgeConfigOverrides?: ConfigOverrides;
  edgeDomain: string;
  idMigrationEnabled: boolean;
  onBeforeEventSend?: BeforeSend;
  onBeforeLinkClickSend?: (click: LinkClick) => boolean | undefined;
  orgId: string;
  personalizationStorageEnabled: boolean;
  prehidingStyle?: string;
  pushNotifications?: {
    appId: string;
    trackingDatasetId: string;
    vapidPublicKey: string;
  };
  streamingMedia?: {
    adPingInterval: number;
    appVersion?: string;
    channel: string;
    mainPingInterval: number;
    playerName: string;
  };
  targetMigrationEnabled: boolean;
  thirdPartyCookiesEnabled: boolean;
}
/** The options of the `configure` command. */
export interface AdobeTargetConfig extends Partial<
  Omit<Config, "clickCollection">
> {
  clickCollection?: Partial<ClickCollection>;
  datastreamId: string;
  orgId: string;
}

export const defaultDownloads =
  "\\.(exe|zip|wav|mp3|mov|mpg|avi|wmv|pdf|doc|docx|xls|xlsx|ppt|pptx)$";
const documentation = "https://adobe.ly/3sHh553";

/** Two instances on one page cannot share a datastream or organization. */
export const createUniqueness = () => {
  const taken = { datastreamId: new Set<string>(), orgId: new Set<string>() };
  return {
    release(config: Pick<Config, "datastreamId" | "orgId">) {
      taken.datastreamId.delete(config.datastreamId);
      taken.orgId.delete(config.orgId);
    },
    rule:
      (key: "datastreamId" | "orgId"): Rule =>
      (value, path) => {
        if (value === null || value === undefined) {
          return value;
        }
        if (taken[key].has(String(value))) {
          throw new Error(
            `'${path}': Expected a unique value across instances, but got ${JSON.stringify(value)}.`
          );
        }
        taken[key].add(String(value));
        return value;
      },
  };
};
export type Uniqueness = ReturnType<typeof createUniqueness>;

const interaction = oneOf("always", "never", "decoratedElementsOnly");
const clickDefaults = {
  downloadLinkEnabled: true,
  eventGroupingEnabled: false,
  externalLinkEnabled: true,
  internalLinkEnabled: true,
  sessionStorageEnabled: false,
};
const flagOr = (preset: boolean) => fallback(flag, preset);

const coreSchema = (unique: Uniqueness) =>
  schema({
    datastreamId: required(all(text, unique.rule("datastreamId"))),
    debugEnabled: flagOr(false),
    edgeBasePath: fallback(filledText, "ee"),
    edgeConfigOverrides: overrides,
    edgeDomain: fallback(domain, "edge.adobedc.net"),
    onBeforeEventSend: handler,
    orgId: required(all(text, unique.rule("orgId"))),
  });
// Each feature is checked on its own, so only its first problem is reported.
const featureSchemas: Schema[] = [
  schema({
    clickCollection: fallback(
      openRecord({
        ...Object.fromEntries(
          Object.entries(clickDefaults).map(([key, preset]) => [
            key,
            flagOr(preset),
          ])
        ),
        filterClickProperties: handler,
      }),
      clickDefaults
    ),
    clickCollectionEnabled: flagOr(true),
    downloadLinkQualifier: fallback(pattern, defaultDownloads),
    onBeforeLinkClickSend: deprecated(
      handler,
      'The field "onBeforeLinkClickSend" has been deprecated. Use "clickCollection.filterClickDetails" instead.'
    ),
  }),
  schema({
    advertising: exactRecord({
      advertiserSettings: list(
        exactRecord({ advertiserId: required(text), enabled: required(flag) })
      ),
      dspEnabled: flag,
      id5PartnerId: text,
      rampIdJSPath: text,
    }),
  }),
  schema({ defaultConsent: fallback(oneOf("in", "out", "pending"), "in") }),
  schema({
    autoCollectPropositionInteractions: fallback(
      exactRecord({
        AJO: fallback(interaction, "always"),
        TGT: fallback(interaction, "never"),
      }),
      { AJO: "always", TGT: "never" }
    ),
    prehidingStyle: filledText,
    targetMigrationEnabled: flagOr(false),
  }),
  schema({
    pushNotifications: exactRecord({
      appId: required(text),
      trackingDatasetId: required(text),
      vapidPublicKey: required(text),
    }),
  }),
  schema({ personalizationStorageEnabled: flagOr(false) }),
  schema({
    streamingMedia: exactRecord({
      adPingInterval: fallback(between(1, 10), 10),
      appVersion: text,
      channel: required(filledText),
      mainPingInterval: fallback(between(10, 50), 10),
      playerName: required(filledText),
    }),
  }),
  schema({
    context: fallback(list(text), [
      "web",
      "device",
      "environment",
      "placeContext",
    ]),
  }),
  schema({
    idMigrationEnabled: flagOr(true),
    thirdPartyCookiesEnabled: flagOr(true),
  }),
];

/** Accept the previous name of the datastream option. */
const renameDatastream = (options: Options, logger: Logger): Options => {
  const { edgeConfigId, ...rest } = options;
  if (edgeConfigId === undefined || edgeConfigId === null) {
    return rest;
  }
  text(edgeConfigId);
  const message =
    "The field 'edgeConfigId' is deprecated. Use 'datastreamId' instead.";
  if (
    rest["datastreamId"] !== undefined &&
    rest["datastreamId"] !== edgeConfigId
  ) {
    throw new Error(message);
  }
  logger.warn(message);
  return { ...rest, datastreamId: rest["datastreamId"] || edgeConfigId };
};

const problemOf = (task: () => void) => {
  try {
    task();
  } catch (error) {
    return error instanceof Error ? `Error: ${error.message}` : String(error);
  }
};

/** Check the options of `configure` and fill in the defaults. */
export const readConfig = (
  options: Options,
  unique: Uniqueness,
  logger: Logger,
  debug: DebugSwitch
): Config & Options => {
  // Warnings wait until the configuration has decided whether to print them.
  const warnings: string[] = [];
  const warn = (message: string) => warnings.push(message);
  const core = coreSchema(unique);
  let checked = options;
  const accept = (rule: Rule) => () => {
    const result = rule(checked, undefined, warn);
    checked = isOptions(result) ? result : checked;
  };
  const problems = [
    problemOf(() => {
      checked = renameDatastream(options, logger);
    }),
    problemOf(accept(recordOf(core))),
  ].filter((problem) => problem !== undefined);
  let problem: string | undefined = problems.join("\n");
  if (!problem) {
    const names = new Map(
      [core, ...featureSchemas].flatMap((part) => [...part])
    );
    const rest = [...featureSchemas.map(recordOf), known(names)];
    problem = problemOf(() => {
      for (const rule of rest) {
        accept(rule)();
      }
    })?.replace(/^Error: /u, "");
  }
  if (problem) {
    const lines = problem.split("\n").join("\n\t - ");
    throw new Error(
      `Resolve these configuration problems:\n\t - ${lines}\nFor configuration documentation see: ${documentation}`
    );
  }
  const config = accepted<Config>(checked);
  debug.preset(config.debugEnabled);
  for (const message of warnings) {
    logger.warn(message);
  }
  return config;
};
