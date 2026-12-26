import { cleanAddress } from "./address.js";

export const serviceNames = ["conversations", "tracking", "wp"] as const;
export type ServiceName = (typeof serviceNames)[number];
export const isService = (name: string): name is ServiceName =>
  serviceNames.some((service) => service === name);

export interface Service {
  /** Runs after each update. Active is false once the account turns the service off. */
  update: (active: boolean) => void;
}

/** One account on one page address. */
export class Visitor {
  readonly account: string;
  readonly added = new Set<ServiceName>();
  readonly running = new Map<ServiceName, Service>();
  allowed: Set<ServiceName> | undefined;
  /** The address in use. A reply or the chat can replace the one that the page set. */
  email = "";
  id = "";
  referrer = document.referrer;
  siteAllowsParameter = true;
  trackByDefault = false;
  url = cleanAddress(location.href);

  #pageEmail = "";

  constructor(account: string) {
    this.account = account;
  }

  /** Use an address that the page itself knows. */
  identify(email: string) {
    this.email = email;
    this.#pageEmail = email;
  }

  /** Drop what ActiveCampaign or the chat told about the visitor. */
  forget() {
    this.id = "";
    this.email = this.#pageEmail;
  }

  allow(names: readonly string[]) {
    this.allowed ??= new Set();
    for (const name of names) {
      if (isService(name)) {
        this.allowed.add(name);
      }
    }
  }

  get services(): readonly ServiceName[] {
    return this.added.size > 0
      ? [...this.added]
      : [...(this.allowed ?? serviceNames)];
  }
}
