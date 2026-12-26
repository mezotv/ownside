import type {
  Config,
  InitOptions,
  PostHogOptions,
  RageclickOptions,
  SessionRecordingOptions,
} from "./options.js";

export const libraryVersion = "1.467.13";
export const cookielessId = "$posthog_cookieless";

/** Navigation words that people click repeatedly on purpose. */
export const navigationWords = [
  "next",
  "previous",
  "prev",
  ">",
  "<",
  "→",
  "←",
  "›",
  "‹",
  "»",
  "«",
  "▶",
  "◀",
  "❯",
  "❮",
];
export const stepperWords = [...navigationWords, "+", "-", "−", "–"];

const sharedHosts = new Set(["herokuapp.com", "vercel.app", "netlify.app"]);
const sharesCookies = (hostname: string) =>
  !sharedHosts.has(hostname.split(".").slice(-2).join("."));

const rageclickDefault = (since: string): Config["rageclick"] => {
  if (since >= "2026-05-30") {
    return { content_ignorelist: stepperWords, ignore_text_selection: true };
  }
  return since < "2025-11-30" || { content_ignorelist: true };
};

const recordingDefaults = (since: string) => {
  const recording: SessionRecordingOptions = {};
  if (since === "unset") {
    return recording;
  }
  if (since >= "2025-11-30") {
    recording.strictMinimumDuration = true;
  }
  if (since >= "2026-05-30") {
    recording.canvasCapture = { resolutionScale: 0.6 };
  }
  if (since >= "2026-06-25") {
    recording.streamNetworkBody = true;
  }
  if (since >= "2026-08-30") {
    recording.captureJsonLd = true;
  }
  return recording;
};

/**
 * PostHog compares dated defaults as text. A missing value selects the oldest
 * behavior, while the literal "unset" and "latest" sort after every date.
 */
export const defaultConfig = (
  defaults?: PostHogOptions["defaults"],
  page: Pick<Location, "hostname" | "protocol"> = location
): Config => {
  const since = defaults ?? "";
  const config: Config = {
    advanced_disable_feature_flags: false,
    advanced_disable_feature_flags_on_first_load: false,
    advanced_disable_flags: false,
    advanced_enable_surveys: false,
    advanced_feature_flags_dedup_per_session: false,
    advanced_only_evaluate_survey_feature_flags: false,
    api_host: "https://us.i.posthog.com",
    asset_host: null,
    autocapture: true,
    bootstrap: {},
    capture_pageleave: "if_capture_pageview",
    capture_pageview: since < "2025-05-24" || "history_change",
    consent_persistence_name: null,
    cookieWinsOnConflict: since >= "2026-08-29" && since !== "unset",
    cookie_expiration: 365,
    cookie_persisted_properties: [],
    cross_subdomain_cookie: sharesCookies(page.hostname),
    custom_blocked_useragents: [],
    custom_campaign_params: [],
    custom_personal_data_properties: [],
    debug: false,
    defaults: defaults ?? "unset",
    detect_google_search_app: since >= "2026-05-30",
    disableDeviceModel: false,
    disable_capture_url_hashes: since >= "2026-06-25",
    disable_compression: false,
    disable_conversations: false,
    disable_persistence: false,
    disable_product_tours: false,
    disable_session_recording: false,
    disable_surveys: false,
    disable_surveys_automatic_display: false,
    disable_web_experiments: true,
    error_tracking: {},
    feature_flag_request_max_retries: 1,
    feature_flag_request_timeout_ms: 3000,
    flags_api_host: null,
    get_device_id: (id) => id,
    mask_all_element_attributes: false,
    mask_all_text: false,
    mask_personal_data_properties: false,
    name: "posthog",
    on_request_error: () => {
      // The page can supply a handler.
    },
    opt_in_site_apps: false,
    opt_out_capturing_by_default: false,
    opt_out_capturing_cookie_prefix: null,
    opt_out_capturing_persistence_type: "localStorage",
    opt_out_persistence_by_default: false,
    persistence: "localStorage+cookie",
    persistence_name: "",
    persistence_save_debounce_ms: since >= "2026-05-30" ? 250 : 0,
    person_profiles: "identified_only",
    properties_string_max_length: 65_535,
    property_denylist: [],
    rageclick: rageclickDefault(since),
    request_batching: true,
    request_headers: {},
    request_queue_config: { flush_interval_ms: 3000 },
    respect_dnt: false,
    reuseAnonymousId: false,
    sanitize_properties: null,
    save_campaign_params: true,
    save_referrer: true,
    secure_cookie: page.protocol === "https:",
    session_idle_timeout_seconds: 1800,
    session_recording: recordingDefaults(since),
    split_storage: since >= "2026-05-30",
    surveys_request_timeout_ms: 10_000,
    token: "",
    ui_host: null,
  };
  if (since >= "2026-01-30") {
    config.internal_or_test_user_hostname = /^(?:localhost|127\.0\.0\.1)$/u;
  }
  return config;
};

const isObject = (
  value: Config["rageclick"] | undefined
): value is RageclickOptions => value === Object(value);

type Partially<Target> = { [Key in keyof Target]?: Target[Key] | undefined };

/** Copy only the options that have a value, so undefined never erases a default. */
const assignDefined = <Target extends object>(
  target: Target,
  ...sources: Partially<Target>[]
) => {
  for (const source of sources) {
    const defined = Object.entries(source).filter(
      ([, value]) => value !== undefined
    );
    Object.assign(target, Object.fromEntries(defined));
  }
  return target;
};

/** Translate older option names. A current name wins over its older form. */
const modernize = (options: InitOptions): PostHogOptions => {
  const {
    __preview_cookie_wins_on_conflict: cookieWins,
    __preview_disable_beacon: disableBeacon,
    advanced_disable_decide: disableDecide,
    cookie_name: cookieName,
    disable_cookie: disableCookie,
    evaluation_environments: environments,
    process_person: profiles,
    property_blacklist: blacklist,
    store_google: campaigns,
    verbose,
    xhr_headers: headers,
    ...current
  } = options;
  const older: Partially<PostHogOptions> = {
    advanced_disable_flags: disableDecide,
    cookieWinsOnConflict: cookieWins,
    debug: verbose,
    disable_beacon: disableBeacon,
    disable_persistence: disableCookie,
    evaluation_contexts: environments,
    persistence_name: cookieName,
    person_profiles: profiles,
    request_headers: headers,
    save_campaign_params: campaigns,
  };
  const denied = [...(blacklist ?? []), ...(current.property_denylist ?? [])];
  const result = assignDefined<PostHogOptions>({}, older, current);
  if (blacklist) {
    result.property_denylist = denied;
  }
  return result;
};

const combine = (base: RageclickOptions, given: RageclickOptions) => ({
  ...base,
  ...given,
});

export const createConfig = (token: string, options: InitOptions): Config => {
  const base = defaultConfig(options.defaults);
  const given = modernize(options);
  const config = assignDefined({ ...base }, given);
  config.token = token;
  if (isObject(base.rageclick) && isObject(given.rageclick)) {
    config.rageclick = combine(base.rageclick, given.rageclick);
  }
  const { identity_distinct_id: id } = config;
  if (id && !config.bootstrap.distinctID) {
    config.bootstrap = {
      ...config.bootstrap,
      distinctID: id,
      isIdentifiedID: true,
    };
  }
  config.session_recording = {
    ...base.session_recording,
    ...given.session_recording,
  };
  return config;
};

/** Forget who the page's server said the visitor is. */
export const forgetProof = (config: Config) => {
  delete config.identity_claims;
  delete config.identity_distinct_id;
  delete config.identity_hash;
};

export const updateConfig = (config: Config, options: InitOptions) =>
  assignDefined(config, modernize(options));
