import type { Value } from "@ownside/core/values";

import {
  choiceFields,
  containerOf,
  endpointOf,
  facts,
  isDeliverable,
  requestFields,
  signalsOf,
} from "./analytics-request.js";
import type { PropertySettings } from "./analytics-request.js";
import { isLanding } from "./arrival.js";
import { batching } from "./batch.js";
import type { Entry } from "./batch.js";
import { readArrival } from "./clicks.js";
import type { ConsentState } from "./consent.js";
import type { Context, Destination } from "./context.js";
import { cookieValues } from "./cookies.js";
import type { Query } from "./encoding.js";
import { engagement as measureEngagement } from "./engagement.js";
import { applyRules } from "./event-rules.js";
import { valueOf } from "./event.js";
import type { TagEvent } from "./event.js";
import { describeHit } from "./hit.js";
import { identity } from "./identity.js";
import type { Visit } from "./identity.js";
import { hostOf, linkerSettings, relatedHosts } from "./linker-settings.js";
import { measure } from "./measurement.js";
import { optedOut } from "./opt-out.js";
import { rateLimit } from "./rate-limit.js";
import { redactor } from "./redaction.js";
import { serverFrame } from "./server-container.js";
import { joinVisitor } from "./signals.js";
import { usageOf } from "./usage.js";
import { certainUser, encodeUser } from "./user-data.js";
import type { MatchedUser } from "./user-data.js";
import { knownUser } from "./user-match.js";
import { textOfValue } from "./values.js";

const engagedMinimum = 1000;
/** Seconds before the advertising audience request may repeat. */
const joinDelay = 60;

/** Google Analytics 4 and Merchant Center properties. */
export const analytics = (
  context: Context,
  settings: PropertySettings
): Destination => {
  const { consent, linker, signal, transport } = context;
  const { property } = settings;
  const merchant = property.startsWith("MC-");
  const stitches = settings.stitchVisitors === true && !merchant;
  const engagement = measureEngagement(signal);
  const batch = batching(signal, transport, context.cleanAddress);
  const allow = rateLimit();
  const redact = redactor(settings.redaction ?? {});
  const userProperties = new Map<string, string>();
  /** Hits that wait for hashes: how to send each one now, and how to cancel it. */
  const matching = new Map<() => void, () => void>();
  const visitors = identity(context, engagement, {
    enhanced: (event) => stitches || containerOf(event) !== "",
    property,
    sessionMinutes: settings.sessionMinutes ?? 30,
    stitches,
  });
  const landing = isLanding(readArrival(), linker.incoming()._up !== undefined);
  let configured = false;
  let consentChanged = false;
  let framed = false;
  let latest: TagEvent | undefined;
  let linked = false;
  let referrer: string | undefined;

  const permitted = () => consent.allowed("analytics_storage");
  const refused = () => optedOut(property);
  /** Connect the domains of the site, and visitors without cookies. */
  const link = (event: TagEvent) => {
    const { accepts, domains, forms, fragment } = linkerSettings(
      event,
      settings.linkedDomains
    );
    if (accepts && !refused()) {
      linked = visitors.accept(event);
    }
    if (domains.length > 0) {
      linker.add({
        domains,
        forms,
        placement: fragment ? "fragment" : "query",
        values: () =>
          permitted() && !refused()
            ? { ...visitors.decoration(), _fplc: cookieValues("FPLC")[0] }
            : {},
      });
    }
    if (valueOf(event, "url_passthrough") === true) {
      linker.add({
        domains: [location.hostname],
        forms: true,
        placement: "query",
        sameHost: true,
        values: () =>
          permitted() || refused()
            ? {}
            : { _up: "1", ...visitors.decoration() },
      });
      if (
        !permitted() &&
        !refused() &&
        linker.incoming()._up === "1" &&
        relatedHosts(hostOf(document.referrer), location.hostname)
      ) {
        visitors.accept(event);
      }
    }
  };

  const matchFor = async (
    event: TagEvent
  ): Promise<
    (Partial<MatchedUser> & Pick<MatchedUser, "mode">) | undefined
  > => {
    const user =
      settings.userData &&
      consent.allowed("ad_user_data") &&
      knownUser(context, event, settings.userData);
    if (!user) {
      return;
    }
    // Analytics takes no phone numbers and addresses from the page itself.
    const known = certainUser(user);
    return known.details.length > 0
      ? await encodeUser(known)
      : { mode: known.mode };
  };

  const join = (event: TagEvent, visit: Visit, query: Query) => {
    const { active } = signalsOf(context, settings, event);
    // The countdown runs on every hit, also when nothing is shared.
    const audiences = visit.session.joinTimer === 0 || consentChanged;
    consentChanged = false;
    if (audiences) {
      visit.session.joinTimer = joinDelay;
    }
    if (
      !active ||
      merchant ||
      containerOf(event) ||
      !consent.allowed("ad_storage", "ad_user_data", "analytics_storage")
    ) {
      return false;
    }
    const statistics =
      visit.sessionStart || event.fields.ga_temp_client_id !== undefined;
    if (audiences) {
      query._gaz = "1";
    }
    joinVisitor(context, query, { audiences, statistics });
    return audiences || statistics;
  };

  const isKey = (name: string) =>
    settings.keyEvents?.includes(name) ? "2" : "1";
  const flagsOf = (event: TagEvent, visit: Visit): Query => {
    const requested =
      event.container === undefined &&
      (event.origin === "page" ||
        (event.origin === "config" && !event.managed));
    return {
      _c: isKey(event.name) === "2" ? "1" : undefined,
      _ee: requested ? "1" : undefined,
      _fv: visit.firstVisit ? isKey("first_visit") : undefined,
      _nsi: visit.newVisitor ? "1" : undefined,
      _ss: visit.sessionStart ? isKey("session_start") : undefined,
    };
  };
  const deliver = (event: TagEvent, entry: Entry, immediate: boolean) => {
    const add = (match: Query = {}) =>
      batch.add(
        { ...entry, request: { ...entry.request, ...match } },
        immediate || match.em !== undefined
      );
    const search =
      settings.userData?.events?.includes(event.name) && matchFor(event);
    if (!search) {
      add();
      return;
    }
    let waiting = true;
    const finish = (match?: Query) => {
      if (waiting && !signal.aborted) {
        waiting = false;
        add(match);
      }
    };
    // A page that closes does not wait for the hashes.
    const give = () => finish();
    matching.set(give, () => {
      waiting = false;
    });
    void (async () => {
      try {
        const found = await search;
        // The visitor may have answered while the hashes were made.
        const shared = consent.allowed("ad_user_data") ? found : undefined;
        finish(
          shared && { ec_mode: shared.mode, em: shared.em, emd: shared.emd }
        );
      } catch {
        finish();
      } finally {
        matching.delete(give);
      }
    })();
  };

  const send = (event: TagEvent, known: Set<number>) => {
    if (!isDeliverable(event)) {
      return;
    }
    // Reading the time first gives it to the session in which it was spent.
    const engaged = engagement.recent;
    const visit = visitors.visit(event);
    const clean = (value: Value) => redact(value, (flag) => known.add(flag));
    const { active } = signalsOf(context, settings, event);
    const entry = describeHit({
      engaged: visit.sessionStart ? 0 : engaged,
      event,
      flags: flagsOf(event, visit),
      redact: clean,
      request: {},
      session: {
        sct: `${visit.session.number}`,
        seg: visit.session.engaged ? "1" : "0",
        sid: visit.session.id,
      },
      url: endpointOf(context, settings, event, active),
      userProperties,
    });
    entry.page._tu = usageOf(event);
    const own = entry.request;
    entry.request = requestFields(context, {
      event,
      known,
      landing,
      linked,
      settings,
      visit,
    });
    Object.assign(entry.request, own);
    const joined = join(event, visit, entry.request);
    visitors.save(event);
    engagement.lap();
    const container = containerOf(event);
    if (container && !framed) {
      framed = true;
      if (consent.allowed("analytics_storage")) {
        // An empty sandbox keeps the request and runs nothing that comes back.
        transport.frame(serverFrame(container), { sandbox: "" });
      }
    }
    entry.container = container !== "";
    entry.consent = () => choiceFields(context, event);
    latest = event;
    deliver(
      event,
      entry,
      joined ||
        visit.sessionStart ||
        visit.firstVisit ||
        entry.event._c !== undefined
    );
  };

  /** Apply the event rules of the property, then send the event and its copies. */
  const process = (source: TagEvent, known: Set<number>) => {
    const { created, event, modified } = applyRules(source, settings);
    if (modified) {
      known.add(facts.modified);
    }
    if (created.length > 0) {
      known.add(facts.source);
    }
    send(event, known);
    for (const copy of created) {
      send(copy, new Set());
    }
  };
  /** With history measurement, events keep the referrer of the latest page view. */
  const withReferrer = (event: TagEvent): TagEvent => {
    if (!settings.enhancedMeasurement?.history) {
      return event;
    }
    if (event.name === "page_view") {
      const given = valueOf(event, "page_referrer");
      referrer = given === undefined ? event.page.referrer : textOfValue(given);
    }
    return referrer === undefined
      ? event
      : { ...event, page: { ...event.page, referrer } };
  };
  const accept = (event: TagEvent) => {
    const known = new Set(event.usage);
    if (event.origin === "automatic" && !configured) {
      known.add(facts.early);
    }
    const limits = refused() ? undefined : (event.limits ?? allow());
    if (limits?.daily) {
      known.add(facts.dailyLimit);
    }
    if (limits?.burst) {
      known.add(facts.burstLimit);
    }
    if (limits) {
      process(withReferrer(event), known);
    }
  };
  const configure = (event: TagEvent) => {
    link(event);
    measure(signal, settings, (name, fields) =>
      context.dispatch(property, { fields, name, origin: "automatic" })
    );
    configured = true;
    if (valueOf(event, "send_page_view") === false) {
      latest ??= event;
    } else {
      accept({ ...event, name: "page_view" });
    }
  };

  consent.subscribe((before: ConsentState) => {
    consentChanged = true;
    const changed = (name: keyof ConsentState) =>
      consent.stateOf(name) !== false && before[name] === false;
    const stores = changed("analytics_storage");
    if (
      before.analytics_storage !== false &&
      !consent.allowed("analytics_storage")
    ) {
      visitors.forget();
      // The hits that still wait carry the visitor ID.
      if (batch.drop() || matching.size > 0) {
        // These hits may have been the only ones with a property.
        userProperties.clear();
      }
      for (const cancel of matching.values()) {
        cancel();
      }
      return;
    }
    if (!latest || refused()) {
      return;
    }
    const granted = changed("ad_user_data");
    const { enhancedId, visitorId } = stores
      ? visitors.persist()
      : { enhancedId: undefined, visitorId: undefined };
    if (stores || granted) {
      context.dispatch(property, {
        fields: { ga_temp_client_id: visitorId, ga_temp_ecid: enhancedId },
        granted,
        name: "user_engagement",
        origin: "engagement",
      });
    }
  });

  return {
    admit: allow,
    flush() {
      for (const finish of matching.keys()) {
        finish();
      }
      batch.flush();
    },
    handle(event, done) {
      if (event.name === "gtag.config") {
        configure(event);
      } else {
        accept(event);
      }
      done();
    },
    leave() {
      if (engagement.recent >= engagedMinimum) {
        context.dispatch(property, {
          fields: {},
          name: "user_engagement",
          origin: "engagement",
        });
      }
    },
    read(name) {
      const { session } = visitors;
      const known = new Map<string, Value>([
        ["client_id", visitors.id],
        ["session_id", session?.id],
        ["session_number", session?.number],
      ]);
      return known.has(name)
        ? known.get(name)
        : latest && valueOf(latest, name);
    },
    restore() {
      batch.restart();
      visitors.suspend();
    },
  };
};
