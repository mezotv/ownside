/** Stored names. PostHog's own script reads the same names, so they must not change. */
export const stored = {
  alias: "__alias",
  cookieless: "$cookieless_mode",
  deviceId: "$device_id",
  deviceModel: "$device_model",
  distinctId: "distinct_id",
  earlyAccess: "$early_access_features",
  exceptionsEnabled: "$exception_capture_enabled_server_side",
  facebookBrowser: "$fbp_persistence",
  facebookClick: "$fbc_persistence",
  flagCalls: "$flag_call_reported",
  flagCallsSession: "$flag_call_reported_session_id",
  flagDetails: "$feature_flag_details",
  flagErrors: "$feature_flag_errors",
  flagEvaluatedAt: "$feature_flag_evaluated_at",
  flagOverrides: "$override_feature_flags",
  flagPayloadOverrides: "$override_feature_flag_payloads",
  flagPayloads: "$feature_flag_payloads",
  flagRequestId: "$feature_flag_request_id",
  flagValues: "$enabled_feature_flags",
  flagsActive: "$active_feature_flags",
  flagsMinimal: "$minimal_flag_called_events",
  groupProperties: "$stored_group_properties",
  groups: "$groups",
  initialPerson: "$initial_person_info",
  personProcessing: "$epp",
  personProperties: "$stored_person_properties",
  rateLimit: "$capture_rate_limit",
  replayConfig: "$session_recording_remote_config",
  replaySize: "$sess_rec_flush_size",
  sampleRate: "$replay_sample_rate",
  sampled: "$session_is_sampled",
  sessionId: "$sesid",
  sessionProps: "$client_session_props",
  surveys: "$surveys",
  surveysLoadedAt: "$surveys_loaded_at",
  timers: "__timers",
  userState: "$user_state",
} as const;

const flagGroup = [
  stored.flagValues,
  stored.flagsActive,
  stored.flagDetails,
  stored.flagPayloads,
  stored.flagsMinimal,
  stored.flagRequestId,
  stored.flagEvaluatedAt,
] as const;
const surveyGroup = [stored.surveys, stored.surveysLoadedAt] as const;

export type StorageGroup = "flags" | "surveys";
export const storageGroups: Record<StorageGroup, readonly string[]> = {
  flags: flagGroup,
  surveys: surveyGroup,
};

/** Flag state that no longer applies after the visitor changes. */
export const identityBound = [
  stored.personProperties,
  stored.flagsActive,
  stored.flagValues,
  stored.flagDetails,
  stored.flagPayloads,
  stored.flagRequestId,
  stored.flagEvaluatedAt,
  stored.flagErrors,
  stored.flagCalls,
] as const;

/** Properties that a cookie shares between subdomains. */
export const cookieProperties = [
  stored.deviceId,
  stored.distinctId,
  stored.sessionId,
  stored.sampled,
  stored.personProcessing,
  stored.initialPerson,
  stored.facebookClick,
  stored.userState,
] as const;

const hidden = new Set<string>([
  "$people_distinct_id",
  "__cmpns",
  stored.alias,
  stored.timers,
  stored.facebookBrowser,
  stored.facebookClick,
  "$heatmaps_enabled_server_side",
  "$heatmaps_url_allowlist",
  "$logs_capture_enabled_server_side",
  "$error_tracking_suppression_rules",
  "$product_tours_enabled_server_side",
  stored.replayConfig,
  "$session_recording_enabled_server_side",
  stored.sessionId,
  "$sess_rec_flush_size",
  stored.earlyAccess,
  stored.flagOverrides,
  stored.flagPayloadOverrides,
  stored.personProperties,
  stored.groupProperties,
  "$surveys_activated_session",
  "$surveys_activated_timestamps",
  "ph_product_tours",
  "$product_tours_activated",
  "$product_tours_activated_session",
  stored.flagCalls,
  stored.flagCallsSession,
  stored.flagErrors,
  stored.userState,
  stored.sessionProps,
  stored.rateLimit,
  "$initial_campaign_params",
  "$initial_referrer_info",
  stored.initialPerson,
  stored.personProcessing,
  "$sdk_debug_recording_script_not_loaded",
  "$sdk_debug_replay_event_trigger_status",
  "$sdk_debug_replay_linked_flag_trigger_status",
  "$sdk_debug_replay_matched_recording_trigger_groups",
  "$sdk_debug_replay_pending_trigger_conditions",
  "$sdk_debug_replay_remote_trigger_matching_config",
  "$sdk_debug_replay_stale_config",
  "$sdk_debug_replay_trigger_groups_count",
  "$sdk_debug_replay_url_trigger_status",
  ...flagGroup,
  ...surveyGroup,
]);
const hiddenPrefix =
  /^\$posthog_sr_group_(?:event_trigger|sampling|url_trigger)_/u;

/** Internal state stays in storage and never becomes an event property. */
export const isInternal = (name: string) =>
  hidden.has(name) || hiddenPrefix.test(name);
