import { observeRules } from "@ownside/core/automation";
import { installations as createRegistry } from "@ownside/core/lifecycle";

import { attribution, clearStorage, storeIds } from "./attribution.js";
import { automaticMatch, mergePartner, protect } from "./matching.js";
import { metadata } from "./metadata.js";
import {
  automatic,
  observeHints,
  request,
  requestIds,
  release,
  transport,
} from "./transport.js";
import type {
  Command,
  EventData,
  Fields,
  PartnerData,
  PinterestEvent,
  PinterestOptions,
  Pintrk,
  ResultHandler,
  Settings,
} from "./types.js";

export type * from "./types.js";

const numeric = /^\d+$/u;
const tag = (value?: string | number) => String(value ?? "").trim();

interface EventInput {
  name: string;
  data?: EventData | undefined;
  result?: ResultHandler | null | undefined;
  override?: string | number | undefined;
  extra?: Fields | undefined;
  page?: boolean;
}

const complete = (
  result: ResultHandler | null | undefined,
  ok: boolean,
  message?: string
) => {
  try {
    if (ok) {
      result?.(true);
    } else {
      result?.(false, message);
    }
  } catch {
    // An exception in a consumer callback must not stall the queue.
  }
};

const safeClone = <T>(input: T) => {
  try {
    return structuredClone(input);
  } catch {
    return null;
  }
};

const replay = (pintrk: Pintrk, commands: Command[]) => {
  for (const command of commands) {
    try {
      pintrk(...command);
    } catch {
      // A malformed command must not discard later entries in the preload queue.
    }
  }
};

const waitFor = async (previous: Promise<void>, next: Promise<void>) => {
  await Promise.all([previous, next]);
};
type Delivery = Awaited<ReturnType<typeof request>>;
const create = (settings: Settings) => {
  let controller = new AbortController();
  let tagId = "";
  let account = "";
  let stopRules: (() => void) | undefined;
  let consent = settings.consent ?? true;
  let disposed = false;
  let loaded = false;
  let ready = false;
  let partner: Fields = {};
  // A refusal to store must outlive a withdrawal and a new grant.
  const refused: Fields = {};
  // Partner data that Pinterest has not seen yet can lead it to a derived click ID.
  let unmatched = false;
  let visitorIds = Promise.resolve();
  let prepared = Promise.resolve(null);
  let pending = Promise.resolve();
  const send = transport();
  const hints = observeHints(settings.clientHints !== false);
  const schedule = (
    job: (
      signal: AbortSignal,
      started: () => void
    ) => Promise<Delivery | undefined> | Promise<void>,
    result?: ResultHandler | null
  ) => {
    const { signal } = controller;
    // Serialize partner changes and hashing, but never gate the next request on a network response.
    const prior = prepared;
    const { promise, resolve } = Promise.withResolvers<null>();
    prepared = promise;
    const run = async () => {
      await prior;
      let response: Delivery | undefined;
      try {
        if (!signal.aborted) {
          response = (await job(signal, () => resolve(null))) || undefined;
        }
      } catch {
        // Failed preparation is reported through the same completion path.
      } finally {
        resolve(null);
      }
      if (signal.aborted) {
        complete(result, false, "Aborted");
      } else {
        complete(
          result,
          response?.ok ?? false,
          response?.status ? `HTTP ${response.status}` : "Network error"
        );
      }
    };
    pending = waitFor(pending, run());
  };
  const addPartner = (fields: Fields) => {
    const next = mergePartner(partner, fields);
    // Only new data is worth another request.
    unmatched ||= JSON.stringify(next) !== JSON.stringify(partner);
    partner = next;
  };
  const refreshIds = async (
    tid: string,
    known: boolean,
    signal: AbortSignal
  ) => {
    const ids = await requestIds(tid, partner, known, signal);
    if (!signal.aborted && partner.fp_cookie !== false) {
      partner = mergePartner(partner, storeIds(ids));
    }
  };
  const initialize = (tid: string, page: boolean, signal: AbortSignal) => {
    const first = !loaded;
    if (first) {
      loaded = true;
      partner = mergePartner(partner, attribution(settings.isEU ?? true));
    }
    if (settings.visitorIds === false || partner.fp_cookie === false) {
      return;
    }
    if (first || (!page && unmatched && !partner.derived_epik)) {
      unmatched = false;
      visitorIds = refreshIds(tid, !first, signal);
    }
  };
  const set = (data: PartnerData) => {
    if (disposed) {
      return;
    }
    const copy = safeClone(data);
    if (!copy) {
      return;
    }
    if (copy.fp_cookie === false) {
      refused.fp_cookie = false;
    } else if (copy.fp_cookie === true) {
      delete refused.fp_cookie;
    }
    if (!consent) {
      return;
    }
    schedule(async (signal) => {
      const safe = await protect(copy, true);
      if (signal.aborted) {
        return;
      }
      if (safe.fp_cookie === false) {
        clearStorage();
        delete partner.epik;
        delete partner.epiko;
        delete partner.derived_epik;
        delete partner.pin_unauth;
        loaded = true;
      } else if (safe.fp_cookie === true && partner.fp_cookie === false) {
        loaded = false;
      }
      addPartner(safe);
    });
  };
  const event = (input: EventInput) => {
    const { result, page } = input;
    const tid = tag(input.override) || tagId;
    if (!tid) {
      complete(result, false, "The Pinterest Tag ID is missing.");
      return;
    }
    if (!consent || disposed) {
      complete(result, false, "No consent");
      return;
    }
    const data = safeClone(input.data);
    const overrides = safeClone(input.extra);
    if (data === null || overrides === null) {
      complete(result, false, "Invalid event data");
      return;
    }
    if (data?.value !== undefined && !Number.isNaN(Number(data.value))) {
      data.value = Number(data.value);
    }
    const scoped = tid === account && !page && settings.matchingScope;
    const ad = automatic(settings, ready || !page);
    const known = ready;
    const active = controller.signal;
    queueMicrotask(() => {
      if (!active.aborted) {
        ready = true;
      }
    });
    schedule(async (signal, started) => {
      if (data?.external_id !== undefined) {
        const id = await protect({ external_id: data.external_id }, true);
        if (signal.aborted) {
          return;
        }
        addPartner(id);
        delete data.external_id;
      }
      initialize(tid, Boolean(page), signal);
      const configured = known && partner.fp_cookie !== false;
      const derived = configured && partner.derived_epik;
      const [ed, ov, clientHints, matches] = await Promise.all([
        data ? protect(data, false) : undefined,
        overrides ? protect(overrides, false) : undefined,
        hints.read(signal),
        scoped ? automaticMatch(scoped) : undefined,
        page ? undefined : hints.within(visitorIds, signal),
      ]);
      if (signal.aborted) {
        return;
      }
      const pd = matches ? { ...matches, ...partner } : partner;
      const dep = configured ? "4,TAGS_RECEIVED" : "5,EVENT_TAGS_ABSENT";
      const delivery = send(
        {
          ad: { ...ad, ...clientHints },
          dep: page || derived ? undefined : dep,
          ed,
          event: input.name.trim(),
          ov,
          pd: Object.keys(pd).length ? pd : undefined,
          stc: !page && configured && !derived ? true : undefined,
          tid,
        },
        signal
      );
      started();
      return await delivery;
    }, result);
  };
  const syncRules = () => {
    stopRules?.();
    stopRules = undefined;
    if (consent && settings.rules?.length && account && tagId === account) {
      stopRules = observeRules(document, settings.rules, (rule) =>
        event({ data: rule.data, name: rule.event })
      );
    }
  };
  const setConsent = (granted: boolean) => {
    if (disposed) {
      return;
    }
    if (granted && !consent) {
      partner = { ...refused };
      loaded = refused.fp_cookie === false;
    }
    consent = granted;
    syncRules();
    if (!consent) {
      const withdrawn = controller;
      controller = new AbortController();
      loaded = false;
      ready = false;
      partner = {};
      clearStorage();
      // Last, because an abort listener can grant consent again.
      withdrawn.abort();
    }
  };
  const track = (
    name: PinterestEvent | (string & Record<never, never>),
    data?: EventData,
    result?: ResultHandler
  ) => event({ data, name, result });
  const reportMetadata = (done?: () => void) => {
    const finish = () => done?.();
    if (!consent || disposed || !tagId) {
      complete(finish, false);
      return;
    }
    const tid = tagId;
    schedule(async (signal, started) => {
      const delivery = request(
        "https://ct.pinterest.com/md/",
        {
          body: metadata(tid),
          headers: { "Content-Type": "text/plain" },
          method: "POST",
        },
        signal
      );
      started();
      return await delivery;
    }, finish);
  };
  const pageView = (extra?: Fields) => {
    event({ extra, name: "init", page: true });
    if (settings.automaticMetadata && tagId === account) {
      reportMetadata();
    }
  };
  const pintrk: Pintrk = (...input) => {
    const [action, ...args] = input;
    if (disposed || !action) {
      return;
    }
    // SAFETY: Normalize the command spelling without modifying the arguments.
    const command = [String(action).trim().toLowerCase(), ...args] as Command;

    switch (command[0]) {
      case "load": {
        const id = tag(command[1]);
        if (id) {
          tagId = id;
          account ||= id;
          syncRules();
        }
        if (command[2]) {
          set(command[2]);
        }
        break;
      }
      case "set": {
        set(command[1]);
        break;
      }
      case "setconsent":
      case "setConsent": {
        setConsent(
          ["1", "true"].includes(String(command[1]).trim().toLowerCase())
        );
        break;
      }
      case "page": {
        pageView(command[1]);
        break;
      }
      case "track": {
        event({
          data: command[2],
          extra: command[5],
          name: command[1],
          override: command[4],
          result: command[3],
        });
        break;
      }
      case "md": {
        reportMetadata(command[1]);
        break;
      }
      default: {
        break;
      }
    }
  };
  Object.defineProperties(pintrk, {
    partnerData: {
      get: () =>
        Object.keys(partner).length ? structuredClone(partner) : undefined,
    },
    tagId: { get: () => tagId || undefined },
  });
  pintrk.version = "3.0";
  pintrk.mh = release;
  pintrk.queue = [];
  pintrk.queue.push = (...commands) => {
    replay(pintrk, commands);
    return 0;
  };
  return {
    dispose() {
      disposed = true;
      stopRules?.();
      consent = false;
      controller.abort();
      hints.dispose();
      partner = {};
    },
    flush: () => pending,
    pageView,
    pintrk,
    reportMetadata,
    set,
    setConsent,
    track,
  };
};

export const createPinterest = (options: PinterestOptions) => {
  const id = tag(options.tagId);
  if (!numeric.test(id)) {
    throw new TypeError("Pinterest needs a numeric tag ID");
  }
  const { pintrk, ...client } = create(options);
  if (options.partnerData) {
    pintrk("load", id, options.partnerData);
  } else {
    pintrk("load", id);
  }
  return client;
};

interface PinterestWindow extends Window {
  pintrk?: Pintrk;
}
interface Installation {
  pintrk: Pintrk;
  dispose: () => void;
  flush: () => Promise<void>;
  setConsent: (granted: boolean) => void;
}
const installed = createRegistry<PinterestWindow, Installation>();
export const installPinterest = (settings: Settings = {}): Installation => {
  const host: PinterestWindow = window;
  const active = installed.get(host);
  if (active) {
    return active;
  }
  const prior = host.pintrk;
  if (prior && (!prior.queue || prior.queue.push !== Array.prototype.push)) {
    throw new Error("A Pinterest tag is already running");
  }
  const client = create(settings);
  const queued = prior?.queue?.splice(0) ?? [];
  host.pintrk = client.pintrk;
  if (prior?.queue && client.pintrk.queue) {
    prior.queue.push = client.pintrk.queue.push;
  }
  const handle = {
    dispose() {
      client.dispose();
      if (!installed.release(host, handle)) {
        return;
      }

      // A queue that cannot be extended could never get its own push back, and a
      // sealed one refuses the deletion and would keep the disposed handler.
      if (
        prior?.queue &&
        !(
          Object.isExtensible(prior.queue) &&
          Reflect.deleteProperty(prior.queue, "push")
        )
      ) {
        Reflect.set(prior.queue, "push", Array.prototype.push);
      }
      if (host.pintrk === client.pintrk) {
        if (prior) {
          host.pintrk = prior;
        } else {
          delete host.pintrk;
        }
      }
    },
    flush: client.flush,
    pintrk: client.pintrk,
    setConsent: client.setConsent,
  };
  installed.set(host, handle);
  replay(client.pintrk, queued);
  return handle;
};
