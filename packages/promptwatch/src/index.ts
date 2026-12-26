import {
  consentGate,
  exposeGlobal,
  installOnce,
  pendingWork,
} from "@ownside/core/client";
import { installations as createRegistry } from "@ownside/core/lifecycle";
import { observeRoutes } from "@ownside/core/page";

export interface PromptwatchOptions {
  autoTrack?: {
    /** Report clicks on links and buttons. Defaults to false. */
    clicks?: boolean;
    /** Report the first page and each navigation. Defaults to true. */
    pageView?: boolean;
  };
  /** Log each request's outcome to the console. */
  debug?: boolean;
  /** Start paused. Call `enable()` to begin sending. */
  disabled?: boolean;
  /** The collector's origin. Defaults to Promptwatch's own. */
  endpoint?: string;
  projectId: string;
}

export interface ClientOptions extends PromptwatchOptions {
  consent?: boolean;
}

const defaultEndpoint = "https://ingest.promptwatch.com";
const version = "0.1.0";

const isPressable = (target: EventTarget | null) =>
  target instanceof Element &&
  (["a", "button"].includes(target.tagName.toLowerCase()) ||
    target.getAttribute("role") === "button");

const createClient = (options: PromptwatchOptions) => {
  const { autoTrack = {}, debug, projectId } = options;
  const endpoint = options.endpoint || defaultEndpoint;
  const work = pendingWork();
  let current: AbortSignal | undefined;
  let disabled = options.disabled ?? false;
  let lastPage: string | undefined;

  const log = (message: string, detail?: string | number) => {
    if (debug) {
      console.log(`[Promptwatch] ${message}`, detail ?? "");
    }
  };

  const describe = (action: string) => ({
    action,
    payload: {
      href: location.href,
      locale: navigator.languages[0] ?? navigator.language ?? "en",
      // After the first page view, this is the page that was viewed last.
      referrer: lastPage ?? (document.referrer || null),
      timezone: Intl.DateTimeFormat().resolvedOptions().timeZone,
    },
    project_id: projectId,
    version,
  });

  const post = async (signal: AbortSignal, body: string) => {
    try {
      const response = await fetch(`${endpoint}/event`, {
        body,
        credentials: "omit",
        headers: { "Content-Type": "application/json" },
        method: "POST",
        signal,
      });
      log(response.ok ? "Sent an event" : "Event refused", response.status);
      return response.ok;
    } catch (error) {
      log("Event failed", String(error));
      return false;
    }
  };

  /** Resolves to whether the server accepted the event. Failures are not retried. */
  const track = async (action: string) => {
    if (!current || disabled) {
      return false;
    }
    let accepted = false;
    const deliver = async (signal: AbortSignal) => {
      accepted = await post(signal, JSON.stringify(describe(action)));
    };
    await work.track(deliver(current));
    return accepted;
  };

  const pageView = () => {
    if (current) {
      track("page_hit");
      lastPage = location.href;
    }
  };

  const gate = consentGate((signal) => {
    current = signal;
    signal.addEventListener("abort", () => {
      current = undefined;
      lastPage = undefined;
    });
    if (autoTrack.pageView !== false) {
      observeRoutes(signal, ["push", "pop", "hash"], pageView);
      pageView();
    }
    if (autoTrack.clicks) {
      document.addEventListener(
        "click",
        ({ target }) => {
          if (isPressable(target)) {
            track("click");
          }
        },
        { signal }
      );
    }
  });

  return {
    consent: gate.consent,
    disable() {
      disabled = true;
    },
    dispose: gate.dispose,
    enable() {
      disabled = false;
    },
    /** Wait for requests in progress. */
    async flush() {
      await work.settled();
      return true;
    },
    pageView,
    track,
  };
};

export type PromptwatchClient = ReturnType<typeof createClient>;

/** Start Promptwatch without adding anything to the page's globals. */
export const promptwatchAnalytics = ({
  consent = true,
  ...options
}: ClientOptions): PromptwatchClient => {
  if (!options.projectId?.trim()) {
    throw new TypeError("Expected a project ID");
  }
  const client = createClient(options);
  client.consent(consent);
  return client;
};

type Method = "disable" | "enable" | "flush" | "pageView" | "track";
type PromptwatchGlobal = Pick<PromptwatchClient, Method>;
interface QueuedCall {
  args: [action?: string];
  method: Method;
}
interface PromptwatchConfig {
  debug?: boolean;
  disableAutoPageview?: boolean;
  endpoint?: string;
  projectId?: string;
  trackClicks?: boolean;
}
interface Host extends Window {
  pwc?: Partial<PromptwatchGlobal> & { q?: QueuedCall[] };
  pwcConfig?: PromptwatchConfig;
}
const registry = createRegistry<Host, PromptwatchClient>();

const readConfig = ({
  disableAutoPageview,
  trackClicks,
  ...config
}: PromptwatchConfig = {}) => ({
  ...config,
  autoTrack: { clicks: trackClicks === true, pageView: !disableAutoPageview },
});

const replay = (client: PromptwatchClient, { args, method }: QueuedCall) => {
  if (method === "track") {
    client.track(String(args[0]));
  } else if (["disable", "enable", "flush", "pageView"].includes(method)) {
    client[method]();
  }
};

/**
 * Expose window.pwc and run the calls that the page already queued. Settings in
 * window.pwcConfig fill in missing options.
 */
export const installPromptwatch = (options: Partial<ClientOptions> = {}) => {
  const host: Host = window;
  return installOnce(registry, host, () => {
    if (host.pwc?.track) {
      throw new Error("Promptwatch is already installed");
    }
    const config = readConfig(host.pwcConfig);
    const client = promptwatchAnalytics({
      projectId: "",
      ...config,
      ...options,
      autoTrack: { ...config.autoTrack, ...options.autoTrack },
      consent: false,
    });
    const queued = host.pwc?.q ?? [];
    const { disable, enable, flush, pageView, track } = client;
    const restore = exposeGlobal(host, "pwc", {
      disable,
      enable,
      flush,
      pageView,
      q: [],
      track,
    });
    const cleanup = client.dispose;
    client.dispose = () => {
      cleanup();
      restore();
    };
    client.consent(options.consent ?? true);
    for (const call of queued.splice(0)) {
      replay(client, call);
    }
    return client;
  });
};
