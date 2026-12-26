import type { Host } from "./host.js";
import { pageProperties, isBot } from "./page-properties.js";
import type { PageViews } from "./page-views.js";
import { stored } from "./property-names.js";
import { isEmpty, isNumber, isRecord, merge, recordOf } from "./values.js";
import type { Properties } from "./values.js";

/** What PostHog calls the newest dated defaults. */
const latestDefaults = "2026-08-30";

const minimalFields = [
  "$feature_flag",
  "$feature_flag_response",
  "$feature_flag_has_experiment",
  "$feature_flag_id",
  "$feature_flag_version",
  "$feature_flag_reason",
  "$feature_flag_request_id",
  "$feature_flag_evaluated_at",
  "$feature_flag_error",
  "locally_evaluated",
  "$groups",
  "$process_person_profile",
  "$geoip_disable",
  "$ip",
  "$cookieless_mode",
  "$raw_user_agent",
  "$host",
  "$timezone",
  "$cookieless_extra",
  "$referring_domain",
  "utm_source",
  "utm_medium",
  "utm_campaign",
  "utm_content",
  "utm_term",
  "gad_source",
  "mc_cid",
  "gclid",
  "gclsrc",
  "dclid",
  "gbraid",
  "wbraid",
  "fbclid",
  "msclkid",
  "twclid",
  "li_fat_id",
  "igshid",
  "ttclid",
  "rdt_cid",
  "epik",
  "qclid",
  "sccid",
  "oppref",
  "bfcid",
  "irclid",
  "_kx",
  "$session_id",
  "$window_id",
  "$lib",
  "$lib_version",
  "$device_id",
  "$is_server",
  "$release_id",
];
const browserFields = [
  "$current_url",
  "$browser",
  "$browser_version",
  "$os",
  "$os_name",
  "$os_version",
  "$device_type",
  "$viewport_width",
  "$viewport_height",
];
const requiredFields = ["token", "distinct_id", "$cookieless_mode"];

/** Shorten a flag event. Projects without experiments can ask for this. */
export const minimalProperties = (
  properties: Properties,
  extra: readonly string[] = []
) => {
  const names = [
    ...minimalFields,
    ...(properties.$is_server === true ? [] : browserFields),
    ...requiredFields,
    ...extra,
  ];
  return merge(
    ...names.map((name): Properties => ({ [name]: properties[name] }))
  );
};

export interface PropertySource extends Host {
  readonly views: PageViews;
  readonly retryCount: number;
  readonly processesPerson: boolean;
  readonly identified: boolean;
  /** Details of the page that started the session. */
  readonly sessionProperties: Properties;
  /** Properties that features add to each event. */
  dynamicProperties: () => Properties;
  /** Properties that describe the state of session replay. */
  replayProperties: (event: string) => Properties;
}
export interface EventInput {
  event: string;
  given: Properties;
  time: Date;
  id?: string;
  /** Build properties without changing timers, page views or the session. */
  passive?: boolean;
}

const viewProperties = (
  source: PropertySource,
  { event, id = "", passive, time }: EventInput
) => {
  if (event === "$pageview" && !passive) {
    return source.views.view(time, id);
  }
  return event === "$pageleave" && !passive
    ? source.views.leave(time)
    : source.views.event();
};
const contextProperties = (
  source: PropertySource,
  input: EventInput
): Properties => {
  const { config } = source;
  const { event, passive = false, time } = input;
  const context: Properties = {
    $config_defaults:
      config.defaults === "latest" ? latestDefaults : config.defaults,
    token: config.token,
  };
  if (source.consent.cookieless) {
    context[stored.cookieless] = true;
  }
  const session = source.session?.check(passive, time.getTime(), true);
  if (session) {
    context.$session_id = session.sessionId;
    context.$window_id = session.windowId;
    Object.assign(context, source.sessionProperties);
  }
  Object.assign(context, source.replayProperties(event));
  if (source.router.region === "custom") {
    context.$lib_custom_api_host = config.api_host;
  }
  Object.assign(context, viewProperties(source, input));
  if (event === "$pageview") {
    context.title = document.title;
  }
  if (config.opt_out_useragent_filter) {
    context.$browser_type = isBot(config.custom_blocked_useragents)
      ? "bot"
      : "browser";
  }
  return context;
};

/** Combine everything that an event carries. Values the caller gives win over stored ones. */
export const eventProperties = (
  source: PropertySource,
  input: EventInput
): Properties => {
  const { event, given, passive, time } = input;
  const { config, persistence, sessionStore } = source;
  if (event === "$snapshot") {
    const context: Properties = {
      ...given,
      $config_defaults:
        config.defaults === "latest" ? latestDefaults : config.defaults,
      distinct_id: source.distinctId,
      token: config.token,
    };
    return context;
  }
  const started = passive ? undefined : persistence.takeTimer(event);
  const own = merge(given, contextProperties(source, input));
  if (isNumber(started)) {
    own.$duration = Number(((time.getTime() - started) / 1000).toFixed(3));
  }
  const saved = persistence.properties();
  const visit = sessionStore.properties();
  if (isRecord(own.$groups) && !isEmpty(own.$groups)) {
    own.$groups = { ...recordOf(saved.$groups), ...own.$groups };
  }
  for (const name of ["$referrer", "$referring_domain"]) {
    if (name in saved) {
      Reflect.deleteProperty(visit, name);
    }
  }
  let properties = merge(
    pageProperties(config),
    saved,
    visit,
    source.dynamicProperties(),
    own
  );
  Reflect.deleteProperty(properties, "$sdk_debug_retry_queue_size");
  if (source.retryCount > 0) {
    properties.$sdk_debug_retry_queue_size = source.retryCount;
  }
  properties.$is_identified = source.identified;
  for (const name of config.property_denylist) {
    Reflect.deleteProperty(properties, name);
  }
  if (config.sanitize_properties) {
    properties = config.sanitize_properties(properties, event);
  }
  properties.$process_person_profile = source.processesPerson;
  if (source.processesPerson && !passive) {
    persistence.register({ [stored.personProcessing]: true });
  }
  return properties;
};
