import { installations as createRegistry } from "@ownside/core/lifecycle";

import { forgetVisitor, Uet } from "./client.js";
import { UetHandle } from "./handle.js";
import type {
  UetCommand,
  UetConsentFields,
  UetContact,
  UetFields,
  UetSettings,
  UetValue,
} from "./types.js";

export type * from "./types.js";
export type { Uet } from "./client.js";
export type { UetHandle } from "./handle.js";

export interface UetOptions extends UetSettings {
  /** False sends nothing and stores nothing until `setConsent(true)`. */
  consent?: boolean;
}
export interface UetClientOptions extends UetOptions {
  /** UET tag ID. */
  id: string;
  /** Initial UET consent mode. A wait applies only when it is set here. */
  consentDefault?: UetConsentFields;
}

/** Own one tag at a time. A denial discards it, and a new grant starts over. */
const lifecycle = (options: UetOptions, start: () => Uet) => {
  let disposed = false;
  let active: Uet | undefined;
  const setConsent = (granted: boolean) => {
    if (disposed) {
      return;
    }
    if (granted) {
      active ??= start();
    } else {
      active?.dispose();
      active = undefined;
      forgetVisitor(options);
    }
  };
  // A denied start only waits. Stored identifiers go on an explicit denial.
  if (options.consent !== false) {
    setConsent(true);
  }
  return {
    dispose() {
      disposed = true;
      active?.dispose();
      active = undefined;
    },
    flush: async () => {
      await active?.flush();
    },
    setConsent,
    get tag() {
      return active;
    },
  };
};
type Owner = ReturnType<typeof lifecycle>;

export const createMicrosoftUet = ({
  consentDefault,
  id,
  ...options
}: UetClientOptions) => {
  if (!id?.trim()) {
    throw new TypeError("Missing Microsoft UET tag ID");
  }
  const owner = lifecycle(options, () => {
    const queue: UetValue[] = consentDefault
      ? ["consent", "default", { ...consentDefault }]
      : [];
    return new Uet({ ...options, ti: id.trim() }, queue);
  });
  const push = (...command: UetCommand) => owner.tag?.push(...command);
  return {
    /** UET consent mode. A denial still sends events, without identifiers. */
    consentMode: (
      mode: "default" | "update",
      status: "granted" | "denied",
      options_: Omit<UetConsentFields, "ad_storage"> = {}
    ) => push("consent", mode, { ...options_, ad_storage: status }),
    dispose: owner.dispose,
    event: (action: string, fields: UetFields = {}) =>
      push("event", action, fields),
    flush: owner.flush,
    /** Report the page load once, or a virtual page when a path is given. */
    pageView(path?: string, fields: UetFields = {}) {
      if (path === undefined) {
        push("pageLoad");
      } else {
        push("event", "page_view", { ...fields, page_path: path });
      }
    },
    /** Set values that later events of a matching type inherit. */
    set: (fields: UetFields) => push("set", fields),
    /** Stop or restart the tag. A denial also deletes its cookies. */
    setConsent: owner.setConsent,
    /** Match conversions by hashed email address or phone number. */
    setUser: (contact: UetContact) => push("set", { pid: contact }),
  };
};

type SnippetOptions = UetSettings & { q?: UetValue[] | UetHandle };
type UetConstructor = new (options: SnippetOptions) => UetHandle;
interface Host extends Window {
  uetq?: UetValue[] | UetHandle;
  UET?: UetConstructor;
  UET_init?: (name: string, options: SnippetOptions) => void;
  UET_push?: (name: string, ...command: UetCommand) => void;
}
export interface UetInstallOptions extends UetOptions {
  /** Send the page load event, as the vendor snippet does. Defaults to true. */
  pageLoad?: boolean;
}
export interface UetInstallation {
  /** The object in `window.uetq`. It stays the same while consent changes. */
  readonly uetq: UetHandle;
  setConsent: (granted: boolean) => void;
  flush: () => Promise<void>;
  dispose: () => void;
}

const isTag = (value: Host["uetq"]): value is UetHandle =>
  value instanceof UetHandle;

/** The tags that the page creates itself. They share the installation's consent. */
const createPageTags = (initial: boolean) => {
  const owners = new Set<Owner>();
  let granted = initial;
  let isRefused = false;
  return {
    create({ q: queue, ...settings }: SnippetOptions): UetHandle {
      if (isTag(queue)) {
        const id = String(settings.ti ?? settings.tagId ?? "");
        if (queue.version === 2 && queue.tag && queue.tag === id) {
          queue.reportDuplicate();
          return queue;
        }
      }
      const stub = Array.isArray(queue) ? queue : [];
      let isPageAsked = false;
      const owner = lifecycle({ ...settings, consent: granted }, () => {
        const tag = new Uet(settings, stub);
        if (isPageAsked) {
          tag.push("pageLoad");
        }
        return tag;
      });
      if (!granted) {
        stub.length = 0;
      }
      if (isRefused) {
        owner.setConsent(false);
      }
      owners.add(owner);
      return new UetHandle(
        settings,
        () => owner.tag,
        () => {
          isPageAsked = true;
        }
      );
    },
    dispose() {
      granted = false;
      for (const owner of owners) {
        owner.dispose();
      }
      owners.clear();
    },
    async flush() {
      await Promise.all(Array.from(owners, (owner) => owner.flush()));
    },
    setConsent(next: boolean) {
      granted = next;
      isRefused = !next;
      for (const owner of owners) {
        owner.setConsent(next);
      }
    },
  };
};
type PageTags = ReturnType<typeof createPageTags>;

type Slots = Record<string, UetValue[] | UetHandle | undefined>;
const globals = (host: Host, { create }: PageTags) => {
  // SAFETY: UET_init and UET_push address queues by a name the page chooses.
  const slots = host as Host & Slots;
  return {
    UET: new Proxy(UetHandle, {
      construct: (_target, [options]: [SnippetOptions]) => create(options),
    }),
    UET_init(name: string, options: SnippetOptions) {
      const current = slots[name];
      if (current === undefined || Array.isArray(current)) {
        slots[name] = create({ ...options, q: current ?? [] });
      }
    },
    UET_push(name: string, ...command: UetCommand) {
      slots[name] ??= [];
      const queue = slots[name];
      if (Array.isArray(queue)) {
        // SAFETY: Commands hold plain JSON values.
        queue.push(...(command as UetValue[]));
      } else {
        queue.push(...command);
      }
    },
  };
};

interface OwnerSlot {
  owner?: Owner;
}
const installations = createRegistry<Host, UetInstallation>();
export const installMicrosoftUet = (
  options: UetInstallOptions
): UetInstallation => {
  const host: Host = window;
  const current = installations.get(host);
  if (current) {
    return current;
  }
  if (host.UET) {
    throw new Error("Microsoft UET is already installed");
  }
  const previous = host.uetq;
  const stub = Array.isArray(previous) ? previous : [];
  const { pageLoad = true, ...settings } = options;
  const pageTags = createPageTags(settings.consent !== false);
  const held: OwnerSlot = {};
  // Pages keep references to this object, so it outlives each tag.
  const handle = new UetHandle(settings, () => held.owner?.tag);
  host.uetq = handle;
  const owner = lifecycle(settings, () => {
    const tag = new Uet(settings, stub);
    if (pageLoad) {
      tag.push("pageLoad");
    }
    return tag;
  });
  held.owner = owner;
  if (!owner.tag) {
    stub.length = 0;
  }
  const api = globals(host, pageTags);
  Object.assign(host, api);
  const { dispose, flush, setConsent } = owner;
  const active: UetInstallation = {
    dispose() {
      if (!installations.release(host, active)) {
        return;
      }
      dispose();
      pageTags.dispose();
      if (isTag(host.uetq)) {
        host.uetq = stub;
      }
      if (host.UET === api.UET) {
        delete host.UET;
        delete host.UET_init;
        delete host.UET_push;
      }
    },
    async flush() {
      await Promise.all([flush(), pageTags.flush()]);
    },
    setConsent(granted) {
      setConsent(granted);
      pageTags.setConsent(granted);
    },
    uetq: handle,
  };
  installations.set(host, active);
  return active;
};
