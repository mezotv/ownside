import { fieldsOf, textOf } from "@ownside/core/values";

import { fetchJson, jsonHeaders, origin } from "../api.js";
import type { Tracker } from "../tracker.js";
import type { HubClient } from "./client.js";
import type { HubReporter } from "./reporter.js";
import type { HubSession } from "./session.js";
import type { HubSettings } from "./settings.js";
import { shopCustomer } from "./shop.js";
import { LoginError } from "./shops/login-error.js";
import type { Shop } from "./shops/shop.js";

export interface LoginResult {
  /** The store wants a code that it sent to this address. */
  email?: string | undefined;
  /** The store does not know its customer any more. */
  isRefused?: boolean;
}

/** Logs the customer in and out. */
export class Account {
  isLeaving = false;
  private readonly client: HubClient;
  private readonly locale: string;
  private readonly keepFavorites: () => Promise<void>;
  private readonly reporter: HubReporter;
  private readonly session: HubSession;
  private readonly settings: HubSettings;
  private readonly shop: Shop;
  private readonly signal: AbortSignal;
  private readonly tracker: Tracker;

  constructor(
    tracker: Tracker,
    signal: AbortSignal,
    parts: {
      client: HubClient;
      /** Send the favorites that this browser kept for the guest. */
      keepFavorites: () => Promise<void>;
      locale: string;
      reporter: HubReporter;
      session: HubSession;
      settings: HubSettings;
      shop: Shop;
    }
  ) {
    this.client = parts.client;
    this.keepFavorites = parts.keepFavorites;
    this.locale = parts.locale;
    this.reporter = parts.reporter;
    this.session = parts.session;
    this.settings = parts.settings;
    this.shop = parts.shop;
    this.signal = signal;
    this.tracker = tracker;
  }

  /** Whether the store logs its customers in, and knows this one. */
  get canUseStore() {
    return !this.settings.usesCodes && Boolean(shopCustomer());
  }

  async requestCode(email: string) {
    await this.client.ask("initiate-login", {
      body: { company_id: this.client.account, email, locale: this.locale },
      method: "POST",
    });
  }

  private note(email: string, isNew: boolean) {
    this.tracker.identify(
      {
        "Customer Hub Account": true,
        "Customer Hub Last Login": new Date().toISOString(),
        email,
      },
      {
        callback: () =>
          this.reporter.track("Customer Hub Login", { "New User": isNew }),
      }
    );
  }

  private async sendFavorites() {
    if (this.settings.isShopify) {
      try {
        await this.keepFavorites();
      } catch {
        // They stay in this browser until the next login.
      }
    }
  }

  private async join(email: string, list: string) {
    try {
      await fetchJson(
        this.signal,
        `${origin}client/subscriptions/?company_id=${this.client.account}`,
        {
          body: JSON.stringify({
            data: {
              attributes: {
                profile: { data: { attributes: { email }, type: "profile" } },
              },
              relationships: { list: { data: { id: list, type: "list" } } },
              type: "subscription",
            },
          }),
          headers: jsonHeaders("2024-07-15"),
          method: "POST",
        }
      );
    } catch {
      // The login works without the subscription.
    }
  }

  /** Finish the login with the code that the customer received. */
  async verify(code: string, email: string, isJoining: boolean) {
    const reply = fieldsOf(
      await this.client.ask("verify-login", {
        body: { company_id: this.client.account, email, otp: code },
        method: "POST",
      })
    );
    this.session.signIn(textOf(reply.authToken) ?? "");
    const pass = textOf(reply.multipassToken);
    if (pass) {
      try {
        await fetch(`/account/login/multipass/${encodeURIComponent(pass)}`, {
          signal: this.signal,
        });
      } catch {
        // The customer is not logged in at the store itself.
      }
    }
    this.note(email, reply.isNewUser === true);
    await this.sendFavorites();
    const list = this.settings.text("general", "marketingListId");
    if (isJoining && list) {
      await this.join(email, list);
    }
    this.session.write("active_ticket_id", null);
    this.session.write("active_ticket_expired", null);
  }

  /** Ask the store for a session of the customer whom it knows. */
  async signInAtStore(tag: string, isOpen: boolean): Promise<LoginResult> {
    const { session, shop } = this;
    try {
      const reply = await shop.signIn({
        account: this.client.account,
        client: session.read("onsite_client_id"),
        sendsCode: isOpen,
        tag,
        token: session.token,
      });
      const token = textOf(reply.auth_token);
      if (token && token !== session.token) {
        session.signIn(token);
      }
      const email = textOf(reply.email);
      if (email) {
        this.note(email, reply.is_new_user === true);
        await this.sendFavorites();
      }
      return {};
    } catch (error) {
      if (!(error instanceof LoginError) || error.status !== 401) {
        return {};
      }
      if (error.needsCode) {
        return { email: error.email };
      }
      session.expire();
      session.write("onsite_client_id", null);
      return { isRefused: true };
    }
  }

  signOut() {
    this.isLeaving = true;
    this.session.signOut();
    this.shop.signOut(this.shop.logoutLink);
  }
}
