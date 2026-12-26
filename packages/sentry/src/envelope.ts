import type { TypedAttributes, SerializedSpan } from "./attributes.js";
import { isPrimitive, inspect } from "./detail.js";
import { dsnToString } from "./dsn.js";
import type { DsnParts } from "./dsn.js";
import type {
  Attachment,
  SamplingContext,
  SdkInfo,
  SentryEvent,
} from "./events.js";
import { normalize } from "./normalize.js";
import type { Session } from "./session.js";

export interface ItemHeaders {
  type: string;
  length?: number;
  item_count?: number;
  content_type?: string | undefined;
  filename?: string;
  attachment_type?: string | undefined;
  platform?: string;
}
export interface SerializedLog {
  timestamp: number;
  level: string;
  body: string;
  trace_id?: string | undefined;
  severity_number?: number | undefined;
  attributes: TypedAttributes;
}
export interface SerializedMetric {
  timestamp: number;
  trace_id: string;
  span_id?: string | undefined;
  name: string;
  type: string;
  unit?: string | undefined;
  value: number;
  attributes: TypedAttributes;
}
interface Container {
  version: 2;
  ingest_settings: { infer_ip: string; infer_user_agent: string };
  items: SerializedSpan[] | SerializedLog[] | SerializedMetric[];
}
export interface DroppedEvents {
  reason: string;
  category: string;
  quantity: number;
}
export interface UserReport {
  event_id: string;
  name?: string;
  email?: string;
  comments: string;
}
export interface ClientReport {
  timestamp: number;
  discarded_events: DroppedEvents[];
}
export type Payload =
  | string
  | Uint8Array<ArrayBuffer>
  | Container
  | ClientReport
  | SentryEvent
  | UserReport
  | ReturnType<Session["toJSON"]>
  | object;
export type EnvelopeItem = [ItemHeaders, Payload];
export interface EnvelopeHeaders {
  event_id?: string | undefined;
  sent_at?: string;
  sdk?: { name?: string | undefined; version?: string | undefined };
  dsn?: string;
  trace?: SamplingContext;
}
export type Envelope = [EnvelopeHeaders, EnvelopeItem[]];

const encoder = new TextEncoder();
const joinBytes = (parts: Uint8Array[]) => {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const bytes = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    bytes.set(part, offset);
    offset += part.length;
  }
  return bytes;
};
const isRaw = <Item>(
  payload: Item
): payload is Extract<Item, string | Uint8Array<ArrayBuffer>> =>
  payload instanceof Uint8Array || isPrimitive(inspect(payload));
const toText = <Item>(payload: Item) => {
  try {
    return JSON.stringify(payload);
  } catch {
    return JSON.stringify(normalize(inspect(payload)));
  }
};

/** Write one JSON line per header and payload. Binary payloads stay binary. */
export const serializeEnvelope = ([headers, items]: Envelope) => {
  const parts: (string | Uint8Array)[] = [JSON.stringify(headers)];
  for (const [itemHeaders, payload] of items) {
    parts.push(
      `\n${JSON.stringify(itemHeaders)}\n`,
      isRaw(payload) ? payload : toText(payload)
    );
  }
  return parts.some((part) => part instanceof Uint8Array)
    ? joinBytes(
        parts.map((part) =>
          part instanceof Uint8Array ? part : encoder.encode(part)
        )
      )
    : parts.join("");
};

/** The connection details that envelope headers repeat. */
export interface Origin {
  dsn?: DsnParts | undefined;
  sdk?: SdkInfo | undefined;
  tunnel?: string | undefined;
}
const originHeaders = ({ dsn, sdk, tunnel }: Origin) => {
  const headers: EnvelopeHeaders = {};
  if (sdk) {
    headers.sdk = { name: sdk.name, version: sdk.version };
  }
  if (tunnel && dsn) {
    headers.dsn = dsnToString(dsn);
  }
  return headers;
};
const sentAt = () => new Date().toISOString();

const addSdk = (event: SentryEvent, sdk: SdkInfo | undefined) => {
  if (sdk) {
    const own = event.sdk ?? {};
    event.sdk = {
      ...own,
      integrations: [...(own.integrations ?? []), ...(sdk.integrations ?? [])],
      name: own.name || sdk.name,
      packages: [...(own.packages ?? []), ...(sdk.packages ?? [])],
      settings:
        own.settings || sdk.settings
          ? { ...own.settings, ...sdk.settings }
          : undefined,
      version: own.version || sdk.version,
    };
  }
};

/** Headers that every envelope starts with. */
export const envelopeOrigin = (origin: Origin): EnvelopeHeaders => ({
  sent_at: sentAt(),
  ...originHeaders(origin),
});

export const eventEnvelope = (event: SentryEvent, origin: Origin): Envelope => {
  addSdk(event, origin.sdk);
  const headers: EnvelopeHeaders = {
    event_id: event.event_id,
    sent_at: sentAt(),
    ...originHeaders(origin),
  };
  const context = event.sdkProcessingMetadata?.dynamicSamplingContext;
  if (context) {
    headers.trace = context;
  }
  Reflect.deleteProperty(event, "sdkProcessingMetadata");
  const type =
    event.type && event.type !== "replay_event" ? event.type : "event";
  return [headers, [[{ type }, event]]];
};

export const attachmentItem = (attachment: Attachment): EnvelopeItem => {
  const { attachmentType, contentType, data, filename } = attachment;
  const bytes: Uint8Array =
    data instanceof Uint8Array ? data : encoder.encode(data);
  return [
    {
      attachment_type: attachmentType,
      content_type: contentType,
      filename,
      length: bytes.length,
      type: "attachment",
    },
    bytes,
  ];
};

export const sessionEnvelope = (session: Session, origin: Origin): Envelope => [
  { sent_at: sentAt(), ...originHeaders(origin) },
  [[{ type: "session" }, session.toJSON()]],
];

export const reportEnvelope = (
  events: DroppedEvents[],
  dsn: string | undefined
): Envelope => [
  dsn ? { dsn } : {},
  [
    [
      { type: "client_report" },
      { discarded_events: events, timestamp: Date.now() / 1000 },
    ],
  ],
];

const contentTypes = {
  log: "application/vnd.sentry.items.log+json",
  span: "application/vnd.sentry.items.span.v2+json",
  trace_metric: "application/vnd.sentry.items.trace-metric+json",
};
/** Several spans, logs or metrics in one envelope item. */
export const containerItem = (
  type: keyof typeof contentTypes,
  items: Container["items"],
  inferUser: boolean
): EnvelopeItem => {
  const infer = inferUser ? "auto" : "never";
  return [
    { content_type: contentTypes[type], item_count: items.length, type },
    {
      ingest_settings: { infer_ip: infer, infer_user_agent: infer },
      items,
      version: 2,
    },
  ];
};

export const spanEnvelope = (
  spans: SerializedSpan[],
  context: SamplingContext,
  origin: Origin,
  inferUser: boolean
): Envelope => {
  const headers: EnvelopeHeaders = { sent_at: sentAt() };
  if (context.trace_id && context.public_key) {
    headers.trace = context;
  }
  return [
    { ...headers, ...originHeaders(origin) },
    [containerItem("span", spans, inferUser)],
  ];
};

/** Logs and metrics have no send time in their envelope. */
export const telemetryEnvelope = (
  type: "log" | "trace_metric",
  items: SerializedLog[] | SerializedMetric[],
  origin: Origin,
  inferUser: boolean
): Envelope => [originHeaders(origin), [containerItem(type, items, inferUser)]];

/** Build the older user report item for a page that sends its own feedback. */
export const createUserFeedbackEnvelope = (
  feedback: UserReport,
  options: {
    metadata?: { sdk?: SdkInfo };
    tunnel?: string;
    dsn?: DsnParts;
  }
): Envelope => [
  {
    event_id: feedback.event_id,
    sent_at: sentAt(),
    ...originHeaders({ ...options, sdk: options.metadata?.sdk }),
  },
  [[{ type: "user_report" }, feedback]],
];
