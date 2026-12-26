export interface LuckyOrangeHosts {
  /** Web vitals, chat, surveys and access to Pub/Sub. */
  api: string;
  /** Pictures of chats and surveys. */
  images: string;
  /** Receives visitors, events and recordings. */
  ingestion: string;
  /** Page where visitors can see and delete their data. */
  privacy: string;
  pubsub: string;
  /** The MQTT server of live view and chat. */
  realtime: string;
  settings: string;
}
export const defaultHosts: LuckyOrangeHosts = {
  api: "api-preview.luckyorange.com",
  images: "storage.googleapis.com",
  ingestion: "in.visitors.live",
  privacy: "privacy.luckyorange.com",
  pubsub: "pubsub.googleapis.com",
  realtime: "realtime.luckyorange.com",
  settings: "settings.luckyorange.com",
};
