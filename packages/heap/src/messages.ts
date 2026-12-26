import type { Fields } from "@ownside/core/values";

/** The steps that a message can belong to. Transformers can see these names. */
export type MessageType =
  | "core_aup"
  | "core_identify_v3"
  | "core_track"
  | "meta_pageview"
  | "meta_session"
  | "meta_user";
/** A message on its way to Heap. Transformers may change `data`. */
export interface Message {
  data: Fields;
  id: string;
  info?: Fields;
  type: MessageType;
}
/** What the page says about a page view instead of what Heap would read from it. */
export interface PageDetails {
  previous_page?: string | undefined;
  properties?: Fields | undefined;
  source_properties?: Fields | undefined;
  title?: string | undefined;
  url?: Fields | undefined;
}
export interface Start {
  pageviewInfo?: PageDetails | undefined;
  time?: number | undefined;
}
