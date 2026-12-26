import type { Value } from "@ownside/analytics-js/values";

/** The parts of a service worker's global scope that this package uses. */
export interface WaitingEvent extends Event {
  waitUntil: (task: Promise<void>) => void;
}
export interface PushEvent extends WaitingEvent {
  data: { json: () => Value } | null;
}
export interface SyncEvent extends WaitingEvent {
  tag: string;
}
export interface NotificationClick extends WaitingEvent {
  action: string;
  notification: { close: () => void; data: Value };
}
export interface SubscriptionChange extends WaitingEvent {
  newSubscription?: PushSubscription | null;
  oldSubscription?: PushSubscription | null;
}
export interface PageMessage extends WaitingEvent {
  data: Value;
  source: Page | null;
}
/** What the worker tells the pages of the site. */
export interface WorkerMessage {
  action?: string;
  customData?: Value;
  deliveryId?: Value;
  title?: string;
  type: string;
}
export interface Page {
  id: string;
  postMessage: (message: WorkerMessage, transfer: Transferable[]) => void;
}
export interface NotificationDetails extends NotificationOptions {
  actions?: { action: string; title: string }[];
  image?: string;
  renotify?: boolean;
  timestamp?: number;
  vibrate?: number[];
}
export interface WorkerRegistration {
  pushManager: PushManager;
  showNotification: (
    title: string,
    options: NotificationDetails
  ) => Promise<void>;
  sync?: { register: (tag: string) => Promise<void> };
}
interface WorkerEvents {
  activate: WaitingEvent;
  install: WaitingEvent;
  message: PageMessage;
  notificationclick: NotificationClick;
  push: PushEvent;
  pushsubscriptionchange: SubscriptionChange;
  sync: SyncEvent;
}
export interface WorkerScope {
  addEventListener: <Name extends keyof WorkerEvents>(
    name: Name,
    listener: (event: WorkerEvents[Name]) => void
  ) => void;
  clients: {
    claim: () => Promise<void>;
    matchAll: (options: {
      includeUncontrolled?: boolean;
      type: "window";
    }) => Promise<readonly Page[]>;
    openWindow: (url: string) => Promise<Page | null>;
  };
  indexedDB: IDBFactory;
  location: { href: string; origin: string };
  navigator?: {
    clearAppBadge?: () => Promise<void>;
    setAppBadge?: (count: number) => Promise<void>;
  };
  registration: WorkerRegistration;
  skipWaiting: () => Promise<void>;
}
