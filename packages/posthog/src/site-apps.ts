import type { PostHog } from "./client.js";
import type { Feature, Host } from "./host.js";
import type { CaptureResult, SiteApp, SiteAppEvent } from "./options.js";
import { stored } from "./property-names.js";
import { listOf, omit, recordOf, textOf } from "./values.js";
import type { Properties } from "./values.js";

const mostWaiting = 1000;

interface AppWindow extends Window {
  _POSTHOG_REMOTE_CONFIG?: Record<string, { siteApps?: SiteApp[] }>;
}

interface Running {
  id: string;
  failed: boolean;
  loaded: boolean;
  caughtUp: boolean;
  processEvent: ((event: SiteAppEvent) => void) | undefined;
}

/** Run the site apps that the page supplies as code and the project turned on. */
export class SiteApps implements Feature {
  readonly #host: Host;
  readonly #client: PostHog;
  #waiting: SiteAppEvent[] = [];
  #apps: Running[] | undefined;
  #stop: (() => void) | undefined;

  constructor(host: Host, client: PostHog) {
    this.#host = host;
    this.#client = client;
  }
  /** Apps that the page prepared in the form of PostHog's own settings script. */
  #preparedBy(page: AppWindow = window) {
    const { token } = this.#host.config;
    return page._POSTHOG_REMOTE_CONFIG?.[token]?.siteApps ?? [];
  }
  get #hasApps() {
    const { site_apps: apps = [] } = this.#host.config;
    return apps.length + this.#preparedBy().length > 0;
  }
  start() {
    if (!this.#host.config.opt_in_site_apps || !this.#hasApps) {
      return;
    }
    this.#stop = this.#host.events.on("captured", (event) => {
      const described = this.#describe(event);
      if (this.#isBuffering) {
        this.#waiting.push(described);
        if (this.#waiting.length > mostWaiting) {
          this.#waiting = this.#waiting.slice(10);
        }
      }
      // PostHog also passes on events that a slow app receives again later.
      for (const app of this.#apps ?? []) {
        this.#process(app, described);
      }
    });
  }
  onSettings(settings: Properties | undefined) {
    const enabled = new Set(
      listOf(settings?.siteApps).map((app) => String(recordOf(app).id))
    );
    const { opt_in_site_apps: allowed, site_apps: apps = [] } =
      this.#host.config;
    if (!allowed && enabled.size > 0) {
      this.#host.log.error(
        "The project uses site apps. Set opt_in_site_apps to run them."
      );
    }
    if (!this.#stop || this.#apps) {
      return;
    }
    const chosen = apps.filter(({ id }) => enabled.has(String(id)));
    const opening = [...this.#preparedBy(), ...chosen].map((app) => {
      const running: Running = {
        caughtUp: false,
        failed: false,
        id: String(app.id),
        loaded: false,
        processEvent: undefined,
      };
      return { app, running };
    });
    this.#apps = opening.map(({ running }) => running);
    for (const { app, running } of opening) {
      this.#open(app, running);
    }
  }
  /** Events wait until every app has received the earlier ones. */
  get #isBuffering() {
    return (
      this.#apps?.some(({ caughtUp, failed }) => !caughtUp && !failed) ?? true
    );
  }
  #open(app: SiteApp, running: Running) {
    let ready = false;
    const replay = () => {
      if (ready && running.loaded && !running.failed) {
        for (const event of this.#waiting) {
          this.#process(running, event);
        }
        running.caughtUp = true;
      }
      if (!this.#isBuffering) {
        this.#waiting = [];
      }
    };
    try {
      const { processEvent } =
        app.init({
          callback: (success) => {
            running.loaded = true;
            running.failed = !success;
            replay();
          },
          posthog: this.#client,
        }) ?? {};
      running.processEvent = processEvent;
      ready = true;
      replay();
    } catch (error) {
      running.failed = true;
      this.#host.log.error(`Site app ${running.id} failed`, String(error));
    }
  }
  #process(app: Running, event: SiteAppEvent) {
    if (app.failed) {
      return;
    }
    try {
      app.processEvent?.(event);
    } catch (error) {
      this.#host.log.error(`Site app ${app.id} failed`, String(error));
    }
  }
  /** Give an event the shape that PostHog's site apps read. */
  #describe(event: CaptureResult): SiteAppEvent {
    const { groups, persistence } = this.#host;
    const { $set, $set_once: once, properties } = event;
    const known = recordOf(persistence.get(stored.groupProperties));
    return {
      event: {
        ...omit(event, ["$set", "$set_once"]),
        distinct_id: properties.distinct_id,
        elements_chain: textOf(properties.$elements_chain) ?? "",
        event: event.event,
        properties: {
          ...properties,
          ...($set && { $set: { ...recordOf(properties.$set), ...$set } }),
          ...(once && {
            $set_once: { ...recordOf(properties.$set_once), ...once },
          }),
        },
      },
      groups: Object.fromEntries(
        Object.entries(known).map(([type, values]) => [
          type,
          { id: groups[type], properties: values, type },
        ])
      ),
      person: {
        properties: persistence.get(stored.personProperties),
      },
    };
  }
  discard() {
    this.#waiting = [];
  }
  dispose() {
    this.#stop?.();
    this.#stop = undefined;
    this.#waiting = [];
    this.#apps = [];
  }
}
