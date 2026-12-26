import { element } from "@ownside/widget/dom";
import type { Scope } from "@ownside/widget/scope";

import type { Scenario } from "./scenario.js";
import type { State } from "./state.js";

const help = "https://support.wisepops.com/en/articles/";
const frequency = "9902047-popup-frequency-settings";
const channels = "9902017-target-by-traffic-channel-source-or-utm-parameters";
/** The title of a targeting rule, and its help article where there is one. */
type Rule = readonly [title: string, article?: string];
const rules = new Map<string, Rule>(
  Object.entries<Rule>({
    abTestAttributionFromScenario: ["A/B traffic attribution"],
    backInStockGate: ["Block > Back in stock (out-of-stock product page)"],
    browserRuleFromScenario: ["Audience > Browser"],
    customPropertyRuleFromScenario: [
      "Advanced > Custom properties",
      "9902064-target-by-custom-properties",
    ],
    deviceRuleFromScenario: ["Audience > Device"],
    discountCodeSuspendedFromScenario: ["Unique coupon codes available"],
    dismissedRuleFromScenario: ["Block > Dismiss"],
    externalSegmentsRuleFromScenario: [
      "Audience > Klaviyo segments",
      "9902081-how-to-target-klaviyo-segments-in-wisepops",
    ],
    frequencyShowAgainRuleFromScenario: ["Frequency > Show again", frequency],
    frequencyStopShowingAfterActionRuleFromScenario: [
      "Frequency > Stop showing",
      frequency,
    ],
    frequencyStopShowingRecurrenceRuleFromScenario: [
      "Frequency > Stop showing",
      frequency,
    ],
    historyUrlRuleFromScenario: [
      "Audience > History URL",
      "9898443-how-to-target-or-exclude-visitors-who-have-seen-a-specific-url",
    ],
    languageRuleFromScenario: [
      "Audience > Language",
      "9902038-targeting-campaigns-to-a-specific-language",
    ],
    locationRuleFromScenario: ["Audience > Location", "9902024-geo-targeting"],
    otherCampaignsRuleFromScenario: ["Audience > Behavior"],
    pushOptinRuleFromScenario: [
      "Block > Web push opt-in (visitor can still be prompted)",
      "https://support.wisepops.com/article/j1xao8u7l6-how-to-create-push-notifications",
    ],
    scheduleRuleFromScenario: [
      "Schedule",
      "9901721-scheduling-your-popup-campaigns",
    ],
    timingRuleFromScenario: [
      "Trigger > Delay",
      "9901898-adding-a-delay-to-your-popup",
    ],
    trafficChannelRuleFromScenario: [
      "Audience > Traffic channel",
      `${channels}#h_650f9bb78c`,
    ],
    trafficSourceRuleFromScenario: [
      "Audience > Traffic source",
      `${channels}#h_dae0104ae0`,
    ],
    trafficUTMRuleFromScenario: [
      "Audience > Traffic UTM",
      `${channels}#h_1cc7e2c530`,
    ],
    triggerRuleFromScenario: [
      "Trigger",
      "https://support.wisepops.com/en/collections/10461028-popup-triggers",
    ],
    urlRuleFromScenario: [
      "Pages > URL",
      "9901904-target-or-exclude-a-specific-url-domain-or-group-of-urls",
    ],
    visitorFrequencyRuleFromScenario: [
      "Audience > Frequency",
      "9902009-targeting-new-vs-returning-visitors",
    ],
  })
);
const styles = `
  :host { all: initial; }
  .popup {
    position: fixed; right: 20px; bottom: 20px; z-index: 999999999; max-width: 600px;
    padding: 12px 16px; border: 2px solid gold; border-radius: 8px;
    background: #333; color: #fff; font: 14px Arial, sans-serif; text-align: center;
    opacity: 0; transition: opacity 300ms;
  }
  .popup.show { opacity: 1; }
  a { color: inherit; }
  h2, h3, p { margin: 4px 0; }
  .button-container { display: flex; justify-content: space-between; gap: 12px; }
  button { padding: 8px 16px; border: 0; background: #555; color: #fff; cursor: pointer; }`;
const appear = 10;
const vanish = 300;

const failedRules = ({ match }: Scenario) =>
  (match.diag ?? []).flatMap(({ name, result }) => {
    const [title, article] = rules.get(name) ?? [];
    if (result || match.result || !title) {
      return [];
    }
    const href = article && URL.parse(article, help)?.href;
    return [
      element(
        "p",
        {},
        "- ",
        href ? element("a", { href, target: "_blank" }, title) : title,
        " is not met ❌"
      ),
    ];
  });

/** Explain on the page why a campaign appears or does not appear. */
export const createDebugPanel = (scope: Scope, { session }: State) => ({
  show(scenario: Scenario) {
    if (!scenario.match.diag) {
      return;
    }
    const { id, match, triggers } = scenario;
    const close = element("button", { id: "close" }, "Close");
    const stop = element("button", { id: "stopDebug" }, "Stop Debugging");
    const panel = element(
      "div",
      { class: "popup" },
      element("h2", {}, "Wisepops Debug Mode"),
      element(
        "h3",
        {},
        `Campaign #${id} ${match.result ? "displays ✅" : "does not display ❌"}`
      ),
      element(
        "h3",
        {},
        match.result
          ? `Triggers: ${triggers.map(({ type }) => type).join(", ")}`
          : ""
      ),
      ...failedRules(scenario),
      element("div", { class: "button-container" }, close, stop)
    );
    const host = element("div");
    host.style.display = "block";
    const style = document.createElement("style");
    style.textContent = styles;
    host.attachShadow({ mode: "open" }).append(style, panel);
    document.body.append(host);
    const remove = scope.add(() => host.remove());
    scope.timeout(() => panel.classList.add("show"), appear);
    const hide = () => {
      panel.classList.remove("show");
      scope.timeout(remove, vanish);
    };
    close.addEventListener("click", hide);
    stop.addEventListener("click", () => {
      hide();
      session.setDebugToken(null);
    });
    return { close: hide, element: host };
  },
});
export type DebugPanel = ReturnType<typeof createDebugPanel>;
