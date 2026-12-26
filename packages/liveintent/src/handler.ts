import { writeStorage } from "@ownside/core/storage";
import { isFields, isText } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import { getJson, loadImage } from "./calls.js";
import { combineExtraction, combineTriggers } from "./commands.js";
import type { Registration } from "./commands.js";
import { digestsOf, hashEmbedded } from "./emails.js";
import type { FoundEmail } from "./emails.js";
import { endpointsOf, sideChannelUrl } from "./endpoints.js";
import type { Endpoints } from "./endpoints.js";
import {
  emailsFromElements,
  emailsFromGlobals,
  emailsFromQuery,
} from "./extraction.js";
import {
  BlockedByConsentError,
  liveConnectError,
  asError,
} from "./failures.js";
import type { FailureContext } from "./failures.js";
import { IdentityPool } from "./identity-pool.js";
import {
  cookieDomain,
  decisionIds,
  saveCookie,
  visitorId,
} from "./identity-storage.js";
import { accountPattern, collectedUrl } from "./page.js";
import type { PageDetails } from "./page.js";
import { allows, isPrivate } from "./privacy.js";
import type { Consent } from "./privacy.js";
import { base64Url } from "./query.js";
import { collectQuery, identityQuery, resolvePath } from "./requests.js";
import type { Visit } from "./requests.js";
import type { SyncMember } from "./sync.js";
import type {
  NonIdCommand,
  ResolveAction,
  ResolveCommand,
  ResolvedIdentity,
} from "./types.js";

/** What all clients on one page share. */
export interface SharedState {
  domains: Set<string>;
  failed: (error: Error, context: FailureContext) => void;
  page: PageDetails;
  pageViewId: string;
  pool: IdentityPool;
  signal: AbortSignal;
}

/** Rules of the client together with those for the current page. */
const rulesFor = (
  registration: Registration,
  { url }: PageDetails,
  failed: (error: Error) => void
) => {
  const extraction = [registration.emailExtractionSettings];
  const triggers = [registration.eventTriggeredCollectionSettings];
  try {
    const { hostname = "", pathname = "" } = url ?? {};
    // Every pattern is read first, so that one mistake disables all page rules.
    const settings = Object.entries(registration.pageDependentSettings).flatMap(
      ([hostPattern, paths]) => {
        const host = accountPattern(hostPattern);
        return Object.entries(paths).map(([pathPattern, rules]) => ({
          host,
          path: accountPattern(pathPattern),
          rules,
        }));
      }
    );
    for (const { host, path, rules } of settings) {
      if (host.test(hostname) && path.test(pathname)) {
        extraction.push(rules.emailExtractionSettings);
        triggers.push(rules.eventTriggeredCollectionSettings);
      }
    }
  } catch (error) {
    failed(
      liveConnectError(
        "EvalPageSettingsError",
        "Failed to evaluate page settings",
        asError(error instanceof Error ? error : String(error))
      )
    );
  }
  return {
    extraction: combineExtraction(extraction),
    triggers: combineTriggers(triggers),
  };
};

/** LiveIntent also accepts a list, whose positions are then the names. */
const withMembers =
  <Result>(parse: (value: Fields) => Result | undefined) =>
  (value: Value) => {
    if (Array.isArray(value)) {
      return parse(Object.fromEntries(Object.entries(value)));
    }
    return isFields(value) ? parse(value) : undefined;
  };
const partnerPixels = (value: Fields) => {
  const { bakers = [] } = value;
  return Array.isArray(bakers) && bakers.every(isText) ? { bakers } : undefined;
};
const isWebAddress = (address: string) =>
  URL.canParse(address, location.href) &&
  /^https?:$/u.test(new URL(address, location.href).protocol);
const identityFrom = (value: Fields): ResolvedIdentity | undefined => {
  const pairs = Object.entries(value).flatMap(([name, item]) =>
    isText(item) ? [[name, item] as const] : []
  );
  return pairs.length === Object.keys(value).length
    ? Object.fromEntries(pairs)
    : undefined;
};

/** LiveIntent's form for a digest that the site computed itself. */
const hashed = (emails: FoundEmail[]) =>
  emails
    .flatMap(digestsOf)
    .map((value): FoundEmail => ({ type: "hashed", value }));

const deliver = (
  action: ResolveAction,
  identity: ResolvedIdentity,
  expires: Date | undefined
) => {
  switch (action.type) {
    case "callback": {
      action.callback(identity);
      break;
    }
    case "write_to_cookie": {
      const { domain, sameSite, targetKey } = action;
      saveCookie(targetKey, JSON.stringify(identity), {
        domain,
        expires,
        sameSite,
      });
      break;
    }
    default: {
      writeStorage("localStorage", action.targetKey, JSON.stringify(identity));
    }
  }
};

/** One registered client with the state that its consent allows. */
export class ClientHandler {
  /** Work scheduled before a consent change belongs to an older generation. */
  generation = 0;
  consent: Consent;
  readonly registration: Registration;
  readonly rules: ReturnType<typeof rulesFor>;
  private decisions: string[] = [];
  private domain = "";
  private readonly endpoints: Endpoints;
  private pool: IdentityPool;
  private readonly shared: SharedState;
  private visitor: string | undefined;

  constructor(
    registration: Registration,
    consent: Consent,
    shared: SharedState
  ) {
    this.registration = registration;
    this.consent = consent;
    this.shared = shared;
    this.pool = shared.pool;
    this.endpoints = endpointsOf(registration.liveConnectSetup);
    this.rules = rulesFor(registration, shared.page, this.failed);
    this.apply(consent);
  }
  updateConsent(consent: Consent) {
    this.generation += 1;
    this.apply(consent);
  }
  private apply(consent: Consent) {
    const { domains, page, pool } = this.shared;
    const allowed = allows(consent);
    this.consent = consent;
    this.pool = isPrivate(consent) ? new IdentityPool() : pool;
    this.domain = allowed ? cookieDomain() : `.${location.hostname}`;
    domains.add(this.domain);
    this.visitor = allowed ? visitorId(this.domain) : undefined;
    this.decisions = allowed
      ? decisionIds(
          page.url?.searchParams ?? new URLSearchParams(),
          this.domain
        )
      : [];
  }
  private readonly failed = (error: Error) => {
    const { clientDetails, integration } = this.registration;
    const { appId, distributorId, type } = integration;
    this.shared.failed(error, {
      appId: type === "application" ? appId : undefined,
      distributorId: type === "distributor" ? distributorId : undefined,
      wrapperName: clientDetails.name.trim()
        ? clientDetails.name
        : "not-provided",
    });
  };
  private fail(name: string, message: string, cause: Error) {
    this.failed(liveConnectError(name, message, cause));
  }
  private visit(): Visit {
    const { page, pageViewId } = this.shared;
    return {
      consent: this.consent,
      domain: this.domain,
      page,
      pageViewId,
      pool: this.pool,
      visitor: this.endpoints.isProxy ? undefined : this.visitor,
    };
  }
  syncMember(): SyncMember | undefined {
    const { failed, registration, visitor } = this;
    return registration.pixelSyncSettings.enabled && !isPrivate(this.consent)
      ? { failed, registration, visit: this.visit(), visitor }
      : undefined;
  }
  readPartners() {
    if (allows(this.consent)) {
      this.pool.addPartners(this.registration.partnerCookies);
    }
  }

  async collect(event: Fields) {
    const { registration, shared } = this;
    this.pool.addEvent(event, this.failed);
    if (!allows(this.consent)) {
      return;
    }
    const page = this.pageOf(event);
    const time = Date.now();
    const query = collectQuery({
      ...this.visit(),
      collected: collectedUrl(
        page.url,
        registration.urlCollectionSettings,
        this.failed
      ),
      decisions: this.decisions,
      event,
      page,
      registration,
      time,
    });
    const { pixel } = this.endpoints;
    const { retries, timeout } = registration.collectSettings;
    const { agent } = this.pool;
    for (let attempt = 0; attempt <= retries; attempt += 1) {
      try {
        // One attempt runs at a time, and a later one only after a failure.
        // oxlint-disable-next-line no-await-in-loop
        const { data } = await getJson(shared.signal, `${pixel}/j?${query}`, {
          agent,
          parse: withMembers(partnerPixels),
          timeout,
        });
        if (this.isRefused) {
          return;
        }
        const partners = this.endpoints.isProxy
          ? []
          : data.bakers.filter(isWebAddress);
        // oxlint-disable-next-line no-await-in-loop
        await this.images(partners.map((url) => `${url}?dtstmp=${time}`));
        return;
      } catch (error) {
        if (this.isRefused) {
          return;
        }
        this.fail(
          "SendPixelError",
          "Failed to send pixel",
          asError(error instanceof Error ? error : String(error))
        );
      }
    }
    this.failed(
      liveConnectError(
        "SendPixelRetriesExhaustedError",
        `Failed to send pixel after all ${retries} retries`
      )
    );
    await this.images([`${pixel}/p?${query}`]);
  }
  private async images(urls: string[]) {
    await Promise.allSettled(
      urls.map((url) => loadImage(this.shared.signal, url))
    );
  }
  /** An event can replace the address of the page that it reports. */
  private pageOf({ pageUrl }: Fields): PageDetails {
    const { page } = this.shared;
    if (!isText(pageUrl)) {
      return page;
    }
    try {
      return {
        canonical: undefined,
        referrer: page.referrer,
        url: new URL(pageUrl),
      };
    } catch (error) {
      this.fail(
        "InvalidSourceEventPageUrlError",
        "Cannot create pageUrl with invalid source",
        asError(error instanceof Error ? error : String(error))
      );
      return page;
    }
  }

  private ask<Result>(
    url: string,
    empty: Result,
    parse: (value: Fields) => Result | undefined
  ) {
    if (!allows(this.consent)) {
      throw new BlockedByConsentError();
    }
    return getJson(this.shared.signal, url, {
      empty,
      parse: withMembers(parse),
      timeout: this.registration.resolveSettings.timeout,
    });
  }
  private report(
    message: string,
    error: Error,
    onFailure: ((error: Error) => void) | undefined
  ) {
    const { aborted } = this.shared.signal;
    if (!aborted) {
      this.fail("ResolveIdentityError", message, error);
    }
    try {
      onFailure?.(aborted ? new BlockedByConsentError() : error);
    } catch (error_) {
      this.fail(
        "ResolveIdentityError",
        "Failed to call onFailure callback",
        asError(error_ instanceof Error ? error_ : String(error_))
      );
    }
  }
  /** Consent can end during a request or inside a callback of the page. */
  private get isRefused() {
    return this.shared.signal.aborted || !allows(this.consent);
  }
  async resolve(command: ResolveCommand) {
    try {
      const path = resolvePath(
        this.visit(),
        this.registration,
        command.requestedAttributes ?? [],
        command.additionalResolveParameters
      );
      const { data, expires } = await this.ask(
        `${this.endpoints.idex}/${path}`,
        {},
        identityFrom
      );
      if (this.isRefused) {
        throw new BlockedByConsentError();
      }
      for (const action of command.onSuccess) {
        if (this.isRefused) {
          return;
        }
        try {
          deliver(action, data, expires);
        } catch (error) {
          this.fail(
            "ResolveIdentityError",
            "Failed to handle onResolveSuccess action",
            asError(error instanceof Error ? error : String(error))
          );
        }
      }
    } catch (error) {
      this.report(
        "Failed to resolve identity",
        asError(error instanceof Error ? error : String(error)),
        command.onFailure
      );
    }
  }
  async resolveNonId(command: NonIdCommand) {
    try {
      const query = identityQuery(
        this.visit(),
        command.additionalResolveParameters
      );
      const { data } = await this.ask(
        `${this.endpoints.nonId}?${query}`,
        "",
        ({ nonId }) => (isText(nonId) ? nonId : undefined)
      );
      if (this.isRefused) {
        throw new BlockedByConsentError();
      }
      command.onSuccess(data);
    } catch (error) {
      this.report(
        "Error resolving non-ID",
        asError(error instanceof Error ? error : String(error)),
        command.onFailure
      );
    }
  }

  /** Send digests of the addresses that the site's extraction rules find. */
  async collectSideChannel() {
    const { failed, registration, rules, shared } = this;
    // Nobody asked for this, so it needs more than an event that the site sends.
    if (isPrivate(this.consent)) {
      return;
    }
    const { page, signal } = shared;
    const selected = emailsFromElements(rules.extraction, failed);
    const globals = emailsFromGlobals(rules.extraction, failed);
    const query = emailsFromQuery(page.url, rules.extraction, failed);
    const { id5 } = this.pool;
    if (selected.length + globals.length + query.length === 0 && !id5) {
      return;
    }
    const { appId, distributorId, type } = registration.integration;
    const text = [
      ["fpc", this.visitor],
      ["page_url", page.url && hashEmbedded(page.url.href).value],
      ["customer_id", type === "application" ? appId : distributorId],
      ["window_properties", hashed(globals)],
      ["css_selectors", hashed(selected)],
      ["query_parameters", hashed(query)],
      ["id5_data", id5],
      ["timestamp", new Date().toISOString()],
    ]
      .flatMap(([name, value]) =>
        value === undefined
          ? []
          : [`${JSON.stringify(name)}:${JSON.stringify(value)}`]
      )
      .join(",");
    try {
      await loadImage(signal, `${sideChannelUrl}?${base64Url(`{${text}}`)}`);
    } catch (error) {
      signal.throwIfAborted();
      this.fail(
        "CollectToSideChannelError",
        "Failed to collect to side channel",
        asError(error instanceof Error ? error : String(error))
      );
    }
  }
}
