import type { Bus } from "./bus.js";
import type { CampaignSettings } from "./campaign-settings.js";
import type { Cart } from "./cart.js";
import type { Currencies } from "./currency.js";
import type { Device } from "./device.js";
import type { Flow } from "./flow.js";
import type { History } from "./history.js";
import type { Hosts } from "./hosts.js";
import type { ObjectReader } from "./insider-object.js";
import type { Memory } from "./memory.js";
import type { Network } from "./network.js";
import type { Reporter } from "./reporter.js";
import type { Session } from "./session.js";
import type { Settings } from "./settings.js";
import type { ShopData } from "./shop.js";
import type { Store } from "./store.js";
import type { Rules } from "./system-rules.js";
import type { Visitor } from "./visitor.js";
import type { Worker } from "./worker.js";

/** Everything that the parts of the tag share while it runs. */
export interface Site {
  bus: Bus;
  cart: Cart;
  currencies: Currencies;
  data: ObjectReader;
  device: Device;
  flow: Flow;
  history: History;
  hosts: Hosts;
  memory: Memory;
  network: Network;
  reporter: Reporter;
  rules: Rules;
  session: Session;
  settings: Settings;
  shop: ShopData;
  /** The campaigns that are visible now. */
  shown: Record<string, CampaignSettings>;
  signal: AbortSignal;
  store: Store;
  visitor: Visitor;
  worker: Worker;
}
