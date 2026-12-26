import type { Item, Items } from "./items.js";
import type { SatelliteCookie } from "./satellite-cookie.js";
import type { Logger, SatelliteLogger } from "./satellite-logger.js";
import type { Visitor } from "./visitor-types.js";

/** One event, condition or action of a rule. */
export interface RuleComponent {
  /** Wait for this component before the next one runs. Needs sequencing. */
  delayNext?: boolean;
  modulePath: string;
  negate?: boolean;
  ruleOrder?: number;
  settings?: Items;
  /** Milliseconds that a sequenced component may take. */
  timeout?: number;
}
export interface Rule {
  actions?: RuleComponent[];
  conditions?: RuleComponent[];
  events?: RuleComponent[];
  id: string;
  name: string;
}
export interface DataElement {
  cleanText?: boolean;
  defaultValue?: Item;
  forceLowerCase?: boolean;
  modulePath: string;
  settings?: Items;
  storageDuration?: "pageview" | "session" | "visitor";
}

/** What a rule knows about the event that started it. */
export type RuleEvent = Items & {
  $rule?: { id: string; name: string };
  $type?: string;
};
export type Trigger = (event?: Items | null) => void;

/** The services that Tags gives to every extension module. */
export interface Turbine {
  buildInfo: BuildInfo;
  readonly debugEnabled: boolean;
  environment: Environment;
  getDataElementValue: (name: string, event?: RuleEvent) => Item;
  getExtensionSettings: () => Items;
  getHostedLibFileUrl: (file: string) => string;
  getSharedModule: (extension: string, module: string) => Item;
  logger: Logger;
  onDebugChanged: (listener: (enabled: boolean) => void) => void;
  property: { id?: string; name?: string };
  propertySettings: PropertySettings;
  replaceTokens: <Given extends Item>(value: Given, event?: RuleEvent) => Given;
}
/** A module of an extension that is not built in, in the form that Tags uses. */
export type ModuleScript = (
  module: { exports: Item },
  exports: Item,
  require: (name: string) => Item,
  turbine: Turbine
) => void;
export interface ExtensionModule {
  displayName?: string;
  filePaths?: string[];
  name?: string;
  script?: ModuleScript;
  shared?: boolean;
}
export interface Extension {
  displayName?: string;
  filePaths?: string[];
  hostedLibFilesBaseUrl?: string;
  modules?: Record<string, ExtensionModule>;
  settings?: Items;
}

export interface BuildInfo {
  buildDate?: string;
  minified?: boolean;
  turbineBuildDate?: string;
  turbineVersion?: string;
}
export interface Environment {
  id?: string;
  stage: string;
}
export interface PropertySettings {
  domains?: string[];
  ruleComponentSequencingEnabled?: boolean;
  undefinedVarsReturnEmpty?: boolean;
}
export interface Company {
  cdnAllowList?: string[];
  dynamicCdnEnabled?: boolean;
  orgId?: string;
}
/** A Tags property, in the shape that `_satellite._container` shows. */
export interface Container {
  buildInfo?: BuildInfo;
  company?: Company;
  dataElements?: Record<string, DataElement>;
  environment?: Environment;
  extensions?: Record<string, Extension>;
  property?: { id?: string; name?: string; settings?: PropertySettings };
  rules?: Rule[];
}

export interface MonitorEvent {
  action?: RuleComponent;
  condition?: RuleComponent;
  rule: Rule;
}
export type MonitorName =
  | "ruleActionFailed"
  | "ruleCompleted"
  | "ruleConditionFailed"
  | "ruleTriggered";
export type SatelliteMonitor = Partial<
  Record<MonitorName, (event: MonitorEvent) => void>
>;

/** The `_satellite` object that a Tags library puts on the page. */
export interface Satellite {
  readonly _container?: Container;
  _monitors?: SatelliteMonitor[];
  _onCustomCodeFailure?: (id: number | string) => void;
  _onCustomCodeSuccess?: (id: number | string) => void;
  buildInfo?: BuildInfo;
  company?: Company;
  cookie?: SatelliteCookie;
  environment?: Environment;
  getVar?: (name: string, event?: RuleEvent) => Item;
  getVisitorId?: () => Visitor | null;
  logger?: SatelliteLogger;
  /** @deprecated Use `logger`. */
  notify?: (message: string, level?: number) => void;
  pageBottom?: () => void;
  property?: { id?: string; name?: string };
  /** @deprecated Use `cookie.get`. */
  readCookie?: (name: string) => string | undefined;
  /** @deprecated Use `cookie.remove`. */
  removeCookie?: (name: string) => void;
  /** @deprecated Use `cookie.set`. */
  setCookie?: (name: string, value: string, days?: number) => void;
  setDebug?: (enabled: boolean) => void;
  setVar?: (name: string | Items, value?: Item) => void;
  track?: (identifier: string, detail?: Item) => void;
}

export type Outcome = Item | PromiseLike<Item> | Promise<void>;
/** A built-in module. Events receive a trigger, everything else receives the event. */
export type EventRun = (settings: Items, trigger: Trigger) => void;
export type ModuleRun = (settings: Items, event: RuleEvent) => Outcome;
export type BuiltIn = (
  | { event: EventRun; run?: never }
  // Actions of other packages may return nothing.
  | {
      event?: never;
      run: ModuleRun | ((settings: Items, event: RuleEvent) => void);
    }
) & { displayName: string; name: string };
