import { breadcrumbsIntegration } from "./breadcrumbs.js";
import { failSpansOnErrors } from "./browser-tracing.js";
import { Client } from "./client.js";
import { consoleIntegration } from "./console.js";
import { inspect, member } from "./detail.js";
import { dedupeIntegration, eventFiltersIntegration } from "./filters.js";
import { globalHandlersIntegration } from "./global-handlers.js";
import { Hub } from "./hub.js";
import { linkedErrorsIntegration } from "./linked-errors.js";
import type { ClientOptions, InitOptions, Integration } from "./options.js";
import {
  conversationIdIntegration,
  cultureContextIntegration,
  functionToStringIntegration,
  httpContextIntegration,
} from "./page-context.js";
import { deletePreviousTrace } from "./previous-trace.js";
import { deleteSession } from "./replay-session.js";
import { browserSessionIntegration } from "./sessions.js";
import { createStackParser, defaultStackParser } from "./stack.js";
import { makeFetchTransport } from "./transport.js";
import { browserApiErrorsIntegration } from "./wrap.js";

/** The parts that every client runs unless `defaultIntegrations` replaces them. */
export const getDefaultIntegrations = (): Integration[] => [
  eventFiltersIntegration(),
  functionToStringIntegration(),
  conversationIdIntegration(),
  browserApiErrorsIntegration(),
  breadcrumbsIntegration(),
  consoleIntegration(),
  globalHandlersIntegration(),
  linkedErrorsIntegration(),
  dedupeIntegration(),
  httpContextIntegration(),
  cultureContextIntegration(),
  browserSessionIntegration(),
];

/** An integration that the page added wins over the default with the same name. */
const chooseIntegrations = ({
  defaultIntegrations = getDefaultIntegrations(),
  integrations: chosen,
}: InitOptions) => {
  const defaults = defaultIntegrations || [];
  for (const integration of defaults) {
    integration.isDefaultInstance = true;
  }
  let all = defaults;
  if (Array.isArray(chosen)) {
    all = [...defaults, ...chosen];
  } else if (chosen) {
    all = [chosen(defaults)].flat();
  }
  const byName = new Map<string, Integration>();
  for (const integration of all) {
    const existing = byName.get(integration.name);
    if (
      !existing ||
      existing.isDefaultInstance ||
      !integration.isDefaultInstance
    ) {
      byName.set(integration.name, integration);
    }
  }
  return [...byName.values()];
};

const extensionPage =
  /^(?:chrome-extension|moz-extension|ms-browser-extension|safari-web-extension):\/\//u;
/** A content script shares the page with other SDKs, so it must not patch it. */
const isInsideExtension = () => {
  const page = inspect(globalThis);
  if (member(page, "nw")) {
    return false;
  }
  const host = member(page, "chrome") || member(page, "browser");
  return (
    Boolean(member(member(host, "runtime"), "id")) &&
    !(window === window.top && extensionPage.test(location.href))
  );
};

const toClientOptions = (options: InitOptions): ClientOptions => {
  const { stackParser = defaultStackParser, transport = makeFetchTransport } =
    options;
  const inExtension = !options.skipBrowserExtensionCheck && isInsideExtension();
  if (inExtension) {
    console.error(
      "[Sentry] You cannot use Sentry.init() in a browser extension, see: https://docs.sentry.io/platforms/javascript/best-practices/browser-extensions/"
    );
  }
  return {
    ...options,
    enabled: inExtension ? false : options.enabled,
    integrations: chooseIntegrations(options),
    stackParser: Array.isArray(stackParser)
      ? createStackParser(...stackParser)
      : stackParser,
    transport,
  };
};

/** Delete what this tab stores, also when an earlier page stored it. */
const forget = () => {
  deleteSession();
  deletePreviousTrace();
};

interface RuntimeSettings {
  allowed: boolean;
  /** Limit the options to what the visitor allowed. */
  adapt: (options: InitOptions) => InitOptions;
  prepare: (client: Client) => void;
}
/**
 * Owns the current hub. Withdrawing consent replaces it with an empty one, so
 * every API call keeps working but reaches nothing.
 */
export class Runtime {
  #hub = new Hub();
  #options: InitOptions | undefined;
  #allowed: boolean;
  #disposed = false;
  readonly #settings: RuntimeSettings;
  constructor(settings: RuntimeSettings) {
    this.#allowed = settings.allowed;
    this.#settings = settings;
  }
  get hub() {
    return this.#hub;
  }
  get allowed() {
    return this.#allowed;
  }

  /** Start a client. Before consent the options are only remembered. */
  init(options: InitOptions = {}) {
    this.#options = options;
    if (!this.#allowed || this.#disposed) {
      return;
    }
    const hub = this.#hub;
    const { scope } = hub;
    scope.update(options.initialScope);
    const client = new Client(
      toClientOptions(this.#settings.adapt(options)),
      hub
    );
    hub.clients.add(client);
    scope.setClient(client);
    if (client.enabled) {
      failSpansOnErrors(client);
    }
    this.#settings.prepare(client);
    client.init();
    return client;
  }
  consent(granted: boolean) {
    const changed = granted !== this.#allowed && !this.#disposed;
    if (changed) {
      this.#allowed = granted;
    }
    if (!granted) {
      if (changed) {
        this.#reset();
      }
      forget();
    } else if (changed && this.#options) {
      this.init(this.#options);
    }
  }
  /** Start again after a permission changed. Data on the page's scopes stays. */
  restart() {
    const { client, isolationScope } = this.#hub;
    if (client && this.#options) {
      // A client that the page closed must not come back.
      const running = client.enabled;
      this.#reset();
      forget();
      this.#hub.isolationScope.update(isolationScope);
      if (running) {
        this.init(this.#options);
      }
    }
  }
  #reset() {
    for (const client of this.#hub.clients) {
      client.stop();
    }
    // The page can also make a client itself and select it.
    this.#hub.client?.stop();
    this.#hub.dispose();
    this.#hub = new Hub();
  }
  dispose() {
    this.#reset();
    this.#disposed = true;
  }
}
