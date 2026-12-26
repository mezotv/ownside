import { quietly } from "@ownside/core/async";
import { readCookie } from "@ownside/core/cookies";
import type { Fields } from "@ownside/core/values";

import { inSeconds, writeRequested } from "./cookies.js";
import type { Cookies } from "./cookies.js";
import type { AttentiveCreative, CreativeCategory } from "./creative-api.js";
import { CreativeFrame, overlayData, vendorIds } from "./creative-frame.js";
import { readMessage } from "./creative-message.js";
import type { CreativeAction, CreativeMessage } from "./creative-message.js";
import { decideDisplay } from "./creative-rules.js";
import type { Network } from "./network.js";
import { shareEmail, sharePhone, shareStep } from "./partners.js";
import type { AttentiveSettings, AttentiveSiteRules } from "./settings.js";
import type { Visitor } from "./visitor.js";

export interface CreativeControls {
  /** What the page tells a creative about itself, such as its width and cookies. */
  overlayData: () => Fields;
  /** Report a step, as Attentive's page would. The creative ID is added for you. */
  report: (message: CreativeMessage) => void;
}
/** Draw a creative yourself. Return a function that removes it. */
export type RenderCreative = (
  creative: AttentiveCreative,
  controls: CreativeControls
) => (() => void) | undefined;

export type CreativeOptions =
  /** Load Attentive's own page in a frame. Its code runs in its own origin. */
  { frame: true } | { render: RenderCreative };

export interface ControllerOptions {
  cookies: Cookies;
  display: CreativeOptions;
  domain: string;
  network: Network;
  rules: AttentiveSiteRules;
  settings: AttentiveSettings;
  visitor: Visitor;
}
export interface ShowOptions {
  email?: string | undefined;
  hidden?: boolean;
  /** Ignore the rules that can block or delay a creative. */
  unconditional: boolean;
}
const fatigueName = "__attentive_vf";

type Step = (
  message: CreativeMessage,
  rules: AttentiveSiteRules,
  port?: MessagePort
) => Promise<void> | void;
const actions = new Set<string>([
  "CLOSE",
  "DETECT_EXIT_INTENT",
  "EMAIL_LEAD",
  "EXPAND",
  "IMPRESSION",
  "LEAD",
  "OPEN",
  "RESIZE_FRAME",
  "SET_COOKIE",
  "SHRINK",
]);
const isAction = (action: string): action is CreativeAction =>
  actions.has(action);

const ownHost = /(?:^|\.)(?:attentivemobile\.com|attn\.tv)$/u;
/** The frame can move between Attentive's own hosts, but not to another site. */
const isTrusted = (origin: string, { contentUrl }: AttentiveCreative) => {
  if (origin === new URL(contentUrl, location.href).origin) {
    return true;
  }
  if (!URL.canParse(origin)) {
    return false;
  }
  const { hostname, protocol } = new URL(origin);
  return protocol === "https:" && ownHost.test(hostname);
};

/** One place for a creative. Marketing and live chat each have their own. */
export class CreativeSlot {
  private readonly category: CreativeCategory;
  private readonly options: ControllerOptions;
  private email: string | undefined;
  private frame: CreativeFrame | undefined;
  private drawn:
    | { creative: AttentiveCreative; remove?: () => void }
    | undefined;

  private readonly steps: Record<CreativeAction, Step> = {
    CLOSE: (message, rules) => {
      this.frame?.close();
      if (this.drawn) {
        this.hide();
      }
      void rules.CUSTOM_CLOSE_EVENTS?.(message);
      if (message.shouldSetViewFatigueCookie && !readCookie(fatigueName)) {
        this.options.cookies.set(fatigueName, "true", inSeconds(86_400));
      }
    },
    DETECT_EXIT_INTENT: (message) => this.frame?.detectExit(message),
    EMAIL_LEAD: (message, rules) => {
      void rules.CUSTOM_EMAIL_LEAD_EVENTS?.(message);
      shareEmail(this.options.settings, message);
    },
    EXPAND: (message, rules) => rules.CUSTOM_EXPAND_EVENTS?.(message),
    IMPRESSION: (message, rules) => {
      void rules.CUSTOM_IMPRESSION_EVENTS?.(message);
      this.forwardEmail(message);
    },
    LEAD: async (message, rules, port) => {
      await rules.CUSTOM_LEAD_EVENTS?.(message);
      sharePhone(this.options.settings, message);
      port?.postMessage("custom logic completed");
    },
    OPEN: (message, rules) => {
      void rules.CUSTOM_OPEN_EVENTS?.(message);
      this.frame?.open(message);
    },
    RESIZE_FRAME: (message) => this.frame?.resize(message),
    SET_COOKIE: writeRequested,
    SHRINK: (message, rules) => {
      this.frame?.shrink();
      void rules.CUSTOM_SHRINK_EVENTS?.(message);
    },
  };

  constructor(category: CreativeCategory, options: ControllerOptions) {
    this.category = category;
    this.options = options;
  }

  get hidden() {
    return this.frame?.hidden ?? false;
  }

  show(
    creative: AttentiveCreative,
    { email, hidden = false, unconditional }: ShowOptions
  ) {
    const { cookies, network, rules, settings } = this.options;
    if (email !== undefined) {
      this.email = email;
    }
    if (unconditional) {
      this.draw(creative, hidden);
      return;
    }
    const decide = async () => {
      const display = await decideDisplay(
        rules,
        settings,
        cookies,
        () => this.hidden,
        network.signal
      );
      if (display !== "no" && !network.signal.aborted) {
        this.draw(creative, hidden || display === "hidden");
      }
    };
    const start = () => {
      void quietly(decide());
    };
    if (rules.SHOULD_DELAY_OVERLAY_CUSTOM) {
      rules.SHOULD_DELAY_OVERLAY_CUSTOM(start);
    } else {
      start();
    }
  }

  hide() {
    this.frame?.hide();
    this.drawn?.remove?.();
    this.drawn = undefined;
  }

  /** Accept messages only from the window and the site of this creative. */
  listen(event: MessageEvent) {
    const { frame } = this;
    if (
      frame?.creative &&
      event.source === frame.frame.contentWindow &&
      isTrusted(event.origin, frame.creative)
    ) {
      const message = readMessage(event.data);
      if (message && String(message.creativeId) === frame.creative.creativeId) {
        frame.site = event.origin;
        void quietly(this.react(message, event.ports[0]));
      }
    }
  }

  private draw(creative: AttentiveCreative, hidden: boolean) {
    const { cookies, display, network, rules, settings } = this.options;
    if ("render" in display) {
      if (hidden) {
        return;
      }
      this.hide();
      const report: CreativeControls["report"] = (message) => {
        const { creativeId } = creative;
        void quietly(this.react({ ...message, creativeId }));
      };
      const remove = display.render(creative, {
        overlayData: () => overlayData(settings),
        report,
      });
      this.drawn = { creative, ...(remove && { remove }) };
      return;
    }
    this.frame ??= new CreativeFrame({
      category: this.category,
      cookies,
      rules,
      settings,
      signal: network.signal,
    });
    this.frame.show(creative, hidden);
  }

  private async react(message: CreativeMessage, port?: MessagePort) {
    const { network, rules } = this.options;
    if (network.signal.aborted) {
      return;
    }
    shareStep(message);
    const { action } = message;
    if (isAction(action)) {
      // The account's callbacks follow the marketing creative only.
      const own = this.category === "marketing" ? rules : {};
      await this.steps[action](message, own, port);
    }
  }

  /** Tell Attentive who saw the creative, for an address given to trigger(). */
  private forwardEmail({ creativeId, pageType }: CreativeMessage) {
    const { email } = this;
    if (!email) {
      return;
    }
    const { domain, network, visitor } = this.options;
    const ids = vendorIds();
    const query = new URLSearchParams({
      a: "CLICK",
      e: email,
      id: visitor.getId(),
      s: "1",
      ...(pageType && { pt: pageType }),
      ...(creativeId && { c: String(creativeId) }),
      ...(ids && { cui: JSON.stringify(ids) }),
    });
    const send = async () => {
      await fetch(`https://${domain}/track?${query}`, {
        mode: "no-cors",
        signal: network.signal,
      });
    };
    void network.track(quietly(send()));
  }
}
