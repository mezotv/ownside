import { fieldsOf, isPresent, listOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Navigation } from "./experience-navigation.js";

export interface TraitData {
  config: Fields;
  id: string;
  once: boolean;
  type: string;
}
export interface ActionData {
  /** Keys that start the action, for key events. */
  allowedKeys: Value[] | undefined;
  config: Fields;
  /** Do nothing when the visitor used a control inside the element. */
  guarded: boolean;
  /** Members of the config that come from the browser's event. */
  mapping: Fields | undefined;
  on: string;
  type: string;
}
export interface StepData {
  actions: Map<string, ActionData[]>;
  content: Value;
  contentType: string | undefined;
  data: Fields;
  id: string;
  traits: TraitData[];
  type: Value;
}
export interface Experience {
  data: Fields;
  id: string;
  locale: string | undefined;
  steps: StepData[];
  traits: TraitData[];
  type: string;
}

const readTraits = (list: Value) =>
  listOf(list)
    .map(fieldsOf)
    .map(({ config, id, once, type }, index): TraitData => ({
      config: fieldsOf(config),
      id: textOf(id) || `${String(type)}:${index}`,
      once: once === true,
      type: String(type),
    }));
export const readAction = (entry: Value): ActionData => {
  const { allowedKeys, config, guardInteractiveChildren, ...rest } =
    fieldsOf(entry);
  return {
    allowedKeys: Array.isArray(allowedKeys) ? allowedKeys : undefined,
    config: fieldsOf(config),
    guarded: Boolean(guardInteractiveChildren),
    mapping: rest.mapEventToConfig
      ? fieldsOf(rest.mapEventToConfig)
      : undefined,
    on: String(rest.on),
    type: String(rest.type),
  };
};
/** Read the data of an experience at the boundary. */
export const readExperience = (data: Fields): Experience => ({
  data,
  id: String(data.id),
  locale: textOf(fieldsOf(data.context).locale_id),
  steps: listOf(data.steps)
    .map(fieldsOf)
    .map((step): StepData => ({
      actions: new Map(
        Object.entries(fieldsOf(step.actions)).map(([id, list]) => [
          id,
          listOf(list).map(readAction),
        ])
      ),
      content: step.content,
      contentType: textOf(step.contentType),
      data: step,
      id: String(step.id),
      traits: readTraits(step.traits),
      type: step.type,
    })),
  traits: readTraits(data.traits),
  type: String(data.type),
});

/** Use the texts of the visitor's language where the account has them. */
export const localized = (config: Fields, locale: string | undefined) => {
  if (!config.localized) {
    return config;
  }
  const { localized: languages, ...rest } = config;
  const own = locale ? fieldsOf(fieldsOf(languages)[locale]) : {};
  return {
    ...rest,
    ...Object.fromEntries(
      Object.entries(own).filter(([, value]) => value !== "")
    ),
  };
};

/** Why a step or an experience stopped. */
export type StopReason =
  | "completed"
  | "dismissed"
  | "error"
  | "navigation"
  | "return";
export type HookName =
  | "experience.begin"
  | "experience.end"
  | "step.begin"
  | "step.container_change"
  | "step.end"
  | "step.error"
  | "step.postrender"
  | "step.prebegin"
  | "step.prerender";

/** One step as traits and actions see it. */
export interface StepControl {
  dismissExperience: () => void;
  extendedEvent: (name: string, properties: Fields) => void;
  getConfig: () => Fields;
  interaction: (interactionType: Value, interactionData: Value) => void;
  querySelector: (selector: string) => Element[];
  /** Try again after the error with this ID. */
  recover: (error: { errorId: string | undefined }) => void;
  seen: () => void;
  setStepContainerTarget: (container: Element) => void;
  snoozeExperience: () => void;
  start: () => void;
  stop: (onStopped?: () => void, reason?: StopReason) => void;
  targetResolved: (details: Fields) => void;
}
/** What traits and actions work with. The member names are those of Appcues. */
export interface TraitContext {
  /** The action started from an element of the page, not of the content. */
  fromHostElement?: boolean;
  getAction: (type: string) => ActionCallback | undefined;
  getContainer: () => ShadowRoot | undefined;
  getExperienceId: () => string;
  getLocaleId: () => string | undefined;
  getTraitConfig: () => Fields;
  getUserProfile: () => Fields;
  getWindowReference: () => Window;
  navigation: Navigation;
  querySelector: (selector: string) => Element[];
  /** Report a problem of the step and get an ID for `step.recover`. */
  reportError: (message: string, details?: Fields) => string;
  sendCustomEvent: (name: string, properties?: Fields) => void;
  sendEvent: (name: string, properties: Fields) => void;
  showFlow: (request: Fields) => void;
  /** Ends when the step or the experience of this trait ends. */
  signal: AbortSignal;
  step: StepControl;
  steps: StepControl[];
  stopExperience: () => void;
  updateRootStyle: (
    styles: Fields,
    options?: { forceUpdate?: boolean }
  ) => void;
  updateStyle: (id: string, styles: Fields) => void;
  updateUserProfile: (properties: Fields) => void;
}
export type HookCallback = (context: TraitContext) => Promise<void> | void;
export type ActionCallback = (
  config: Fields,
  context: TraitContext,
  /** The browser event, or the reason for which a trait runs the action. */
  cause?: Event | StopReason
) => Promise<void> | void;
export interface TraitTools {
  addHook: (name: HookName, callback: HookCallback) => void;
  /** Offer an action as `<trait type>.<name>`. */
  registerAction: (name: string, action: ActionCallback) => void;
}
export type Trait = (tools: TraitTools, config: Fields) => void;

/** The reason to stop with. Actions pass on what started them. */
export const reasonOf = (cause: Event | StopReason | undefined) =>
  cause === "dismissed" ||
  cause === "error" ||
  cause === "navigation" ||
  cause === "return"
    ? cause
    : undefined;

export const selectorOf = (target: Value) =>
  textOf(fieldsOf(target).selector) ?? "";
/** Turn an entry of a config into the action and settings it names. */
export const actionsIn = (list: Value) =>
  listOf(list)
    .map(fieldsOf)
    .filter(({ type }) => isPresent(type))
    .map(({ config, type }) => ({
      config: fieldsOf(config),
      type: String(type),
    }));
