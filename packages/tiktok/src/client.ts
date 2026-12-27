import { observeRules, readContact } from "@ownside/core/automation";
import { memberOf } from "@ownside/core/forms";
import { copyInput } from "@ownside/core/values";

import { click, metadata, observe } from "./automatic.js";
import {
  applyIdentity,
  availableIdentity,
  diagnostics,
  hasProtectedIdentity,
  match,
} from "./matching.js";
import type { Matching } from "./matching.js";
import { makeRequest, deliver } from "./protocol.js";
import type { Report } from "./protocol.js";
import {
  clearIdentifiers,
  createSession,
  endsRefusingCookies,
  getAnonymous,
  hasCookies,
  notifyCookiePreference,
  refusesCookies,
  storeCookiePreference,
  touchVisits,
} from "./storage.js";
import type {
  Command,
  EventOptions,
  Identity,
  PixelOptions,
  Properties,
} from "./types.js";

interface PageContext {
  href: string;
  index: number;
  referrer: string;
}
interface VisitorCookies {
  enabled: boolean | undefined;
  id: string | undefined;
}
interface Queued {
  command: Command;
  context: PageContext;
  submit?: "pending" | "sent";
  appliedCookies?: VisitorCookies;
  matched?: Identity;
  form?: Promise<Identity>;
}

const matchForm = async (form: Identity): Promise<Identity> => {
  try {
    return await match(form);
  } catch {
    // A blocked digest must not drop the conversion.
    return {};
  }
};

const validId = /^[A-Za-z0-9]{1,64}$/u;
export const createTikTokPixel = (options: PixelOptions) => {
  const { pixelId: id } = options;
  if (!validId.test(id)) {
    throw new TypeError("Expected an alphanumeric TikTok pixel ID");
  }
  let consent = options.consent ?? "grant";
  let disposed = false;
  let session: ReturnType<typeof createSession> | undefined;
  const visitor: VisitorCookies = {
    enabled: refusesCookies() ? false : options.cookies,
    id: undefined,
  };
  let current: PageContext = {
    href: location.href,
    index: 0,
    referrer: document.referrer,
  };
  let tracking = false;
  let viewed: PageContext | undefined;
  let matching: Matching = { labels: diagnostics({}), user: {} };
  let pending = Promise.resolve();
  let generation = 0;
  let timer: number | undefined;
  const queue: Queued[] = [];
  let inFlight: Queued | undefined;
  const enrichments: { context: PageContext; matching: Matching }[] = [];
  const send = (
    report: Report,
    context: PageContext,
    form?: Identity,
    { labels, user } = matching,
    cookies = visitor
  ) => {
    if (consent !== "grant" || disposed) {
      return;
    }
    session ??= createSession(context.href, context.referrer);
    // Another tab can refuse cookies after this client started.
    if (refusesCookies()) {
      cookies.enabled = false;
      cookies.id = undefined;
    }
    cookies.enabled ??= hasCookies();
    if (cookies.enabled) {
      if (options.cookies && !cookies.id) {
        storeCookiePreference(true);
      }
      cookies.id ??= getAnonymous();
    }
    // The pixel keeps visits only for accounts with first-party cookies.
    const visits =
      options.cookies && cookies.enabled ? touchVisits(id) : undefined;
    deliver(
      makeRequest(report, {
        anonymousId: cookies.enabled ? cookies.id : undefined,
        ...context,
        id,
        labels: form
          ? {
              ...labels,
              raw_auto_email: { label: form.email ? "valid" : "missing" },
              raw_auto_phone: {
                label: form.phone_number ? "valid" : "missing",
              },
            }
          : labels,
        session,
        user: form ? { ...form, ...user } : user,
        visits,
      })
    );
  };
  const page = (context: PageContext, properties: Properties = {}) => {
    if (viewed === context) {
      return;
    }
    viewed = context;
    send({ event: "Pageview", eventId: "", properties }, context);
    for (const rule of options.rules ?? []) {
      if (
        rule.trigger === "url" &&
        rule.pathname === new URL(context.href).pathname &&
        rule.event
      ) {
        send(
          { event: rule.event, eventId: "", properties: rule.properties ?? {} },
          context
        );
      }
    }
    if (options.metadata && context === current) {
      window.clearTimeout(timer);
      timer = window.setTimeout(() => {
        if (current !== context || consent !== "grant") {
          return;
        }
        send(
          {
            automatic: metadata(options.structuredData),
            event: "Metadata",
            eventId: "",
            properties: {},
          },
          context
        );
      }, 200);
    }
  };
  const sendTrack = (
    entry: Queued,
    form?: Identity,
    cookies = visitor,
    identity = matching
  ) => {
    const { command, context } = entry;
    if (command[0] !== "track" || !command[1]) {
      return;
    }
    // The queue and pagehide compete for the same submit. Only one can send it.
    if (entry.submit === "sent") {
      return;
    }
    if (entry.submit) {
      entry.submit = "sent";
    }
    send(
      {
        event: command[1],
        eventId: command[3]?.event_id ?? "",
        properties: command[2] ?? {},
      },
      context,
      form,
      identity,
      cookies
    );
  };
  const applyCookiePreference = (entry: Queued, cookies = visitor) => {
    // A restored page can resume the drain after pagehide. Reuse the result
    // without repeating either the cookie writes or the keepalive request.
    if (entry.appliedCookies) {
      Object.assign(cookies, entry.appliedCookies);
      return;
    }
    const enabled = entry.command[0] === "enableCookie";
    cookies.enabled = enabled;
    storeCookiePreference(enabled);
    cookies.id = enabled ? getAnonymous() : undefined;
    entry.appliedCookies = { ...cookies };
    if (!enabled) {
      // A restored queue may still contain older events. They must not
      // recreate the visitor cookie after pagehide has cleared it.
      visitor.enabled = false;
      visitor.id = undefined;
    }
    notifyCookiePreference(enabled);
  };
  const pageHideIdentity = (entry: Queued, raw: Identity, prior: Matching) => {
    const next = entry.matched ?? availableIdentity(raw);
    // A valid contact can establish landing attribution before hashing finishes.
    if (Object.keys(next).length || hasProtectedIdentity(raw)) {
      session ??= createSession(entry.context.href, entry.context.referrer);
    }
    return applyIdentity(prior, raw, next);
  };
  const onPageHide = () => {
    if (consent !== "grant" || disposed) {
      return;
    }
    // The entry currently hashing has already left the queue.
    const entries = inFlight ? [inFlight, ...queue] : [...queue];
    const lastSubmit = entries.findLastIndex(
      (entry) => entry.submit === "pending"
    );
    if (
      lastSubmit === -1 &&
      !entries.some(
        ({ command, appliedCookies }) =>
          !appliedCookies &&
          (command[0] === "enableCookie" || command[0] === "disableCookie")
      )
    ) {
      return;
    }
    visitor.enabled ??= hasCookies();
    const cookies = { ...visitor };
    let identity = matching;
    const revision = generation;
    // Persist even the choices after the final submit. They affect the next
    // page without changing the identity already sent for an earlier event.
    for (const [index, entry] of entries.entries()) {
      if (revision !== generation || consent !== "grant") {
        return;
      }
      try {
        const { command } = entry;
        if (command[0] === "disableCookie" || command[0] === "enableCookie") {
          applyCookiePreference(entry, cookies);
        } else if (command[0] === "identify" && index < lastSubmit) {
          identity = pageHideIdentity(entry, command[1], identity);
        } else if (entry.submit === "pending") {
          sendTrack(entry, undefined, cookies, identity);
        }
      } catch {
        // A malformed event must not block the remaining submits.
      }
    }
  };
  const run = async (entry: Queued) => {
    const { command, context } = entry;
    switch (command[0]) {
      case "track": {
        if (command[1] && entry.submit !== "sent") {
          const revision = generation;
          const form = entry.form ? await entry.form : undefined;
          if (revision !== generation) {
            return;
          }
          if (consent === "hold") {
            queue.unshift(entry);
            return;
          }
          sendTrack(entry, form);
        }
        break;
      }
      case "page": {
        page(context, command[1]);
        break;
      }
      case "identify": {
        const revision = generation;
        const next = entry.matched ?? (await match(command[1]));
        if (revision !== generation) {
          return;
        }
        if (consent === "hold") {
          // Preserve FIFO order when consent changes during asynchronous hashing.
          queue.unshift({ ...entry, matched: next });
          return;
        }
        matching = applyIdentity(matching, command[1], next);
        if (Object.keys(next).length) {
          // Capture the landing click ID before a later page sends the first report.
          session ??= createSession(context.href, context.referrer);
          enrichments.push({ context, matching });
        }
        break;
      }
      case "enableCookie":
      case "disableCookie": {
        // Pagehide already persisted the last choice. Never restore an earlier
        // ID while an intervening match can yield to an automatic click.
        if (entry.appliedCookies && queue.some((item) => item.appliedCookies)) {
          break;
        }
        applyCookiePreference(entry);
        break;
      }
      default: {
        break;
      }
    }
  };
  /** Record an opt-out that consent stops, without a request, so a later grant respects it. */
  const keepRefusal = (commands: Command[]) => {
    if (endsRefusingCookies(commands)) {
      visitor.enabled = false;
      storeCookiePreference(false);
    }
  };
  const stop = () => {
    generation += 1;
    window.clearTimeout(timer);
    queue.length = 0;
    inFlight = undefined;
    enrichments.length = 0;
    matching = { labels: diagnostics({}), user: {} };
    session = undefined;
    visitor.id = undefined;
    viewed = undefined;
    tracking = false;
  };
  const drain = async (previous: Promise<void>) => {
    await previous;
    while (queue.length) {
      if (consent !== "grant" || disposed) {
        return;
      }
      const entry = queue.shift();
      if (!entry) {
        return;
      }
      try {
        inFlight = entry;
        // oxlint-disable-next-line no-await-in-loop -- identify must finish before later conversions inherit its user data.
        await run(entry);
      } catch {
        // A denied Web Crypto operation or malformed event must not block later events.
      } finally {
        inFlight = undefined;
      }
    }
    // The pinned tag applies identity to following events immediately, then
    // sends its enrichment reports once the queued page and conversion calls run.
    if (consent === "grant" && !disposed) {
      for (const entry of enrichments.splice(0)) {
        send(
          { event: "EnrichAM", eventId: "", properties: {} },
          entry.context,
          undefined,
          entry.matching
        );
      }
    }
  };
  const enqueue = (command: Command, submit = false) => {
    if (disposed) {
      return;
    }
    switch (command[0]) {
      case "ready": {
        command[1]();
        return;
      }
      case "revokeConsent": {
        consent = "revoke";
        keepRefusal(queue.map((entry) => entry.command));
        stop();
        clearIdentifiers();
        return;
      }
      case "holdConsent": {
        consent = "hold";
        return;
      }
      case "grantConsent": {
        consent = "grant";
        pending = drain(pending);
        return;
      }
      default: {
        break;
      }
    }
    if (consent === "revoke") {
      if (command[0] === "disableCookie") {
        keepRefusal([command]);
      }
      return;
    }
    if (command[0] === "page") {
      tracking = true;
    }
    const entry: Queued = { command: copyInput(command), context: current };
    if (
      command[0] === "track" &&
      consent === "grant" &&
      options.matchingScope?.isConnected
    ) {
      const { email, phone } = readContact(options.matchingScope);
      const form: Identity = {};
      if (email) {
        form.email = email;
      }
      if (phone) {
        form.phone_number = phone;
      }
      if (email || phone) {
        // Keep only the digest result across a hold, never the raw controls.
        entry.form = matchForm(form);
      }
    }
    if (submit) {
      entry.submit = "pending";
    }
    queue.push(entry);
    if (consent === "grant") {
      pending = drain(pending);
    }
  };
  const dispatch = (command: Command) => enqueue(command);
  const refreshPage = () => {
    if (disposed || current.href === location.href) {
      return;
    }
    current = {
      href: location.href,
      index: current.index + 1,
      referrer: current.href,
    };
    return true;
  };
  const navigate = () => {
    if (refreshPage() && tracking) {
      dispatch(["page"]);
    }
  };
  const onClick = (event: MouseEvent) => {
    if (
      viewed !== current ||
      consent !== "grant" ||
      disposed ||
      !(event.target instanceof Element)
    ) {
      return;
    }
    const element = memberOf(event.target, "closest").call(
      event.target,
      "button,a,[role=button]"
    );
    if (element) {
      send(
        {
          automatic: click(element),
          event: "Click",
          eventId: "",
          properties: {},
        },
        current
      );
    }
  };
  if (consent === "revoke") {
    clearIdentifiers();
  }
  if (options.clicks) {
    document.addEventListener("click", onClick, true);
  }
  const rules = options.rules?.filter((rule) => rule.trigger !== "url");
  window.addEventListener("pagehide", onPageHide);
  const stopRules = rules?.length
    ? observeRules(document, rules, (rule) => {
        if (!disposed && consent === "grant" && rule.event) {
          enqueue(
            ["track", rule.event, rule.properties ?? {}],
            rule.trigger === "submit"
          );
        }
      })
    : undefined;
  const restore = options.history === false ? undefined : observe(navigate);
  const pageView = (properties: Properties = {}) => {
    if (options.history === false) {
      refreshPage();
    }
    dispatch(["page", properties]);
  };
  return {
    disableCookie: () => dispatch(["disableCookie"]),
    dispatch,
    dispose() {
      if (disposed) {
        return;
      }
      disposed = true;
      stop();
      restore?.();
      stopRules?.();
      window.removeEventListener("pagehide", onPageHide);
      if (options.clicks) {
        document.removeEventListener("click", onClick, true);
      }
    },
    enableCookie: () => dispatch(["enableCookie"]),
    flush: () => pending,
    grantConsent: () => dispatch(["grantConsent"]),
    holdConsent: () => dispatch(["holdConsent"]),
    identify: (data: Identity) => dispatch(["identify", data]),
    page: pageView,
    pageView,
    pixelCode: id,
    ready: (onReady: () => void) => dispatch(["ready", onReady]),
    revokeConsent: () => dispatch(["revokeConsent"]),
    track: (
      name: string,
      properties: Properties = {},
      details: EventOptions = {}
    ) => dispatch(["track", name, properties, details]),
  };
};
export type TikTokClient = ReturnType<typeof createTikTokPixel>;
