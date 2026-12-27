import { randomId } from "@ownside/core/crypto";
import { fieldsOf, isFields, isText } from "@ownside/core/values";
import type { Value } from "@ownside/core/values";

import { claimAccount } from "./accounts.js";
import { createActivity } from "./activity.js";
import type { Activity } from "./activity.js";
import { campaignOf } from "./addresses.js";
import { startCapture } from "./capture.js";
import type { CaptureOptions, RumEvent } from "./capture.js";
import {
  copyEvent,
  isFilled,
  isStandard,
  readEvent,
  standard,
} from "./catalog.js";
import type { Schema } from "./catalog.js";
import { createReporter } from "./issues.js";
import type { Issue, Status } from "./issues.js";
import { isOwnsideEvent } from "./names.js";
import { withheld } from "./replay.js";
import type { ReplayOptions, Withheld } from "./replay.js";
import { observePages } from "./routes.js";
import type {
  AnyEvent,
  Catalog,
  CheckEvents,
  CheckVendors,
  Choice,
  ConsentChoices,
  DataFor,
  Entries,
  HasCatalog,
  Names,
  PerVendor,
  Receipt,
  TrackArguments,
} from "./types.js";
import { fail, failure, skip } from "./vendor.js";
import type {
  Command,
  Envelope,
  Failed,
  Grants,
  Outcome,
  PageReason,
  Past,
  Purpose,
  Running,
  Skipped,
  Vendor,
} from "./vendor.js";

interface Waiting {
  command: Command;
  id: string;
  name: string;
  past: Past;
  ref: number;
}
interface Slot {
  vendor: Vendor;
  client?: Running | undefined;
  failure?: Failed | undefined;
  /** Whether what an earlier visit stored is erased since the last grant. */
  forgotten: boolean;
  /** The grants that the client knows, or "" while it changes over. */
  told: string;
  /** The last page that this vendor counted. */
  visit: number;
  /** Whether the current client has reported a page. */
  hasView: boolean;
  /**
   * Consent was not granted at some moment since the last start. A later grant
   * does not undo that.
   */
  revoked: false | "pending" | "refused";
  queue: Waiting[];
  draining: boolean;
  status?: Status;
}
interface CurrentPage {
  reason: PageReason;
  ref: number;
}
interface Sending {
  command: Command;
  id: string;
  name: string;
  past?: Past;
}

/** A visitor who has not chosen after so many events is unlikely to. */
const maxWaiting = 100;
const route = "createOwnside()";
const isPurpose = (name: string): name is Purpose =>
  name === "marketing" || name === "measurement";
const readChoice = (choice: Value, snapshot: boolean): Choice | "unknown" =>
  choice === "granted" ||
  choice === "denied" ||
  (snapshot && choice === "pending")
    ? choice
    : "unknown";
const readWithheld = (options: ReplayOptions | undefined) => {
  let held: Withheld | undefined;
  try {
    held = options?.[withheld];
  } catch {
    held = undefined;
  }
  return held;
};
const keyOf = ({ marketing, measurement }: Grants) =>
  `${marketing}|${measurement}`;

export interface OwnsideOptions<
  Vendors extends Entries,
  Events extends Readonly<Record<string, AnyEvent>> | undefined,
> {
  /** For an optional vendor, write `condition && vendor()`. */
  vendors: Vendors & CheckVendors<Vendors>;
  /** Start with "pending" until the visitor chooses. */
  consent: ConsentChoices;
  capture?: CaptureOptions;
  /** Custom events, each declared with `event()`. */
  events?: Events & CheckEvents<Events, Vendors>;
  /**
   * "auto" reports the first page and each path change. With "manual", call
   * `page()` yourself. Vendors without consent miss that call.
   */
  pages?: "auto" | "manual" | undefined;
  /**
   * "queue" keeps events in memory until the visitor chooses, for each purpose
   * on its own. "drop" skips them. Page views never wait.
   */
  whilePending?: "queue" | "drop" | undefined;
  /**
   * Called once for each distinct problem, 100 at most. Without it, problems are
   * logged to the console.
   */
  onIssue?: ((issue: Issue<Names<Vendors>>) => void) | undefined;
}

/** Only a string is safe to inspect, because an object can run code of the page. */
const readName = (name: Value) => {
  try {
    return isText(name) ? name : "(not a string)";
  } catch {
    return "(not a string)";
  }
};

/**
 * Create one handler for events, page views and consent. It passes each event to
 * every listed vendor that may have it.
 */
export const createOwnside = <
  const Vendors extends Entries,
  const Events extends Readonly<Record<string, AnyEvent>> | undefined = Record<
    never,
    never
  >,
>(
  options: OwnsideOptions<Vendors, Events>
) => {
  const inBrowser = typeof window !== "undefined";
  const capture = options.capture && { ...options.capture };
  const isAutomatic =
    options.pages !== "manual" && capture?.pageViews !== false;
  let monitor: ReturnType<typeof startCapture> | undefined;
  let sampled: boolean | undefined;
  let initial = false;
  /** "unknown" follows a wrong value: nothing is sent and nothing waits. */
  const choices: Record<Purpose, Choice | "unknown"> = {
    marketing: "unknown",
    measurement: "unknown",
  };
  /** How often each purpose lost consent. An event from before a loss is not sent. */
  const losses = { marketing: 0, measurement: 0 };
  const slots: Slot[] = [];
  const customEvents = new Map<string, Schema | Failed>();
  let disposed = false;
  let visit = 0;
  let current: CurrentPage = { reason: "initial", ref: 0 };
  let campaignPage: string | undefined;
  let pages: ReturnType<typeof observePages> | undefined;

  // Problems and activity leave only after the outermost call is complete.
  const activity = createActivity();
  const reporter = createReporter(
    (issue) => {
      if (options.onIssue) {
        // SAFETY: Vendor names in problems come from the listed vendors.
        options.onIssue(issue as Issue<Names<Vendors>>);
      } else {
        console.warn("[ownside]", issue);
      }
    },
    (issue) => activity.write(() => ({ issue, type: "issue" }))
  );
  const { report } = reporter;
  const reportFailure = (
    { code, field, message }: Failed,
    about: Pick<Issue, "event" | "vendor">
  ) =>
    report(
      field === undefined
        ? { ...about, code, message }
        : { ...about, code, field, message }
    );
  const statusOf = ({ client, failure: failed, vendor }: Slot): Status => {
    if (disposed) {
      return "disposed";
    }
    if (vendor.problem) {
      return "failed";
    }
    if (!inBrowser) {
      return "unavailable";
    }
    const choice = choices[vendor.purpose];
    if (choice !== "granted") {
      return choice === "denied" ? "denied" : "waiting";
    }
    if (failed) {
      return "failed";
    }
    return client ? "running" : "waiting";
  };
  const writeStatuses = () => {
    if (!activity.isWatched()) {
      return;
    }
    for (const slot of slots) {
      const status = statusOf(slot);
      if (slot.status !== status) {
        slot.status = status;
        activity.write(() => ({
          status,
          type: "vendor",
          vendor: slot.vendor.name,
        }));
      }
    }
  };
  let depth = 0;
  /** Vendors can call back into Ownside. Only the outermost call reports. */
  const operate = <Result>(run: () => Result): Result => {
    depth += 1;
    try {
      return run();
    } finally {
      depth -= 1;
      if (!depth) {
        writeStatuses();
        reporter.flush();
        activity.deliver();
      }
    }
  };
  const writeOutcome = (
    slot: Slot,
    ref: number,
    outcome: Outcome,
    phase: Extract<Activity, { type: "outcome" }>["phase"] = "first"
  ) =>
    activity.write(() => ({
      outcome,
      phase,
      ref,
      type: "outcome",
      vendor: slot.vendor.name,
    }));
  const discard = (slot: Slot, outcome: Skipped | Failed) => {
    for (const { ref } of slot.queue.splice(0)) {
      writeOutcome(slot, ref, outcome, "discarded");
    }
  };

  // ---------- Configuration ----------

  const addVendor = (vendor: Vendor) => {
    const { name, problem } = vendor;
    if (slots.some((slot) => slot.vendor.name === name)) {
      report({
        code: "invalid_config",
        message: "This vendor is listed twice. Only the first one is used.",
        vendor: name,
      });
      return;
    }
    if (problem) {
      reportFailure(problem, { vendor: name });
    }
    slots.push({
      draining: false,
      forgotten: false,
      hasView: false,
      queue: [],
      revoked: false,
      told: "",
      vendor,
      visit: -1,
    });
  };
  const isReserved = (kind: "event" | "field", name: string) =>
    slots.some(({ vendor }) => vendor.reserves?.(kind, name));
  const checkEvent = (name: string, declared: Value): Schema | Failed => {
    const schema = copyEvent(name, declared);
    if ("message" in schema) {
      return fail("invalid_config", schema.message, schema.field);
    }
    if (isOwnsideEvent(name)) {
      return fail("invalid_config", "Ownside reserves this name.");
    }
    const field = Object.keys(schema.fields).find((key) =>
      isReserved("field", key)
    );
    return field !== undefined || isReserved("event", name)
      ? fail("invalid_config", "A listed vendor reserves this name.", field)
      : schema;
  };
  const addEvent = (name: string, declared: Value) => {
    if (isStandard(name)) {
      report({
        code: "invalid_config",
        event: name,
        message: "This is a standard event. The declaration is ignored.",
      });
      return;
    }
    const checked = checkEvent(name, declared);
    if ("status" in checked) {
      reportFailure(checked, { event: name });
    }
    customEvents.set(name, checked);
  };
  /** Anything but a known choice stops the vendors of that purpose. */
  const choose = (given: Value) => {
    const next = isFields(given)
      ? given
      : { marketing: undefined, measurement: undefined };
    // Only a complete snapshot can restore a purpose to pending.
    const snapshot =
      Object.hasOwn(next, "marketing") && Object.hasOwn(next, "measurement");
    if (!Object.keys(next).length) {
      report({
        code: "invalid_config",
        field: "consent",
        message:
          "Expected an object with marketing, measurement or both. Nothing changed.",
      });
    }
    for (const [purpose, choice] of Object.entries(next)) {
      const field = `consent.${purpose}`;
      if (!isPurpose(purpose)) {
        report({
          code: "invalid_config",
          field,
          message: 'Expected "marketing" or "measurement".',
        });
        continue;
      }
      const known = readChoice(choice, snapshot);
      // Preserve the waiting queue, but never reopen it after a refusal.
      if (
        known === "pending" &&
        (choices[purpose] === "pending" || choices[purpose] === "denied")
      ) {
        continue;
      }
      choices[purpose] = known;
      activity.write(() => ({ choice: known, purpose, type: "consent" }));
      if (known === "unknown") {
        report({
          code: "invalid_config",
          field,
          message: 'Expected "granted" or "denied". It counts as not granted.',
        });
      }
      if (known === "granted") {
        continue;
      }
      losses[purpose] += 1;
      if (purpose === "measurement") {
        monitor?.dispose();
        monitor = undefined;
      }
      for (const slot of slots) {
        if (slot.vendor.purpose === purpose) {
          // A pause stops the client without erasure. Preserve any earlier
          // refusal until the running client has completed cleanup.
          if (slot.revoked !== "refused") {
            slot.revoked = known === "pending" ? "pending" : "refused";
          }
          discard(
            slot,
            skip(known === "denied" ? "consent_denied" : "consent_pending")
          );
        }
      }
    }
  };

  // ---------- Vendors ----------

  const grants = (): Grants => ({
    marketing: choices.marketing === "granted",
    measurement: choices.measurement === "granted",
  });
  /** The client that may send now: allowed without a break, and told of every grant. */
  const ready = ({ client, revoked, told, vendor }: Slot) => {
    if (disposed || revoked || choices[vendor.purpose] !== "granted") {
      return;
    }
    return !client?.updateConsent || told === keyOf(grants())
      ? client
      : undefined;
  };
  const attempt = (
    { vendor }: Slot,
    code: "send_failed" | "withdraw_failed" | "dispose_failed",
    run: () => void
  ) => {
    try {
      run();
      return true;
    } catch (error) {
      report({
        code,
        message: failure("send_failed", error).message,
        vendor: vendor.name,
      });
      return false;
    }
  };
  const close = (slot: Slot, client: Running, isRefused: boolean) => {
    const erased =
      isRefused && attempt(slot, "withdraw_failed", () => client.refuse());
    attempt(slot, "dispose_failed", () => client.dispose());
    return erased;
  };
  /** Tell a running vendor about the other purpose. One that cannot be told stops. */
  const tell = (slot: Slot) => {
    const { client } = slot;
    const next = grants();
    const key = keyOf(next);
    if (!client?.updateConsent || slot.told === key) {
      return;
    }
    // Nothing may be sent while the vendor changes over.
    slot.told = "";
    try {
      client.updateConsent(next);
      slot.told = key;
    } catch (error) {
      slot.client = undefined;
      slot.failure = failure("send_failed", error);
      discard(slot, slot.failure);
      reportFailure(slot.failure, { vendor: slot.vendor.name });
      close(slot, client, slot.revoked === "refused");
    }
  };
  const view = (slot: Slot, page = current) => {
    const client = ready(slot);
    const isRestore = page.reason === "restore";
    // A restored page is news only to a vendor that already counted it.
    if (!client || (slot.visit === visit) !== isRestore) {
      return;
    }
    let counted = false;
    const succeeded = attempt(slot, "send_failed", () => {
      counted = client.page(page.reason);
    });
    if (succeeded) {
      slot.visit = visit;
      slot.hasView = true;
      writeOutcome(
        slot,
        page.ref,
        counted ? { status: "handed_off" } : skip("unsupported_event")
      );
    } else {
      writeOutcome(
        slot,
        page.ref,
        fail("send_failed", "The vendor rejected the page view.")
      );
    }
  };
  const send = (
    { vendor }: Slot,
    client: Running,
    { command, id, name, past }: Sending
  ): Outcome => {
    try {
      client.send(command, id, past);
      return { status: "handed_off" };
    } catch (error) {
      const failed = failure("send_failed", error);
      reportFailure(failed, { event: name, vendor: vendor.name });
      return failed;
    }
  };
  const drain = (slot: Slot) => {
    // A nested call leaves the rest to the first one, so that the order holds.
    if (slot.draining) {
      return;
    }
    slot.draining = true;
    for (
      let client = ready(slot);
      client && slot.queue.length;
      client = ready(slot)
    ) {
      const waiting = slot.queue.shift();
      if (waiting) {
        const outcome = send(slot, client, waiting);
        writeOutcome(slot, waiting.ref, outcome, "after_queue");
      }
    }
    slot.draining = false;
  };
  const startMonitoring = () => {
    if (!capture || monitor || disposed || choices.measurement !== "granted") {
      return;
    }
    const rate = capture.sampleRate ?? 1;
    if (!Number.isFinite(rate) || rate < 0 || rate > 1) {
      report({
        code: "invalid_config",
        field: "capture.sampleRate",
        message: "Expected a sample rate from 0 to 1.",
      });
      sampled = false;
    }
    sampled ??= rate === 1 || (rate > 0 && Math.random() < rate);
    const generation = losses.measurement;
    const currentGrant = () => !disposed && generation === losses.measurement;
    const emit = (event: RumEvent) =>
      operate(() => {
        for (const slot of slots) {
          if (!currentGrant() || slot.vendor.purpose !== "measurement") {
            continue;
          }
          const rum = ready(slot)?.rum;
          if (rum) {
            attempt(slot, "send_failed", () => rum(event));
          }
        }
        if (currentGrant()) {
          try {
            capture.onEvent?.(event);
          } catch (error) {
            reportFailure(failure("send_failed", error), { event: event.name });
          }
        }
      });
    try {
      monitor = startCapture(
        capture,
        sampled,
        initial ? 0 : performance.now(),
        emit
      );
    } catch (error) {
      reportFailure(failure("start_failed", error), {});
      monitor = startCapture(capture, false, 0, emit);
    }
  };
  const start = (slot: Slot) => {
    slot.forgotten = false;
    slot.revoked = false;
    slot.hasView = false;
    const given = grants();
    slot.told = keyOf(given);
    try {
      slot.client = slot.vendor.start(
        given,
        (event) => {
          if (!disposed) {
            operate(() =>
              report({
                code: "send_failed",
                message: "The vendor rejected the call.",
                vendor: slot.vendor.name,
                ...(event !== undefined && { event }),
              })
            );
          }
        },
        slot.vendor.purpose === "measurement" ? monitor?.vitals : undefined
      );
    } catch (error) {
      slot.failure = failure("start_failed", error);
      discard(slot, slot.failure);
      reportFailure(slot.failure, { vendor: slot.vendor.name });
    }
  };

  let isStale = false;
  let syncing = false;
  const stopRefused = () => {
    // Detach every refused client before any clean-up runs, because it can call back.
    const closing: { client: Running; slot: Slot }[] = [];
    for (const slot of slots) {
      if (slot.client && (disposed || slot.revoked)) {
        closing.push({ client: slot.client, slot });
        slot.client = undefined;
      }
    }
    for (const slot of slots) {
      tell(slot);
    }
    for (const { client, slot } of closing) {
      // A sibling's updateConsent or cleanup can turn a pause into a refusal.
      const isRefused = slot.revoked === "refused";
      const erased = close(slot, client, isRefused);
      if (isRefused) {
        slot.forgotten = erased;
      }
    }
  };
  /** Erase before any start, because a vendor that starts can read what another stored. */
  const forgetRefused = () => {
    for (const slot of slots) {
      if (disposed || isStale) {
        return;
      }
      const { vendor } = slot;
      if (
        !vendor.problem &&
        choices[vendor.purpose] === "denied" &&
        !slot.forgotten
      ) {
        slot.forgotten = attempt(slot, "withdraw_failed", () =>
          vendor.forget?.()
        );
      }
    }
  };
  const runGranted = () => {
    for (const slot of slots) {
      // A newer choice starts over, so that running clients are detached first.
      if (disposed || isStale) {
        return;
      }
      const { vendor } = slot;
      if (slot.revoked) {
        slot.failure = undefined;
      }
      if (
        vendor.problem ||
        slot.failure ||
        choices[vendor.purpose] !== "granted"
      ) {
        continue;
      }
      if (!slot.client) {
        start(slot);
      }
      // The view of a changed path covers this vendor too, and its events follow it.
      if (pages?.isMoving()) {
        continue;
      }
      if (isAutomatic) {
        view(slot);
      }
      drain(slot);
    }
  };
  /** A choice made during a pass blocks sending at once. Another pass applies it. */
  const sync = () => {
    if (!inBrowser) {
      return;
    }
    isStale = true;
    if (syncing) {
      return;
    }
    syncing = true;
    while (isStale) {
      isStale = false;
      stopRefused();
      forgetRefused();
      startMonitoring();
      runGranted();
    }
    syncing = false;
  };

  // ---------- Pages ----------

  const writePage = (reason: PageReason): CurrentPage => ({
    reason,
    ref: activity.write(() => ({ reason, type: "page" })),
  });
  const turnTo = (reason: PageReason, held?: Withheld) => {
    if (!inBrowser || disposed) {
      return;
    }
    operate(() => {
      monitor?.flush?.();
      if (disposed) {
        return;
      }
      visit += 1;
      current = writePage(reason);
      for (const slot of slots) {
        const { purpose } = slot.vendor;
        if (
          !held?.refused.includes(purpose) &&
          !held?.pending.includes(purpose)
        ) {
          view(slot);
        }
        drain(slot);
      }
    });
  };
  const restore = () => {
    if (disposed) {
      return;
    }
    operate(() => {
      const page = writePage("restore");
      for (const slot of slots) {
        view(slot, page);
      }
    });
  };
  const rememberCampaign = () => {
    if (campaignOf(location.href)) {
      campaignPage = location.href;
    }
  };

  // ---------- Events ----------

  const prepare = (
    name: string,
    data: Value,
    readId: () => Value
  ): Failed | { envelope: Envelope; removed: string[] } => {
    try {
      const own = customEvents.get(name);
      if (own && "status" in own) {
        return own;
      }
      const isShared = isStandard(name);
      const fields = isShared ? standard[name] : own?.fields;
      if (!fields) {
        return fail(
          "unknown_event",
          "This is not a standard event and is not in events."
        );
      }
      const id = readId();
      if (id !== undefined && !isFilled(id)) {
        return fail("invalid_event", "Expected a non-empty event ID.", "id");
      }
      const read = readEvent(fields, data, isShared && "currency" in fields);
      if ("message" in read) {
        return fail("invalid_event", read.message, read.field);
      }
      return {
        envelope: {
          data: read.data,
          id: id ?? randomId(),
          name,
          shareWith: isShared ? undefined : own?.shareWith,
        },
        removed: read.removed,
      };
    } catch {
      return fail("invalid_event", "Reading the event data threw an error.");
    }
  };
  /** Why an event cannot go to this vendor, neither now nor after a grant. */
  const obstacle = (
    slot: Slot,
    begun: typeof losses
  ): Skipped | Failed | undefined => {
    const { problem, purpose } = slot.vendor;
    const choice = choices[purpose];
    if (disposed) {
      return skip("disposed");
    }
    if (problem) {
      return problem;
    }
    if (!inBrowser) {
      return skip("unavailable");
    }
    if (choice === "unknown") {
      return skip("consent_pending");
    }
    if (choice === "denied" || losses[purpose] !== begun[purpose]) {
      return skip("consent_denied");
    }
    return choice === "granted" ? slot.failure : undefined;
  };
  const enqueue = (slot: Slot, waiting: Waiting): Outcome => {
    const limit = slot.vendor.queueLimit ?? maxWaiting;
    if (slot.queue.length >= limit) {
      report({
        code: "queue_full",
        event: waiting.name,
        message: `${limit} events already wait for this vendor, so this one is dropped.`,
        vendor: slot.vendor.name,
      });
      return skip("queue_full");
    }
    slot.queue.push(waiting);
    return { status: "queued" };
  };
  const deliver = (
    slot: Slot,
    envelope: Envelope,
    begun: typeof losses,
    ref: number,
    held?: Withheld
  ): Outcome => {
    const before = obstacle(slot, begun);
    if (before) {
      return before;
    }
    if (
      options.whilePending === "drop" &&
      held?.pending.includes(slot.vendor.purpose)
    ) {
      return skip("consent_pending");
    }
    const command = slot.vendor.prepare(envelope);
    const { id, name } = envelope;
    // Mapping reads the options of the site, which can call back and change the choice.
    const after = obstacle(slot, begun);
    if (after) {
      return after;
    }
    if ("status" in command) {
      if (command.status === "failed") {
        reportFailure(command, { event: name, vendor: slot.vendor.name });
      }
      return command;
    }
    const client = ready(slot);
    const isBehind =
      slot.draining ||
      slot.queue.length > 0 ||
      (!slot.hasView && pages?.isMoving());
    if (client && !isBehind) {
      return send(slot, client, { command, id, name });
    }
    // The visitor has not chosen, or a vendor called back during a consent change.
    if (!client && options.whilePending === "drop") {
      return skip(
        choices[slot.vendor.purpose] === "pending"
          ? "consent_pending"
          : "unavailable"
      );
    }
    rememberCampaign();
    return enqueue(slot, {
      command,
      id,
      name,
      past: {
        campaignPage,
        page: location.href,
        time: Date.now(),
        title: document.title,
      },
      ref,
    });
  };
  const each = <Result>(read: (slot: Slot) => Result) =>
    // SAFETY: There is one slot for each listed vendor, under its own name.
    Object.fromEntries(
      slots.map((slot) => [slot.vendor.name, read(slot)])
    ) as PerVendor<Vendors, Result>;

  // ---------- Start ----------

  let releases: (() => void)[] = [];
  operate(() => {
    const listed: Entries = options.vendors;
    for (const vendor of listed) {
      if (vendor) {
        addVendor(vendor);
      }
    }
    // SAFETY: Every declaration is checked before it is used.
    const declared = fieldsOf(options.events as Value);
    for (const [name, given] of Object.entries(declared)) {
      addEvent(name, given);
    }
    choose({
      marketing: undefined,
      measurement: undefined,
      // SAFETY: Every choice is checked before it is used.
      ...fieldsOf(options.consent as Value),
    });
    if (!inBrowser) {
      return;
    }
    rememberCampaign();
    if (isAutomatic) {
      current = writePage("initial");
      pages = observePages({
        address: rememberCampaign,
        restore,
        route: () => turnTo("route"),
      });
    }
    releases = slots
      .filter(({ vendor }) => !vendor.problem)
      .map(({ vendor }) =>
        claimAccount(vendor.account, route, (other) =>
          operate(() =>
            report({
              code: "loaded_twice",
              message:
                other === route
                  ? "Another createOwnside() loads this account too, so events may count twice. Create it once, or dispose() of the first one."
                  : `${other} loads this account too, so events may count twice. Remove ${other}. If you need its full API, remove this vendor from vendors instead.`,
              vendor: vendor.name,
            })
          )
        )
      );
    initial = choices.measurement === "granted";
    sync();
    initial = false;
  });

  const handler = {
    /**
     * Update the visitor's choices. A refusal clears the waiting queue and
     * requests each affected client’s own withdrawal and cleanup. Pass a
     * full snapshot to pause a pending purpose without erasing its identity.
     */
    consent(
      next: ConsentChoices | Partial<Record<Purpose, "granted" | "denied">>
    ) {
      if (disposed) {
        return;
      }
      operate(() => {
        // SAFETY: Every choice is checked before it is used.
        choose(next as Value);
        sync();
      });
    },
    /** Stop every vendor and delete waiting events. Call it on a hot reload. */
    dispose() {
      if (disposed) {
        return;
      }
      operate(() => {
        disposed = true;
        monitor?.dispose();
        monitor = undefined;
        pages?.dispose();
        for (const release of releases) {
          release();
        }
        for (const slot of slots) {
          discard(slot, skip("disposed"));
        }
        sync();
      });
    },
    /** Report a page view, for `pages: "manual"`. */
    page: (replay?: ReplayOptions) => turnTo("manual", readWithheld(replay)),
    status: () => each(statusOf),
    /** Send an event to every vendor that may have it. Never throws. */
    track<Name extends keyof Catalog<Events> & string>(
      name: Name,
      ...[data, settings]: TrackArguments<DataFor<Catalog<Events>, Name>>
    ): Receipt<Vendors> {
      if (disposed) {
        return { id: "", vendors: each(() => skip("disposed")) };
      }
      return operate(() => {
        const begun = { ...losses };
        const held = readWithheld(settings);
        for (const purpose of held?.refused ?? []) {
          begun[purpose] = -1;
        }
        const event = readName(name);
        // SAFETY: Every field is checked before it is used.
        const prepared = prepare(event, data as Value, () => settings?.id);
        const isInvalid = "status" in prepared;
        const id = isInvalid ? "" : prepared.envelope.id;
        const ref = activity.write(() => ({
          fields: isInvalid ? [] : Object.keys(prepared.envelope.data),
          id,
          name: event,
          type: "event",
        }));
        if (isInvalid) {
          reportFailure(prepared, { event });
        } else {
          for (const field of prepared.removed) {
            report({
              code: "field_removed",
              event,
              field,
              message:
                "This field is not declared or not valid, so it was removed.",
            });
          }
        }
        const vendors = each((slot) => {
          const outcome = isInvalid
            ? prepared
            : deliver(slot, prepared.envelope, begun, ref, held);
          writeOutcome(slot, ref, outcome);
          return outcome;
        });
        return { id, vendors };
      });
    },
  };
  const typed: typeof handler & HasCatalog<Catalog<Events>> = handler;
  return typed;
};
