import { consentGate } from "@ownside/core/client";
import type { Fields, Value } from "@ownside/core/values";

import type { Commands, PageChange, QueuedCommand, Send } from "./commands.js";
import { forgetFindify } from "./findify-analytics.js";
import type { RecommendationTarget } from "./recommendations.js";
import type { Hooks } from "./runtime.js";
import { hostsFor } from "./site.js";
import type { Identifier, PageContext, SiteData } from "./site.js";
import { forgetVisitor } from "./storage.js";
import { startTag } from "./tag.js";
import type { Tag } from "./tag.js";
import type { ActivityQuery, ProductQuery } from "./visitor-data.js";

export interface DynamicYieldOptions extends Hooks {
  /** `false` means not granted yet: nothing runs, is stored, sent or deleted. */
  consent?: boolean;
  /** What kind of page this is. Dynamic Yield needs it to load the visitor. */
  context?: PageContext;
  /** The campaign data of the section: `DYExps` in `api_dynamic.js`. */
  data?: SiteData;
  /** Script nonce for the style elements that campaigns need. */
  nonce?: string;
  /** The account's API key for requests that allow or stop messages. */
  optInKey?: string;
  /** Where the account's data lives. The default is `us`. */
  region?: "eu" | "us";
  /** The site id. The campaign data names it as well. */
  sectionId?: Identifier;
}

export type Tools = Tag["tools"];
export type ServerUtil = ReturnType<typeof serverUtil>;
export interface PublicApi {
  run: (command: QueuedCommand) => void;
  serverUtil: ServerUtil;
  shared: Tag["shared"];
  sliders: Tag["sliders"];
  tools: Tools;
}
/** The place where a page finds the tag and leaves its commands. */
export interface Mount {
  /** Commands that the page queued before the tag started. */
  commands: () => QueuedCommand[];
  hide: () => void;
  show: (api: PublicApi) => void;
  /** `window.DY`, or an object of the client's own. */
  state: () => Fields;
}

/** Commands that say who a visitor is or what they do. */
const visitorCommands = new Set<string>([
  "event",
  "experiment",
  "identify",
  "performance_report",
  "report",
  "reportFindify",
  "report_metric",
  "stats_report",
  "track_event",
  "track_pageview",
] satisfies (keyof Commands)[]);
/** The part of a page context that says nothing about the visitor. */
const pageOnly = ({ data, lng, type }: PageContext): PageContext => ({
  type,
  ...(data && { data }),
  ...(lng && { lng }),
});
/** What may wait for a grant: commands about the page, not the visitor. */
const withoutVisitor = (commands: QueuedCommand[]): QueuedCommand[] =>
  commands.flatMap((command): QueuedCommand[] => {
    const name = String(command[0]);
    const { 1: value } = command;
    if (visitorCommands.has(name)) {
      return [];
    }
    if (!(value instanceof Object)) {
      return [command];
    }
    if (name === "context") {
      // SAFETY: This command takes a page context. Missing members do no harm.
      return [[name, pageOnly(value as PageContext)]];
    }
    if (name.startsWith("spa")) {
      // SAFETY: These commands take a page change. Missing members do no harm.
      const { context, ...change } = value as PageChange;
      return [
        [name, { ...change, ...(context && { context: pageOnly(context) }) }],
      ];
    }
    return [command];
  });

type Done = (error: Value, data: Value) => void;
/** Answer the callback of an old function with what a request brings. */
const answer = async (work: Promise<Value>, done: Done) => {
  let result: Value = null;
  let failure: Value = null;
  try {
    result = await work;
  } catch (error) {
    failure = { error: error instanceof Error ? error.message : String(error) };
  }
  done(failure, result);
};
const serverUtil = ({ parts, reports, visitorData }: Tag) => ({
  getProductsData(
    skus: string[],
    timeframes: string[] | undefined,
    includeProductInterest: string | undefined,
    includeProductData: boolean | undefined,
    done: Done
  ) {
    void answer(
      visitorData.products({
        includeProductData,
        includeProductInterest,
        skus,
        timeframes,
      }),
      done
    );
  },
  getUserAffinities(done: Done, count?: number) {
    void answer(visitorData.affinities(count || undefined), done);
  },
  getUserAudience: () => parts.audiences.text(),
  getUserAudiences: () => parts.audiences.all().map(Number),
  /** The first two parameters have no use in the original either. */
  getUserRecentActivities(
    _visitor: Value | undefined,
    _section: Value | undefined,
    options: ActivityQuery | undefined,
    done: Done
  ) {
    void answer(visitorData.activities(options), done);
  },
  identify: reports.identify,
  logEvent: reports.reportEvent,
  logPixel: reports.reportPixel,
});

export const createClient = (options: DynamicYieldOptions, mount: Mount) => {
  let tag: Tag | undefined;
  let isDenied = options.consent === false;
  let queued: QueuedCommand[] = [];

  const settings = () => {
    const { data = {}, nonce, optInKey, region = "us", sectionId } = options;
    const section = Number(sectionId ?? data.section);
    return {
      data,
      hooks: options,
      hosts: { ...hostsFor(region), ...data.hosts },
      nonce,
      optInKey,
      section,
      state: mount.state(),
    };
  };
  const gate = consentGate((signal) => {
    if (location.href.includes("dy_disable=true")) {
      return;
    }
    const waiting = [...mount.commands(), ...queued];
    const commands = isDenied ? withoutVisitor(waiting) : waiting;
    queued = [];
    isDenied = false;
    const current = settings();
    if (options.context) {
      current.state.recommendationContext ??= { ...options.context };
    }
    const started = startTag(current, signal);
    // The hooks of the page can withdraw consent while the tag starts.
    if (signal.aborted) {
      return;
    }
    tag = started;
    for (const command of commands) {
      started.push(command);
    }
    if (signal.aborted) {
      return;
    }
    mount.show({
      run: started.push,
      serverUtil: serverUtil(started),
      shared: started.shared,
      sliders: started.sliders,
      tools: started.tools,
    });
  });
  const stop = () => {
    tag = undefined;
    mount.hide();
  };
  const send: Send = (name, ...[value]) => {
    if (tag) {
      tag.push([name, value]);
    } else {
      queued.push(
        ...(isDenied ? withoutVisitor([[name, value]]) : [[name, value]])
      );
    }
  };
  const running = () => {
    if (!tag) {
      throw new Error("Dynamic Yield does not run without consent.");
    }
    return tag;
  };

  const client = {
    /** What the visitor did lately, as Dynamic Yield stored it. */
    activities: (query?: ActivityQuery) =>
      running().visitorData.activities(query),
    /** The visitor's strongest interests. */
    affinities: (count?: number) => running().visitorData.affinities(count),
    /** Run any command of `DY.API`. */
    api: send,
    /** Allow or stop everything. `false` also deletes what earlier visits stored. */
    consent(granted: boolean) {
      gate.consent(granted);
      // A visitor can also decline after the client has been disposed.
      if (!granted) {
        stop();
        isDenied = true;
        queued = withoutVisitor(queued);
        forgetVisitor();
        forgetFindify();
      }
    },
    /** Say what kind of page this is now. */
    context: (context: PageContext) => send("context", context),
    dispose() {
      gate.dispose();
      queued = [];
      stop();
    },
    /** Send what waits now and wait for the requests that have started. */
    async flush() {
      if (tag) {
        tag.reports.flush();
        tag.parts.recommendationReports.flush();
        await tag.reports.settled();
      }
    },
    identify: (uid: string, type?: string) =>
      send("identify", { uid, ...(type ? { type } : undefined) }),
    /** Listen to a topic such as `dy-decision-made`. Returns how to stop. */
    on(topic: string, listener: NonNullable<Commands["sub"]["callback"]>) {
      send("sub", { callback: listener, on: topic });
      return () => send("unsub", { callback: listener, on: topic });
    },
    /** Move a single-page site to its next page. */
    page: (change: Commands["spa"] = {}) => send("spa", change),
    /** Details and popularity of products. */
    products: (query: ProductQuery) => running().visitorData.products(query),
    /** Ask for recommended products and let the page show them. */
    recommend: (id: Identifier, query?: Partial<RecommendationTarget>) =>
      running().parts.recommendations.load(id, query),
    /** The functions of `window.DYO`. Undefined while the tag is off. */
    get tools() {
      return tag?.tools;
    },
    track: (name: string, properties?: Fields) =>
      send("event", { name, properties }),
  };
  if (!isDenied) {
    gate.consent(true);
  }
  return client;
};
export type DynamicYieldClient = ReturnType<typeof createClient>;
