import type {
  DataProcessing,
  EventData,
  EventOptions,
  MetaContext,
  PixelState,
} from "./types.js";

export const VERSION = "2.9.451";

interface Event {
  name: string;
  data?: EventData | undefined;
  options?: EventOptions | undefined;
  method?: 1 | 2 | 3;
}

interface Delivery {
  pixel: PixelState;
  event: Event;
  context: MetaContext;
  initialized: number;
  processing: DataProcessing | undefined;
}

export const encode = ({
  pixel,
  event,
  context,
  initialized,
  processing,
}: Delivery) => {
  const fields = new URLSearchParams({
    dl: context.url,
    ev: event.name,
    id: pixel.id,
    if: String(context.inFrame),
    iw: "false",
    rl: context.referrer,
    ts: String(Date.now()),
  });
  for (const [key, value] of Object.entries(event.data ?? {})) {
    if (value === null || value === undefined) {
      continue;
    }
    fields.set(
      `cd[${key}]`,
      Object(value) === value ? JSON.stringify(value) : String(value)
    );
  }
  fields.set("sw", String(context.width));
  fields.set("sh", String(context.height));
  fields.set("v", VERSION);
  fields.set("r", "stable");
  if (pixel.agent) {
    fields.set("a", pixel.agent);
  }
  fields.set("ec", String(pixel.eventCount));
  fields.set("it", String(initialized));
  fields.set("coo", String(pixel.codeless === "false"));
  if (processing) {
    fields.set("dpo", processing.options.join(","));
    if (processing.country !== undefined && processing.state !== undefined) {
      fields.set("dpoco", String(processing.country));
      fields.set("dpost", String(processing.state));
    }
  }
  const id = event.options?.eventID ?? event.options?.event_id;
  if (id !== undefined) {
    fields.set("eid", id);
  }
  if (event.method) {
    fields.set("tm", String(event.method));
  }
  if (event.method === 3) {
    fields.set(
      "es",
      event.name === "UserProperties" ? "user_properties" : "automatic"
    );
  }
  return fields;
};

export type { Event };
