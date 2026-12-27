import { exposeGlobal, installOnce } from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";

import { fail, Tracker } from "./tracker.js";
import type { TrackerOptions } from "./tracker.js";
import { isService } from "./visitor.js";
import type { ServiceName } from "./visitor.js";

export type { ChatLabels, ChatOptions } from "./conversations.js";
export type { SiteMessageContext } from "./tracker.js";
export type { ServiceName } from "./visitor.js";

type Text = string | number;
type Flag = boolean | "false" | "true";

const isOn = (value: Flag) => value === true || value === "true";

export interface ActiveCampaignOptions extends TrackerOptions {
  /** Account ID from the site tracking code. */
  accountId: Text;
  /** Defaults to true. Pass false until the visitor agrees. */
  consent?: boolean;
  email?: string;
  /** Limit the services to these. Defaults to the ones the account allows. */
  services?: readonly ServiceName[];
  /** Pass false when the site rejects unknown URL parameters. */
  siteAllowsParameter?: boolean;
}

/** Track visits, and show the chat and content changes set up in the account. */
export const createActiveCampaignTracking = (
  options: ActiveCampaignOptions
) => {
  const account = String(options.accountId).trim();
  if (!/^\d+$/u.test(account)) {
    throw new TypeError("Expected a numeric ActiveCampaign account ID");
  }
  const tracker = new Tracker(options);
  let { email = "" } = options;
  const prepare = () => {
    tracker.setAccount(account);
    const visitor = tracker.visitor();
    visitor.identify(email);
    visitor.siteAllowsParameter = options.siteAllowsParameter ?? true;
    for (const service of options.services ?? []) {
      visitor.added.add(service);
    }
  };
  const consent = (granted: boolean) => {
    if (granted && tracker.granted) {
      return;
    }
    tracker.consent(granted);
    if (tracker.granted) {
      prepare();
      tracker.process(true);
    }
  };
  prepare();
  // A denied start only waits. The visitor of an earlier visit stays.
  if (options.consent !== false) {
    consent(true);
  }
  return {
    consent,
    dispose: () => tracker.dispose(),
    flush: () => tracker.flush(),
    /** Set the email address and report it with the current page. */
    identify(address: string) {
      email = address;
      tracker.visitor().identify(address);
      tracker.update();
    },
    /** Report a page view, such as after client-side navigation. */
    pageView: (url?: string) => tracker.update(url),
    visitorId: () => tracker.visitor().id || undefined,
  };
};

export interface ServiceOptions {
  conversations?: { delay?: number | string };
}
export type VgoCommand =
  | [name: "addService", service: string]
  | [name: "process", permission?: "allowTracking"]
  | [name: "setAccount", account: Text]
  | [name: "setEmail", email: string]
  | [name: "setSiteAllowParameter", allowed: Flag]
  | [name: "setTrackByDefault", tracked: Flag]
  | [name: "settings", settings: ServiceOptions]
  | [name: "update", url?: string];
type Vgo = (...command: VgoCommand) => void;
interface VgoStub {
  q?: Iterable<VgoCommand[number]>[];
}

/** The object that ActiveCampaign's own replies call. */
interface VisitorGlobalObject {
  readonly accountId: string;
  setEmail: (email: string, account?: Text) => void;
  setVisitorId: (id: string, account?: Text) => void;
  setWhitelistedServices: (
    services: string | readonly string[],
    account?: Text
  ) => void;
}

// The page chooses the name of the command function.
type Globals = Window & {
  pgo?: Vgo & VgoStub;
  prismGlobalObjectAlias?: string;
  visitorGlobalObject?: VisitorGlobalObject;
  visitorGlobalObjectAlias?: string;
};
type Commands = Record<string, (Vgo & VgoStub) | undefined>;

const run = (tracker: Tracker, command: VgoCommand) => {
  switch (command[0]) {
    case "addService": {
      const visitor = tracker.visitor();
      if (isService(command[1])) {
        visitor.added.add(command[1]);
      }
      return;
    }
    case "process": {
      return tracker.process(command[1] === "allowTracking");
    }
    case "setAccount": {
      return tracker.setAccount(String(command[1]));
    }
    case "setEmail": {
      const [, email] = command;
      tracker.visitor().identify(email);
      return;
    }
    case "setSiteAllowParameter": {
      tracker.visitor().siteAllowsParameter = isOn(command[1]);
      return;
    }
    case "setTrackByDefault": {
      tracker.visitor().trackByDefault = isOn(command[1]);
      return;
    }
    case "settings": {
      const [, settings] = command;
      tracker.settings = settings;
      return;
    }
    case "update": {
      return tracker.update(command[1]);
    }
    default: {
      return fail("Invalid method");
    }
  }
};

export interface InstallOptions extends TrackerOptions {
  /** Defaults to true. While false, commands set values and nothing is sent. */
  consent?: boolean;
}

const nameOf = (account?: Text) => String(account ?? "");

const installCommands = (host: Globals, options: InstallOptions) => {
  const alias =
    host.visitorGlobalObjectAlias || host.prismGlobalObjectAlias || "";
  // The alias names a global that the tracking snippet created.
  const commands = Object.assign<Window, Commands>(window, {});
  const stub = host.pgo ?? (alias ? commands[alias] : undefined);
  if (!stub) {
    throw new Error("Embed code is not configured");
  }
  if (host.visitorGlobalObject) {
    throw new Error("ActiveCampaign is already installed");
  }
  const queue = stub.q ?? [];
  const tracker = new Tracker(options);
  if (options.consent !== false) {
    tracker.consent(true);
  }
  const vgo: Vgo = (...command) => run(tracker, command);
  for (const entry of queue.splice(0)) {
    // SAFETY: run checks the name, and an unknown one throws.
    run(tracker, [...entry] as VgoCommand);
  }
  const restore = [
    exposeGlobal(host, "visitorGlobalObjectAlias", alias),
    exposeGlobal(host, "prismGlobalObjectAlias", alias),
    exposeGlobal(commands, alias, vgo),
    exposeGlobal(host, "visitorGlobalObject", {
      get accountId() {
        return tracker.account;
      },
      setEmail(email, account) {
        tracker.visitor(nameOf(account)).email = email;
      },
      setVisitorId: (id, account) => tracker.setVisitorId(id, nameOf(account)),
      setWhitelistedServices(services, account) {
        tracker
          .visitor(nameOf(account))
          .allow(
            Array.isArray(services) ? services : String(services).split(",")
          );
      },
    }),
  ];
  return {
    /** Withdrawing stops the chat and deletes the visitor cookie. Granting reports the page. */
    consent(granted: boolean) {
      if (granted && tracker.granted) {
        return;
      }
      tracker.consent(granted);
      if (tracker.granted && tracker.account) {
        tracker.process(true);
      }
    },
    dispose() {
      tracker.dispose();
      for (const undo of restore.toReversed()) {
        undo();
      }
    },
    flush: () => tracker.flush(),
    pageView: (url?: string) => tracker.update(url),
  };
};

export type ActiveCampaignInstallation = ReturnType<typeof installCommands>;
const installations = createRegistry<Globals, ActiveCampaignInstallation>();

/** Replace the vgo queue from the site tracking code. */
export const installActiveCampaignTracking = (options: InstallOptions = {}) => {
  const host: Globals = window;
  return installOnce(installations, host, () => installCommands(host, options));
};
