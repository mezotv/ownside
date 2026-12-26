export const sdkVersion = "11.4.0";
export const sdkName = "sentry.javascript.browser";

/** Attribute names of Sentry's semantic conventions. */
export const names = {
  conversation: "gen_ai.conversation.id",
  customName: "sentry.custom_span_name",
  domain: "url.domain",
  environment: "sentry.environment",
  exclusiveTime: "sentry.exclusive_time",
  finishReason: "sentry.idle_span_finish_reason",
  fragment: "url.fragment",
  linkType: "sentry.link.type",
  localhost: "sentry.is_localhost",
  method: "http.request.method",
  navigationId: "browser.navigation.id",
  navigationType: "browser.navigation.type",
  op: "sentry.op",
  origin: "sentry.origin",
  path: "url.path",
  previousSampleRate: "sentry.previous_trace_sample_rate",
  profileId: "sentry.profile_id",
  query: "url.query",
  release: "sentry.release",
  replayId: "sentry.replay_id",
  responseSize: "http.response.body.size",
  sampleRate: "sentry.sample_rate",
  serverAddress: "server.address",
  serverPort: "server.port",
  status: "http.response.status_code",
  url: "url.full",
  userAgent: "user_agent.original",
} as const;
/** Where the name of a segment came from: url, custom, route and so on. */
export const nameSource = "sentry.segment.name.source";
