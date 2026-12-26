import { isCallable } from "@ownside/core/callable";
import { fieldsOf } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import { allowsThirdPartyCookies } from "./browser.js";
import type { Extension, RequestDraft } from "./extension.js";
import type { FireImage } from "./images.js";
import { getCookie, logCookie, orgCookie } from "./jar.js";
import { accepted } from "./options.js";
import type { Options } from "./options.js";
import { createRequest } from "./requests.js";
import type { ConfigOverrides, EdgeRequest } from "./requests.js";
import type { Runtime } from "./runtime.js";
import {
  all,
  exactRecord,
  fallback,
  filledText,
  list,
  oneOf,
  overrides,
  required,
} from "./schema.js";
import { storedVisitor } from "./visitor-cookie.js";

interface LegacyVisitor {
  (): void;
  getInstance: (
    orgId: string,
    options: Options
  ) => {
    getMarketingCloudVisitorID: (
      done: (ecid: string) => void,
      force: boolean
    ) => void;
  };
}
interface LegacyWindow extends Window {
  Visitor?: LegacyVisitor;
  adobe?: {
    optIn?: {
      Categories: { ECID: string };
      fetchPermissions: (done: () => void, autoStart: boolean) => void;
      isApproved: (categories: string[]) => boolean;
    };
  };
}
type Namespace = "CORE" | "ECID";
export interface GetIdentityOptions {
  edgeConfigOverrides?: ConfigOverrides;
  namespaces?: Namespace[];
}
export interface AppendIdentityOptions {
  edgeConfigOverrides?: ConfigOverrides;
  url: string;
}

/** Adobe's older library is a function with a static method. */
const isVisitor = (value: LegacyWindow["Visitor"]): value is LegacyVisitor =>
  isCallable(value) && isCallable(value.getInstance);

const linkLifetime = 300;
const legacyId = /(?:^|\|)MCMID\|(?<id>\d+)(?:$|\|)/u;

/** The ID that Adobe's older Visitor script stored or can fetch. */
const createLegacyIdentity = ({
  apexDomain,
  config,
  logger,
  signal,
}: Runtime) => {
  const host: LegacyWindow = window;
  const { idMigrationEnabled, orgId } = config;
  const cookie = `AMCV_${orgId}`;
  const stored = () => {
    const value = getCookie("s_ecid") || getCookie(cookie);
    return legacyId.exec(value ?? "")?.groups?.["id"];
  };
  const allowed = async () => {
    const optIn = host.adobe?.optIn;
    if (!optIn) {
      return true;
    }
    const { promise, resolve } = Promise.withResolvers<boolean>();
    optIn.fetchPermissions(
      () => resolve(optIn.isApproved([optIn.Categories.ECID])),
      true
    );
    return await promise;
  };
  return {
    async find() {
      const known = idMigrationEnabled ? stored() : undefined;
      const { Visitor } = host;
      if (known || !idMigrationEnabled || !isVisitor(Visitor)) {
        return known;
      }
      if (!(await allowed())) {
        logger.info(
          "Legacy opt-in was declined., retrieving ECID from experience edge"
        );
        return;
      }
      logger.info(
        "Delaying request while using Visitor to retrieve ECID from server."
      );
      signal.throwIfAborted();
      const { promise, resolve } = Promise.withResolvers<string>();
      const visitor = Visitor.getInstance(orgId, {});
      visitor.getMarketingCloudVisitorID(resolve, true);
      return await promise;
    },
    store(ecid: string) {
      if (idMigrationEnabled && stored() !== ecid) {
        logCookie({ logger, signal }, cookie, `MCMID|${ecid}`, {
          domain: apexDomain,
          expires: 390,
          ...(location.protocol === "https:" && {
            sameSite: "none",
            secure: true,
          }),
        });
      }
    },
  };
};

const decode = (value: string) => {
  try {
    return decodeURIComponent(value);
  } catch {
    return "";
  }
};
/** An ID that another of the organization's sites put in the link here. */
const linkedVisitor = ({ config, logger }: Runtime) => {
  const parameter = new URLSearchParams(location.search)
    .getAll("adobe_mc")
    .at(-1);
  if (parameter === undefined) {
    return;
  }
  const parts = new Map(
    parameter.split("|").map((part) => {
      const [key = "", value = ""] = part.split("=");
      return [key, decode(value).replaceAll(/[^\d.@a-z]/giu, "")];
    })
  );
  const created = Math.trunc(Number(parts.get("TS")));
  const id = parts.get("MCMID");
  if (
    id &&
    parts.get("MCORGID") === config.orgId &&
    Date.now() / 1000 <= created + linkLifetime
  ) {
    logger.info(
      `Found valid ECID identity ${id} from the adobe_mc query string parameter.`
    );
    return id;
  }
  logger.info("Detected invalid or expired adobe_mc query string parameter.");
};

/** Add the visitor to a link, so that another site can recognize them. */
const linkWithVisitor = (url: string, ecid: Value, orgId: string) => {
  const seconds = Math.round(Date.now() / 1000);
  const visitor = encodeURIComponent(
    `TS=${seconds}|MCMID=${String(ecid)}|MCORGID=${encodeURIComponent(orgId)}`
  );
  const hash = url.indexOf("#");
  const fragment = hash === -1 ? "" : url.slice(hash);
  const address = hash === -1 ? url : url.slice(0, hash);
  const query = address.indexOf("?");
  let separator = "&";
  if (query === -1) {
    separator = "?";
  } else if (query === address.length - 1) {
    separator = "";
  }
  return `${address}${separator}adobe_mc=${visitor}${fragment}`;
};

/** Make sure that one visitor receives one ID, also when requests overlap. */
const createSingleIdentity = (runtime: Runtime, crossSite: boolean) => {
  const { config, logger, signal } = runtime;
  const legacy = createLegacyIdentity(runtime);
  const cookie = orgCookie(config.orgId, "identity");
  let established: Promise<boolean> | undefined;
  const cookieAfter = ({ onFailure, onResponse }: RequestDraft) => {
    const { promise, resolve } = Promise.withResolvers<boolean>();
    onResponse(() => {
      const found = Boolean(getCookie(cookie));
      if (!found) {
        logger.warn(
          `The answer left no identity cookie for ${config.orgId}. Check that the datastream belongs to this organization and that the browser accepts cookies for this domain.`
        );
      }
      resolve(found);
      return null;
    });
    onFailure(() => resolve(Boolean(getCookie(cookie))));
    return promise;
  };
  const sendWithout = async (request: EdgeRequest) => {
    signal.throwIfAborted();
    request.thirdParty = crossSite;
    if (!request.hasIdentity("ECID")) {
      const id = await legacy.find();
      if (id) {
        request.addIdentity("ECID", { id });
      }
    }
  };
  return {
    async prepare(draft: RequestDraft) {
      const { request } = draft;
      if (getCookie(cookie)) {
        request.identified = true;
        return;
      }
      const previous = established;
      if (!previous) {
        established = cookieAfter(draft);
        await sendWithout(request);
        return;
      }
      logger.info("Delaying request while retrieving ECID from server.");
      // When the first request brings no ID, the next one takes over its part.
      const own = cookieAfter(draft);
      established = (async () => (await previous) || (await own))();
      if (await previous) {
        signal.throwIfAborted();
        logger.info("Resuming previously delayed request.");
        request.identified = true;
      } else {
        await sendWithout(request);
      }
    },
    remember: legacy.store,
  };
};

/** Obtain and share the visitor's Experience Cloud ID. */
export const identityExtension = (
  runtime: Runtime,
  fireImage: FireImage
): Extension & { visitor: () => Promise<string | null> } => {
  const { config, consent, edge, logger } = runtime;
  const crossSite =
    config.thirdPartyCookiesEnabled &&
    allowsThirdPartyCookies(navigator.userAgent);
  const single = createSingleIdentity(runtime, crossSite);
  let known: Map<string, string> | undefined;
  let region: Options = {};
  const acquired = Promise.withResolvers<null>();
  const cookieVisitor = () => storedVisitor(config.orgId, logger);
  if (cookieVisitor()) {
    acquired.resolve(null);
  }
  const request = async (
    namespaces: Namespace[],
    edgeConfigOverrides?: ConfigOverrides
  ) => {
    await edge.send(
      createRequest({
        action: "identity/acquire",
        content: { query: { identity: { fetch: namespaces } } },
        overrides: [config.edgeConfigOverrides, edgeConfigOverrides],
      })
    );
  };
  /** Use the cookie when it answers the question. Returns whether it did. */
  const fromCookie = (namespaces: Namespace[]) => {
    const visitor = known ? null : cookieVisitor();
    if (visitor && namespaces.includes("ECID")) {
      known = new Map([["ECID", visitor]]);
      return namespaces.length === 1;
    }
    return Boolean(known);
  };
  const getIdentity = async ({
    edgeConfigOverrides,
    namespaces = ["ECID"],
  }: GetIdentityOptions) => {
    await consent.granted();
    if (!fromCookie(namespaces)) {
      await request(namespaces, edgeConfigOverrides);
    }
    const identity = Object.fromEntries(
      namespaces.map((name) => [name, known?.get(name) || null])
    );
    return { edge: region, identity };
  };
  const appendIdentity = async (options: AppendIdentityOptions) => {
    try {
      await consent.grantedNow();
      if (!fromCookie(["ECID"])) {
        await request(["ECID"], options.edgeConfigOverrides);
      }
      const visitor = known?.get("ECID");
      return { url: linkWithVisitor(options.url, visitor, config.orgId) };
    } catch (error) {
      const reason = error instanceof Error ? error.message : String(error);
      logger.warn(`Unable to append identity to url. ${reason}`);
      return { ...options };
    }
  };
  const namespaceRule = fallback(
    exactRecord({
      edgeConfigOverrides: overrides,
      namespaces: fallback(
        list(oneOf("ECID", "CORE"), { filled: true, unique: true }),
        ["ECID"]
      ),
    }),
    { namespaces: ["ECID"] }
  );
  return {
    commands: {
      appendIdentityToUrl: {
        rule: required(
          exactRecord({
            edgeConfigOverrides: overrides,
            url: required(filledText),
          })
        ),
        run: (options) =>
          appendIdentity(accepted<AppendIdentityOptions>(options)),
      },
      getIdentity: {
        rule: all(namespaceRule, (value) => {
          // SAFETY: The rule before this one checks the namespaces.
          const { namespaces } = value as GetIdentityOptions;
          if (
            !config.thirdPartyCookiesEnabled &&
            namespaces?.includes("CORE")
          ) {
            throw new Error(
              "namespaces: The CORE namespace cannot be requested when third-party cookies are disabled."
            );
          }
          return value;
        }),
        run: (options) => getIdentity(accepted<GetIdentityOptions>(options)),
      },
    },
    hooks: {
      async request(draft) {
        const { merge } = draft.request;
        const fetch = crossSite ? ["ECID", "CORE"] : ["ECID"];
        merge("query", { identity: { fetch } });
        if (!draft.request.hasIdentity("ECID")) {
          const id = linkedVisitor(runtime);
          if (id) {
            draft.request.addIdentity("ECID", { id });
          }
        }
        await single.prepare(draft);
      },
      async response(response) {
        const received = new Map(
          response
            .payloads("identity:result")
            .map((item): [string, string] => [
              String(fieldsOf(item["namespace"])["code"] ?? ""),
              String(item["id"]),
            ])
            .filter(([code]) => code)
        );
        const visitor = received.get("ECID");
        if (visitor && !known?.get("ECID")) {
          single.remember(visitor);
        }
        if (received.size > 0) {
          known = new Map([...(known ?? []), ...received]);
        }
        region = { ...region, ...response.edge };
        acquired.resolve(null);
        const syncs = response
          .payloads("identity:exchange")
          .filter((sync) => sync["type"] === "url")
          .map((sync) => fieldsOf(sync["spec"]));
        await Promise.all(
          syncs.map(async ({ hideReferrer, url }) => {
            const done = await fireImage(String(url), Boolean(hideReferrer));
            logger[done ? "info" : "error"](
              `ID sync ${done ? "succeeded" : "failed"}: ${String(url)}`
            );
          })
        );
        return null;
      },
    },
    name: "Identity",
    async visitor() {
      await acquired.promise;
      return cookieVisitor();
    },
  };
};
