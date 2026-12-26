import { request } from "@ownside/core/request";
import { parseFields } from "@ownside/core/values";
import type { Scope } from "@ownside/widget/scope";

import type { Campaigns } from "./campaigns.js";
import { klaviyoId } from "./klaviyo.js";
import type { Logger } from "./logger.js";
import { formType } from "./network.js";
import type { Network } from "./network.js";
import type { PageData } from "./page-data.js";
import { flatten } from "./properties.js";
import { answerIn, byPriority, isPersistent } from "./scenario.js";
import type { Scenario, ScenarioAnswer } from "./scenario.js";
import type { CampaignType } from "./session.js";
import { hostOf, service } from "./site.js";
import type { WisepopsSite } from "./site.js";
import type { State } from "./state.js";
import type { Waiting } from "./waiting.js";

type Parameters = Record<string, number | string | null | undefined>;
const internalEvent = "wisepops.internal";
const conversionBonus = 1_000_000_000;

const time = ({ c: converted, d: shown }: { c?: number; d: number }) =>
  converted ? converted + conversionBonus : shown;

interface Parts {
  campaigns: Campaigns;
  logger: Logger;
  network: Network;
  pageData: PageData;
  /** The state of web push, which campaigns can target. */
  pushState: () => string;
  scope: Scope;
  showDebug: (scenario: Scenario) => void;
  site: WisepopsSite;
  state: State;
  waiting: Waiting;
}

/** Ask the service which classic campaigns to show, and load them. */
export const createLookup = ({
  campaigns,
  logger,
  network,
  pageData,
  pushState,
  scope,
  showDebug,
  site,
  state,
  waiting,
}: Parts) => {
  const { history, pause, properties, session, visitor, visits } = state;
  let open: AbortController | undefined;
  scope.add(() => open?.abort());

  const displayHistory = () => {
    const values = new Map<string, number | null>();
    for (const id of Object.keys(history.data().popups)) {
      values.set(`d[${id}]`, history.minutesSince(id));
      if (history.isConverted(id)) {
        values.set(`c[${id}]`, 1);
      }
      values.set(`dc[${id}]`, history.popup(id)?.dc ?? 0);
      if (session.isClosed(id)) {
        values.set(`cl[${id}]`, 2);
      } else if (history.isClosed(id)) {
        values.set(`cl[${id}]`, 1);
      }
    }
    const { bars, embeds, popups } = session.data();
    for (const [name, counts] of [
      ["ds", popups],
      ["dbs", bars],
      ["des", embeds],
    ] as const) {
      for (const [id, count] of Object.entries(counts)) {
        values.set(`${name}[${id}]`, count);
      }
    }
    return Object.fromEntries(values);
  };
  const debugToken = () => {
    const token = new URLSearchParams(location.search).get("__wised");
    if (token !== null) {
      session.setDebugToken(token);
    }
    return session.data().debugToken ?? undefined;
  };
  const parameters = async (event: string | undefined) => {
    const { pageviews, ref, sticky, testIp, utm } = session.data();
    const shop = hostOf(window).Shopify;
    const flat = flatten(properties.all());
    logger.log(
      "info",
      `Resolving display scenarios for ${event ?? "pageview"}`
    );
    const values = {
      cid: site.accountId ?? "",
      date: new Date().toISOString(),
      lv: 1,
      pageviews,
      sc: String(shop?.country),
      site: site.siteId,
      sl: String(shop?.locale),
      tz: Intl.DateTimeFormat().resolvedOptions().timeZone,
      ucrn: history.data().ucrn ?? "false",
      url: location.href,
      v: visits.times().join(","),
      ...(testIp && { ip: testIp }),
      ...(ref && { src: ref }),
      ...(event && { e: event }),
      kx: klaviyoId(),
      xc: pause.campaigns() || undefined,
      ...displayHistory(),
      pp: pushState(),
      skt: Object.keys(sticky).join(","),
      sub: history.data().sub ? 1 : undefined,
    };
    const custom = new Map<string, string>();
    for (const [name, value] of Object.entries(utm)) {
      custom.set(`utm[${encodeURIComponent(name)}]`, value);
    }
    for (const [name, value] of Object.entries(flat)) {
      custom.set(`p[${encodeURIComponent(name)}]`, String(value));
    }
    const { id } = await visitor.ready();
    return {
      ...values,
      ...Object.fromEntries(custom),
      dd: debugToken(),
      vid: id,
    };
  };
  const ask = async (values: Parameters, isEvent: boolean) => {
    // A new page view replaces an unanswered one.
    if (!isEvent) {
      open?.abort();
    }
    const controller = new AbortController();
    if (!isEvent) {
      open = controller;
    }
    const body = Object.entries(values)
      .filter(([, value]) => value !== undefined)
      .map(([name, value]) => `${name}=${encodeURIComponent(String(value))}`)
      .join("&");
    const answer = request({
      body,
      headers: { ...formType, Accept: "application/json" },
      signal: controller.signal,
      url: `${service}/my-wisepop`,
    });
    const settle = async () => {
      await answer;
    };
    const [{ text }] = await Promise.all([answer, network.track(settle())]);
    return controller.signal.aborted ? undefined : parseFields(text);
  };

  /** The triggers that a display limit still allows. */
  const allowed = ({ id, sessionDisplayLimit, triggers }: Scenario) => {
    if (
      sessionDisplayLimit === undefined ||
      Object.keys(session.data().popups).length < sessionDisplayLimit
    ) {
      return triggers;
    }
    const kept = triggers.filter(isPersistent);
    logger.log(
      "info",
      `Campaign ${id}: the visit reached its display limit, ${kept.length} triggers are left`
    );
    return kept;
  };
  const place = async (scenario: Scenario, hashPath: string) => {
    campaigns.reserve(scenario);
    const click = scenario.triggers.find(({ type }) => type === "click");
    const onlyClicks = scenario.triggers.every(({ type }) => type === "click");
    const selectors = [
      ...(click?.clickAnchor && onlyClicks
        ? [`[href$="${CSS.escape(click.clickAnchor)}"]`]
        : []),
      ...(scenario.selector ? [scenario.selector] : []),
    ];
    await Promise.all(selectors.map((selector) => waiting.element(selector)));
    if (!campaigns.has(scenario.id)) {
      return;
    }
    const triggers = allowed(scenario);
    if (!triggers.length) {
      campaigns.release(scenario.id);
      return;
    }
    const ready = { ...scenario, triggers };
    pageData.setCampaign(ready.id, {
      experiment: ready.experiment,
      recommendations: ready.recommendations,
      triggers: triggers.map(({ type }) => type),
      wisebrainId: ready.wisebrainId,
    });
    await campaigns.load(ready, ready.hash ?? hashPath);
  };
  const placeAll = (scenarios: Scenario[], hashPath: string) => {
    for (const scenario of scenarios) {
      const triggers = allowed(scenario);
      const ready = { ...scenario, triggers };
      const click = triggers.find(({ type }) => type === "click");
      if (!triggers.length) {
        continue;
      }
      if (campaigns.loaded(ready.id) || !campaigns.occupied(ready)) {
        place(ready, hashPath);
      } else if (click) {
        // A click can still open a campaign whose place is taken.
        place({ ...ready, triggers: [click] }, hashPath);
      }
    }
  };
  /** Tabs that the visitor used last come first. */
  const tabOrder = (left: Scenario, right: Scenario) => {
    const [first, second] = [history.popup(left.id), history.popup(right.id)];
    if (!first || !second) {
      return 1;
    }
    return time(first) < time(second) ? 1 : -1;
  };
  const remember = (answer: ScenarioAnswer) => {
    if (answer.device !== undefined) {
      pageData.setDevice(answer.device);
    }
    if (answer.location) {
      pageData.setLocation(answer.location);
    }
    if (answer.captchaKey) {
      pageData.setCaptchaKey(answer.captchaKey);
    }
    pageData.setChannel(answer.channel);
    if (answer.ip) {
      pageData.setIp(answer.ip);
    }
  };
  const apply = (answer: ScenarioAnswer, isEvent: boolean) => {
    const diagnosed = answer.scenarios.find(({ match }) => match.diag);
    if (diagnosed) {
      showDebug(diagnosed);
    }
    const chosen = answer.scenarios.filter(({ id, match, recommendations }) => {
      const missing = Object.values(recommendations ?? {}).some(
        ({ products }) => !products.length
      );
      if (match.result && missing) {
        logger.log("warn", `Campaign ${id} has no products to recommend`);
      }
      return match.result && !missing;
    });
    logger.log("info", `Matched campaigns: ${chosen.map(({ id }) => id)}`);
    if (!isEvent) {
      document.dispatchEvent(
        new CustomEvent(internalEvent, { detail: { action: "DESTROY_POPUP" } })
      );
    }
    const isChosen = (id: string) =>
      chosen.some((scenario) => String(scenario.id) === id);
    campaigns.removeWhere(
      (id, type) =>
        !campaigns.isBusy(id) ||
        (!isChosen(id) &&
          (!isEvent || chosen.some((scenario) => scenario.type === type)))
    );
    remember(answer);
    const ofType = (type: CampaignType) =>
      chosen.filter((scenario) => scenario.type === type);
    placeAll(byPriority(ofType("bar")), answer.hashPath);
    placeAll(ofType("embed"), answer.hashPath);
    placeAll(byPriority(ofType("popup")), answer.hashPath);
    placeAll(ofType("sticky").toSorted(tabOrder), answer.hashPath);
  };
  const run = async (event: string | undefined) => {
    if (pause.has()) {
      logger.log("info", "Popups disabled for 30 days");
      return;
    }
    const values = await parameters(event);
    if (!scope.active) {
      return;
    }
    waiting.clear();
    const fields = await ask(values, event !== undefined);
    if (!fields || !scope.active) {
      return;
    }
    const answer = answerIn(fields);
    if (answer.status === "ok") {
      apply(answer, event !== undefined);
    } else if (answer.status === "error") {
      logger.log("error", answer.message ?? "An internal error occurred");
    }
  };
  return {
    /** Look for campaigns for this page view, or for a custom event. */
    resolve: (event?: string) => run(event),
  };
};
export type Lookup = ReturnType<typeof createLookup>;
