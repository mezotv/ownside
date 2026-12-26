import { quietly } from "@ownside/core/async";

import {
  countView,
  fetchCreatives,
  keepCampaign,
  linkParameter,
} from "./creative-api.js";
import type { AttentiveCreative, CreativeRequest } from "./creative-api.js";
import { marks } from "./creative-frame.js";
import { applyCookieRules } from "./creative-rules.js";
import { CreativeSlot } from "./creative-slot.js";
import type { ControllerOptions, ShowOptions } from "./creative-slot.js";
import { leadingNumber } from "./page-values.js";

export interface TriggerOptions {
  anonymousId?: string;
  creativeId?: number | string;
  /** Reported to Attentive when the creative appears. */
  email?: string;
  /** Custom filter for the display rules of the account. */
  filter?: string;
  /** Load the creative without showing it. */
  hidden?: boolean;
}

interface AppPage extends Window {
  attn_mobile_app?: boolean;
}

/** Choose, fetch and show the creatives of an account. */
export class CreativeController {
  private readonly options: ControllerOptions;
  private readonly marketing: CreativeSlot;
  private readonly live: CreativeSlot;
  private last: AttentiveCreative | undefined;

  constructor(options: ControllerOptions) {
    this.options = options;
    this.marketing = new CreativeSlot("marketing", options);
    this.live = new CreativeSlot("live-sms", options);
    const { cookies, network, rules } = options;
    const { signal } = network;
    window.addEventListener(
      "message",
      (event) => {
        this.marketing.listen(event);
        this.live.listen(event);
      },
      { signal }
    );
    signal.addEventListener("abort", () => this.stop(), { once: true });
    keepCampaign(cookies);
    applyCookieRules(rules, cookies);
  }

  /** Count a page view and ask for the creatives of this page. */
  show() {
    const { cookies, visitor } = this.options;
    countView(cookies);
    this.hide();
    const linked = leadingNumber(linkParameter("attn_creative_id"));
    // SAFETY: The member is optional and only tested.
    const app = (window as AppPage).attn_mobile_app === true;
    this.load(
      {
        categories: ["marketing", "live-sms"],
        creativeId: linked || undefined,
        userId: visitor.getId(),
      },
      { unconditional: Boolean(linked) || app }
    );
  }

  hide() {
    this.marketing.hide();
  }

  trigger({
    anonymousId,
    creativeId,
    email,
    filter,
    hidden,
  }: TriggerOptions = {}) {
    this.load(
      {
        anonymousId,
        categories: ["marketing"],
        creativeId,
        filter,
        userId: this.options.visitor.getId(),
      },
      { email, hidden: Boolean(hidden), unconditional: true }
    );
  }

  private stop() {
    this.marketing.hide();
    this.live.hide();
  }

  private load(request: CreativeRequest, show: ShowOptions) {
    const { network } = this.options;
    if (network.signal.aborted) {
      return;
    }
    const run = async () => {
      performance.mark(marks.fetching);
      const { cookies, domain, rules, settings } = this.options;
      const creatives = await fetchCreatives({
        cookies,
        domain,
        request,
        rules,
        settings,
        signal: network.signal,
      });
      performance.mark(marks.fetched);
      if (network.signal.aborted) {
        return;
      }
      const marketing = creatives.find(
        ({ category }) => category === "marketing"
      );
      const live = creatives.find(({ category }) => category === "live-sms");
      const reused = settings.lt === "2" ? this.last : undefined;
      const shown = marketing ?? reused;
      if (shown) {
        this.marketing.show(shown, show);
      }
      if (live) {
        this.live.show(live, { unconditional: true });
      }
      this.last = marketing;
    };
    void network.track(quietly(run()));
  }
}
