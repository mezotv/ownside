import {
  fieldsOf,
  isNumber,
  isText,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

/** What a rule does with an element. */
export const blockTypes = {
  defer: 6,
  exclude: 1,
  keep: 5,
  mask: 2,
  unmask: 3,
  watch: 4,
} as const;

export interface BlockRule {
  /** The rule applies only while the visitor has not consented. */
  consent: boolean;
  selector: string;
  type: number;
}

export interface UrlParts {
  hash: string[];
  host: string[];
  path: string[];
  query: string[];
  queryParam: string[];
}
export interface UrlRule {
  /** Without conditions the rule always applies. With an empty list it never does. */
  conditions: UrlParts[] | undefined;
  exclude: UrlParts;
}

export interface AttributeRule {
  /** 0 removes the attribute, 1 masks it, 2 scrubs its address, 3 scrubs addresses in CSS. */
  action: number;
  name: string;
  /** The name is the start of the attribute name. */
  prefix: boolean;
  tag: string;
  /** 0 for every element, 1 for excluded and 2 for masked elements. */
  target: number;
}

export interface RequestRule {
  /** 0 records nothing, 1 everything and 2 the listed fields. */
  request: number;
  requestFields: string[];
  response: number;
  responseFields: string[];
  url: string;
}

export interface OrganizationSettings {
  attributeRules: AttributeRule[];
  maximumConsole: number;
  maximumPagesPerSession: number;
  maximumPayload: number;
  maximumPerformanceEntries: number;
  maximumUrl: number;
  recordImageTiming: boolean;
  recordResourceTiming: boolean;
  requestHeaders: string[];
  responseHeaders: string[];
  urlRules: UrlRule[];
}

export interface Settings {
  blocks: BlockRule[];
  /** Elements whose clicks do not count as rage (2) or dead (1) clicks. */
  behaviorBlocks: { selector: string; signals: number[] }[];
  deferreds: BlockRule[];
  flags: Fields;
  keptUrls: string[];
  keeps: BlockRule[];
  organization: OrganizationSettings;
  /** The rules as the server sent them, for code that observes the start of a session. */
  raw: Fields;
  requestRules: RequestRule[];
  watches: BlockRule[];
}

export const defaultOrganization: OrganizationSettings = {
  attributeRules: [{ action: 0, name: "", prefix: true, tag: "*", target: 0 }],
  maximumConsole: 1024,
  maximumPagesPerSession: 250,
  maximumPayload: 16_384,
  maximumPerformanceEntries: 16_384,
  maximumUrl: 2048,
  recordImageTiming: true,
  recordResourceTiming: true,
  requestHeaders: [],
  responseHeaders: [],
  urlRules: [
    {
      conditions: undefined,
      exclude: {
        hash: ["#.*"],
        host: [],
        path: [],
        query: [],
        queryParam: ["(=)(.*)"],
      },
    },
  ],
};

const texts = (value: Value) => listOf(value).filter(isText);
const lines = (value: Value) =>
  (textOf(value) ?? "").split("\n").filter((line) => line.trim() !== "");

const blockRules = (value: Value): BlockRule[] =>
  listOf(value).map((entry) => {
    const { Consent, Selector, Type } = fieldsOf(entry);
    return {
      consent: Consent === true,
      selector: textOf(Selector) ?? "",
      type: numberOf(Type) || blockTypes.exclude,
    };
  });

const expressions = (value: Value) =>
  listOf(value)
    .map((entry) => textOf(fieldsOf(entry).Expression))
    .filter((expression) => expression !== undefined);
const urlParts = (value: Value): UrlParts => {
  const { Hash, Host, Path, Query, QueryParam } = fieldsOf(value);
  return {
    hash: expressions(Hash),
    host: expressions(Host),
    path: expressions(Path),
    query: expressions(Query),
    queryParam: expressions(QueryParam),
  };
};

/** Read the settings of an account. Those that are missing get the default. */
export const organizationSettings = (value: Value): OrganizationSettings => {
  const fields = fieldsOf(value);
  const defaults = defaultOrganization;
  return {
    attributeRules: listOf(fields.AttributeBlocklist).map((entry) => {
      const { Action, Name, Tag, Target, Type } = fieldsOf(entry);
      return {
        action: numberOf(Action) ?? 0,
        name: textOf(Name) ?? "",
        prefix: Type === 1,
        tag: textOf(Tag) ?? "*",
        target: numberOf(Target) ?? 0,
      };
    }),
    maximumConsole:
      numberOf(fields.MaxConsoleLogPerPage) ?? defaults.maximumConsole,
    maximumPagesPerSession:
      numberOf(fields.MaxPagesPerSession) || defaults.maximumPagesPerSession,
    maximumPayload:
      numberOf(fields.MaxAjaxPayloadLength) ?? defaults.maximumPayload,
    maximumPerformanceEntries:
      numberOf(fields.MaxPerfMarksPerPage) ??
      defaults.maximumPerformanceEntries,
    maximumUrl: numberOf(fields.MaxUrlLength) || defaults.maximumUrl,
    recordImageTiming: fields.RecordPerformanceResourceImg === true,
    recordResourceTiming: fields.RecordPerformanceResourceTiming === true,
    requestHeaders: texts(fields.HttpRequestHeadersAllowlist),
    responseHeaders: texts(fields.HttpResponseHeadersAllowlist),
    urlRules: listOf(fields.UrlPrivacyConfig).map((entry) => {
      const { Exclude, If } = fieldsOf(entry);
      return {
        conditions: If ? listOf(If).map(urlParts) : undefined,
        exclude: urlParts(Exclude),
      };
    }),
  };
};

/**
 * Read the page reply merged with the settings reply. Without its privacy rules an account
 * must not be recorded, so a reply that lacks them is refused.
 */
export const parseSettings = (reply: Fields): Settings | undefined => {
  const { OrgSettings } = reply;
  const organization = organizationSettings(OrgSettings);
  const blocks = blockRules(reply.ElementBlocks);
  if (
    blocks.length === 0 ||
    organization.urlRules.length === 0 ||
    organization.attributeRules.length === 0
  ) {
    return undefined;
  }
  return {
    behaviorBlocks: listOf(
      fieldsOf(reply.BehaviorSignalSettings).ElementBlocks
    ).map((entry) => {
      const { Selector, Signals } = fieldsOf(entry);
      return {
        selector: textOf(Selector) ?? "",
        signals: listOf(Signals).filter(isNumber),
      };
    }),
    blocks,
    deferreds: blockRules(reply.ElementDeferreds),
    flags: fieldsOf(reply.Flags),
    keeps: blockRules(reply.ElementKeeps),
    keptUrls: listOf(reply.UrlKeeps)
      .map((entry) => textOf(fieldsOf(entry).Regex))
      .filter((pattern) => pattern !== undefined),
    organization,
    raw: fieldsOf(OrgSettings),
    requestRules: listOf(reply.AjaxWatches).map((entry) => {
      const { RecordReq, RecordRsp, ReqAllowlist, RspAllowlist, URLRegex } =
        fieldsOf(entry);
      return {
        request: numberOf(RecordReq) ?? 0,
        requestFields: lines(ReqAllowlist),
        response: numberOf(RecordRsp) ?? 0,
        responseFields: lines(RspAllowlist),
        url: textOf(URLRegex) ?? "",
      };
    }),
    watches: blockRules(reply.ElementWatches),
  };
};
