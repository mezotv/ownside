import type { TicketQuery } from "./conversation-api.js";
import type {
  ConversationManager,
  VisitorLinks,
} from "./conversation-manager.js";
import type { VisitorTraits, WidgetState } from "./conversation-state.js";
import type { Feature, Host } from "./host.js";
import type { ConversationTheme } from "./options.js";
import { isFlag, isMissing, recordOf, textOf } from "./values.js";
import type { Properties } from "./values.js";

const mergeThemes = (
  earlier: ConversationTheme | undefined,
  changes: ConversationTheme | undefined
): ConversationTheme => ({
  ...earlier,
  ...changes,
  dark: { ...earlier?.dark, ...changes?.dark },
});

export type UnavailableReason =
  | "consent_opted_out"
  | "disabled_by_config"
  | "disabled_in_project"
  | "initializing"
  | "missing_token"
  | "not_loaded"
  | "remote_config_failed"
  | "remote_config_pending";

/** PostHog's support chat, and the calls behind it for a page that draws its own. */
export class Conversations implements Feature {
  readonly #host: Host;
  readonly #links: VisitorLinks;
  #manager: ConversationManager | undefined;
  #loading: Promise<void> | undefined;
  #generation = 0;
  #isEnabled: boolean | undefined;
  #settings: Properties = {};
  #settled: "failed" | "loaded" | undefined;
  #wanted: WidgetState | undefined;
  #theme: ConversationTheme | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(host: Host, links: VisitorLinks) {
    this.#host = host;
    this.#links = links;
  }

  onSettings(settings: Properties | undefined) {
    if (this.#host.config.disable_conversations) {
      this.#wanted = undefined;
      return;
    }
    this.#settled = settings ? "loaded" : "failed";
    if (!settings) {
      return;
    }
    const { conversations } = settings;
    if (!isMissing(conversations)) {
      const isOnly = isFlag(conversations);
      this.#settings = isOnly ? {} : recordOf(conversations);
      this.#isEnabled = isOnly
        ? conversations
        : Boolean(this.#settings.enabled);
    }
    if (!this.#isEnabled) {
      this.#wanted = undefined;
    }
    this.#loadIfEnabled();
  }
  onOptions() {
    this.#loadIfEnabled();
  }
  /** Leave the page while the visitor's choice forbids requests. */
  discard() {
    this.#cancelLoad();
    this.#manager?.dispose();
    this.#manager = undefined;
  }
  onReset() {
    this.#cancelLoad();
    this.#manager?.forget();
    this.#manager = undefined;
    this.#isEnabled = undefined;
    this.#settings = {};
    this.#settled = undefined;
    this.#wanted = undefined;
  }
  /** The next visitor gets the same chat with a new widget session. */
  afterReset() {
    if (this.#host.settings) {
      this.onSettings(this.#host.settings);
    }
  }
  dispose() {
    this.discard();
  }

  get #isRefused() {
    const { capturing, config, consent } = this.#host;
    return (
      !capturing || (config.cookieless_mode !== undefined && consent.optedOut)
    );
  }
  #loadIfEnabled() {
    const { config, log } = this.#host;
    if (
      this.#manager ||
      this.#loading ||
      this.#timer !== undefined ||
      config.disable_conversations ||
      this.#isRefused ||
      !this.#isEnabled
    ) {
      return;
    }
    if (!textOf(this.#settings.token)) {
      log.error("The project's settings have no token for conversations.");
      return;
    }
    // Let the other features read the settings first, because the chat sends events.
    this.#timer = setTimeout(() => {
      this.#timer = undefined;
      this.#load();
    }, 0);
  }
  #cancelLoad() {
    clearTimeout(this.#timer);
    this.#timer = undefined;
    this.#generation += 1;
    this.#loading = undefined;
  }
  #load() {
    if (
      this.#manager ||
      this.#loading ||
      this.#host.config.disable_conversations ||
      this.#isRefused
    ) {
      return;
    }
    this.#loading = this.#loadManager(this.#generation);
  }
  async #loadManager(generation: number) {
    try {
      const { ConversationManager } = await import("./conversation-manager.js");
      if (generation !== this.#generation) {
        return;
      }
      this.#loading = undefined;
      if (
        this.#host.signal.aborted ||
        this.#host.config.disable_conversations ||
        this.#isRefused
      ) {
        return;
      }
      const manager = new ConversationManager(
        this.#host,
        this.#settings,
        this.#links
      );
      this.#manager = manager;
      if (this.#theme) {
        manager.setTheme(this.#theme);
      }
      const wanted = this.#wanted;
      this.#wanted = undefined;
      if (wanted === "open") {
        manager.open();
      } else if (wanted) {
        manager.close();
      }
    } catch (error) {
      if (generation !== this.#generation) {
        return;
      }
      this.#loading = undefined;
      this.#host.log.error("Could not load conversations.", String(error));
    }
  }

  isAvailable() {
    return this.#isEnabled === true && this.#manager !== undefined;
  }
  getUnavailableReason(): UnavailableReason | null {
    if (this.isAvailable()) {
      return null;
    }
    if (this.#host.config.disable_conversations) {
      return "disabled_by_config";
    }
    if (this.#isRefused) {
      return "consent_opted_out";
    }
    if (this.#settled === "failed") {
      return "remote_config_failed";
    }
    if (!this.#isEnabled) {
      return this.#settled ? "disabled_in_project" : "remote_config_pending";
    }
    if (!textOf(this.#settings.token)) {
      return "missing_token";
    }
    return this.#timer === undefined && !this.#loading
      ? "not_loaded"
      : "initializing";
  }
  isVisible() {
    return this.#manager?.isVisible ?? false;
  }
  show() {
    if (this.#manager) {
      this.#manager.show();
    } else {
      this.#warn();
    }
  }
  hide() {
    if (this.#wanted === "open") {
      this.#wanted = undefined;
    }
    this.#manager?.hide();
  }
  /** Open the chat now, or as soon as it has loaded. */
  open() {
    if (this.#manager) {
      this.#manager.open();
    } else {
      this.#wanted = "open";
    }
  }
  close() {
    if (this.#manager) {
      this.#manager.close();
    } else {
      this.#wanted = "closed";
    }
  }
  setTheme(theme: ConversationTheme) {
    this.#theme = mergeThemes(this.#theme, theme);
    this.#manager?.setTheme(theme);
  }

  #warn() {
    this.#host.log.warn("Conversations are not loaded yet.");
  }
  /** Run a call, or warn and resolve with null. */
  async #ask<Result>(
    task: (manager: ConversationManager) => Promise<Result>
  ): Promise<Result | null> {
    if (this.#manager) {
      return await task(this.#manager);
    }
    this.#warn();
    return null;
  }
  sendMessage(text: string, traits?: VisitorTraits | null, newTicket = false) {
    return this.#ask((manager) => manager.sendMessage(text, traits, newTicket));
  }
  getMessages(ticket?: string, after?: string) {
    return this.#ask((manager) => manager.getMessages(ticket, after));
  }
  markAsRead(ticket?: string) {
    return this.#ask((manager) => manager.markAsRead(ticket));
  }
  getTickets(query?: TicketQuery) {
    return this.#ask((manager) => manager.getTickets(query));
  }
  requestRestoreLink(email: string) {
    return this.#ask((manager) => manager.requestRestoreLink(email));
  }
  restoreFromToken(token: string) {
    return this.#ask((manager) => manager.restoreFromToken(token));
  }
  restoreFromUrlToken() {
    return this.#ask((manager) => manager.restoreFromUrlToken());
  }
  getCurrentTicketId() {
    return this.#manager?.ticketId ?? null;
  }
  getWidgetSessionId() {
    return this.#manager?.sessionId ?? null;
  }
  followIdentity() {
    this.#manager?.followIdentity();
  }
}
