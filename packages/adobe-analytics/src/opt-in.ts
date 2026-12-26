import { isCallable } from "@ownside/core/callable";
import { isFields, isText, parseFields } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

export type Permissions = Record<string, boolean>;
export const Categories = {
  AAM: "aam",
  ADCLOUD: "adcloud",
  ANALYTICS: "aa",
  CAMPAIGN: "campaign",
  ECID: "ecid",
  LIVEFYRE: "livefyre",
  MEDIA_ANALYTICS: "mediaaa",
  TARGET: "target",
};
/** The cookie lists the services in this order. */
const all = [
  Categories.AAM,
  Categories.ADCLOUD,
  Categories.ANALYTICS,
  Categories.CAMPAIGN,
  Categories.ECID,
  Categories.LIVEFYRE,
  Categories.TARGET,
  Categories.MEDIA_ANALYTICS,
];
/** Stored beside the permissions in the same cookie. */
const extras = new Set(["iabConsentHash", "videoaa"]);
type Status = "changed" | "complete" | "pending";
type Listener = (permissions: Permissions) => void;

export interface CommandRequest {
  callback?: (error: Error | null, result?: ConsentData) => void;
  command: string;
  params?: Fields;
}
export interface ConsentData extends Fields {
  consentString?: string;
  gdprApplies?: boolean;
  hasConsentChangedSinceLastCmpPull?: boolean;
}
type PluginCommand = (
  params: Fields,
  callback: NonNullable<CommandRequest["callback"]>
) => void;
export interface OptInPlugin {
  commands: Record<string, PluginCommand>;
  name: string;
  onRegister: (optIn: OptIn) => void;
}
type Choose = (categories: string | string[], later?: boolean) => OptIn;

/** Permission for each Adobe service, as `adobe.optIn`. */
export interface OptIn {
  approve: Choose;
  approveAll: () => OptIn;
  Categories: Record<string, string>;
  complete: () => void;
  deny: Choose;
  denyAll: () => OptIn;
  doesOptInApply: boolean;
  execute: (request: CommandRequest) => void;
  fetchPermissions: (answer: Listener, always?: boolean) => () => void;
  getMemoizedContent: (name: string) => Value;
  isApproved: (categories: string | string[]) => boolean;
  isComplete: boolean;
  isIabContext: boolean;
  isPending: boolean;
  isPreApproved: (categories: string | string[]) => boolean;
  memoizeContent: (content: Fields) => void;
  off: (event: string, answer: Listener) => void;
  on: (event: string, answer: Listener) => () => void;
  permissions: Permissions;
  registerPlugin: (plugin: OptInPlugin) => void;
  status: Status;
}

export interface OptInOptions {
  doesOptInApply?: boolean | undefined;
  isIabContext?: boolean | undefined;
  preOptInApprovals?: Permissions | string | undefined;
  previousPermissions?: Permissions | string | undefined;
  /** Keep the choices of the visitor too, not only the hash of the consent string. */
  remembersChoices?: boolean | undefined;
  /** Reads and writes the `adobeujs-optin` cookie. */
  storage?: { read: () => string; write: (text: string) => void } | undefined;
}

const listed = (categories: string | string[]) =>
  Array.isArray(categories) ? categories : [categories];
const known = (given: Value) => {
  const fields = isText(given) ? parseFields(given) : given;
  return isFields(fields) &&
    Object.keys(fields).every((name) => all.includes(name) || extras.has(name))
    ? fields
    : undefined;
};
const choices = (fields: Fields | undefined): Permissions =>
  Object.fromEntries(
    Object.entries(fields ?? {}).map(([name, value]) => [name, value === true])
  );
const grants = (categories: string | string[], permissions: Permissions) => {
  const asked = listed(categories);
  return asked.length > 0 && asked.every((name) => permissions[name]);
};

export const createOptIn = (options: OptInOptions = {}): OptIn => {
  const applies = Boolean(options.doesOptInApply);
  const stored = () => parseFields(options.storage?.read()) ?? {};
  const previous = known(options.previousPermissions);
  const approvals = choices(known(options.preOptInApprovals));
  const kept = options.remembersChoices ? known(stored()) : undefined;
  const plugins = new Map<string, OptInPlugin>();
  const listeners = new Map<string, Set<Listener>>();
  const once: Listener[] = [];
  let status: Status =
    previous || (kept && Object.keys(kept).length > 0) ? "complete" : "pending";
  let permissions = {
    ...Object.fromEntries(all.map((name) => [name, !applies])),
    ...(applies && {
      ...approvals,
      ...choices(previous),
      ...choices(kept),
    }),
  };
  // SAFETY: The members are defined below, before this function returns.
  const optIn = {} as OptIn;
  let draft = { ...permissions };

  const remember = (content: Fields) =>
    options.storage?.write(JSON.stringify({ ...stored(), ...content }));
  const on: OptIn["on"] = (event, answer) => {
    const group = listeners.get(event) ?? new Set();
    listeners.set(event, group.add(answer));
    return () => {
      group.delete(answer);
    };
  };
  const publish = () => {
    permissions = { ...draft };
    status = "complete";
    for (const answer of listeners.get(status) ?? []) {
      answer(permissions);
    }
    if (options.remembersChoices) {
      remember(permissions);
    }
    for (const answer of once.splice(0)) {
      answer(permissions);
    }
  };
  const choose =
    (value: boolean): Choose =>
    (categories, wait) => {
      const names = listed(categories);
      if (!names.length || !names.every((name) => all.includes(name))) {
        throw new Error(
          "[OptIn] Invalid category(-ies). Please use the `OptIn.Categories` enum."
        );
      }
      status = "changed";
      draft = {
        ...draft,
        ...Object.fromEntries(names.map((name) => [name, value])),
      };
      if (!wait) {
        publish();
      }
      return optIn;
    };
  const approve = choose(true);
  const deny = choose(false);
  const service: OptIn = {
    Categories,
    approve,
    approveAll: () => approve(all),
    complete() {
      if (status === "changed") {
        publish();
      }
    },
    deny,
    denyAll: () => deny(all),
    get doesOptInApply() {
      return applies;
    },
    execute({ callback: answer, command, params }) {
      const [name = "", method = ""] = command.split(".");
      plugins
        .get(name)
        ?.commands[method]?.(params ?? {}, (failure, data) =>
          answer?.(failure, data)
        );
    },
    fetchPermissions(answer, always) {
      const stop = always
        ? on("complete", answer)
        : () => {
            // The callback runs only once.
          };
      if (!applies || status === "complete" || options.preOptInApprovals) {
        answer(permissions);
      } else if (!always) {
        once.push(answer);
      }
      return stop;
    },
    getMemoizedContent: (name) => stored()[name],
    isApproved: (categories) => grants(categories, permissions),
    get isComplete() {
      return status === "complete";
    },
    get isIabContext() {
      return Boolean(options.isIabContext);
    },
    get isPending() {
      return status === "pending";
    },
    isPreApproved: (categories) => grants(categories, approvals),
    memoizeContent: remember,
    off: (event, answer) => {
      listeners.get(event)?.delete(answer);
    },
    on(event, answer) {
      if (!isCallable(answer)) {
        throw new Error("[ON] Callback should be a function.");
      }
      return on(event, answer);
    },
    get permissions() {
      return permissions;
    },
    registerPlugin(plugin) {
      if (!plugins.has(plugin.name)) {
        plugins.set(plugin.name, plugin);
        plugin.onRegister(optIn);
      }
    },
    get status() {
      return status;
    },
  };
  return Object.defineProperties(
    optIn,
    Object.getOwnPropertyDescriptors(service)
  );
};
