import { quietly } from "@ownside/core/async";
import { every, later } from "@ownside/core/client";
import { randomId } from "@ownside/core/crypto";
import type { Fields, Value } from "@ownside/core/values";

import { registrationOf } from "./commands.js";
import type { Registration, TriggerRules } from "./commands.js";
import {
  BlockedByConsentError,
  liveConnectError,
  asError,
  failureReporter,
} from "./failures.js";
import type { FailureContext } from "./failures.js";
import { ClientHandler } from "./handler.js";
import type { SharedState } from "./handler.js";
import { IdentityPool } from "./identity-pool.js";
import { forgetIdentity } from "./identity-storage.js";
import { pageDetails } from "./page.js";
import { ConsentManager, consentFrom, isPrivate } from "./privacy.js";
import type { Consent } from "./privacy.js";
import { syncPartners } from "./sync.js";
import type { SyncMember } from "./sync.js";
import type {
  ClientRef,
  CollectCommand,
  DebugCommand,
  HubCommand,
  HubEntry,
  LogCommand,
  RegisterCommand,
} from "./types.js";
import { isCommand, plainEvent } from "./validation.js";

const syncDelay = 250;
const sideChannelDelay = 1000;
const longestLog = 1000;
const id5Partner = "538";

interface Id5Data extends Fields {
  id5: Value;
  linkType: Value;
}
interface Id5Status {
  getLinkType: () => Value;
  getUserId: () => Value;
}
interface Id5Host extends Window {
  ID5?: {
    init: (options: { partnerId: string }) => {
      onUpdate: (updated: (status: Id5Status) => void) => void;
    };
  };
}
/** An entry of `window.liQ_instances`, by which several tags on a page find each other. */
interface Instance {
  config?: Partial<Registration>;
  eventBus: { once: (name: string, listener: () => void) => void };
}
interface InstanceHost extends Window {
  liQ_instances?: Instance[];
}

type InternalCommand =
  | { type: "attempt_auto_collect"; clientRef: ClientRef; generation: number }
  | {
      type: "collect_to_side_channel";
      clientRef: ClientRef;
      generation?: number;
    }
  | { type: "consent_change" }
  | { type: "launch_sync_container" }
  | { type: "new_id5_available"; data: Id5Data };

/** Runs the commands of every client on the page, one at a time. */
export class HubSession {
  private cancelSync: (() => void) | undefined;
  private readonly clients = new Map<ClientRef, ClientHandler>();
  private readonly entries: HubEntry[] = [];
  private firstClient: Registration | undefined;
  private hasCollected = false;
  private hasSynced = false;
  private hasId5 = false;
  /** The page's last signal, which the queue may not have reached yet. */
  private latest: Consent | undefined;
  private readonly manager: ConsentManager;
  private readonly queue: (HubCommand | InternalCommand)[] = [];
  private readonly report: ReturnType<typeof failureReporter>;
  private running: Promise<void> | undefined;
  private readonly shared: SharedState;
  private readonly signal: AbortSignal;
  private readonly syncing = new AbortController();

  constructor(signal: AbortSignal) {
    const page = pageDetails();
    this.signal = signal;
    this.report = failureReporter(signal, page);
    this.shared = {
      domains: new Set(),
      failed: (error, context) => this.failed(error, context),
      page,
      pageViewId: randomId(),
      pool: new IdentityPool(),
      signal,
    };
    this.manager = new ConsentManager(signal, (consent) => {
      this.latest = consent;
      if (isPrivate(consent)) {
        // A refusal does not wait for the command that is running.
        this.changeConsent(consent);
      }
      this.enqueue({ type: "consent_change" });
    });
    signal.addEventListener(
      "abort",
      () => {
        this.syncing.abort();
        for (const command of this.queue.splice(0)) {
          quietly(HubSession.refuse(command));
        }
      },
      { once: true }
    );
  }
  /** Tell a lookup that never ran, after the work that ended the session. */
  private static async refuse(command: HubCommand | InternalCommand) {
    await Promise.resolve();
    if (command.type === "nonid" || command.type === "resolve") {
      command.onFailure?.(new BlockedByConsentError());
    }
  }
  get length() {
    return this.queue.length;
  }
  push(command: HubCommand) {
    if (isCommand(command)) {
      this.enqueue(command);
    } else {
      this.failed(
        liveConnectError(
          "MalformedCommandError",
          "hub received malformed command"
        )
      );
    }
  }
  /** Wait until no command is queued or running. */
  async settled() {
    await this.running;
  }
  private log(entry: Omit<HubEntry, "timestamp">) {
    this.entries.push({ ...entry, timestamp: new Date() });
    if (this.entries.length > longestLog) {
      this.entries.shift();
    }
  }
  private failed(error: Error, context: FailureContext = {}) {
    if (!this.signal.aborted) {
      this.log({ error, level: "error", message: error.message });
      if (this.isPermitted) {
        this.report(error, { wrapperName: "hub", ...context });
      }
    }
  }
  /** Whether the page's signals and at least one client allow automatic requests. */
  private get isPermitted() {
    return (
      (!this.latest || !isPrivate(this.latest)) &&
      (this.clients.size === 0 || this.isOpen)
    );
  }
  private enqueue(command: HubCommand | InternalCommand) {
    if (this.signal.aborted) {
      quietly(HubSession.refuse(command));
      return;
    }
    this.queue.push(command);
    this.running ??= this.drain();
  }
  private async drain() {
    // Commands of the same task are queued before the first one runs.
    await Promise.resolve();
    for (
      let command = this.queue.shift();
      command && !this.signal.aborted;
      command = this.queue.shift()
    ) {
      try {
        // Each command can depend on the state that the previous one left.
        // oxlint-disable-next-line no-await-in-loop
        await this.run(command);
      } catch (error) {
        this.failed(
          liveConnectError(
            "CommandExecutionError",
            "Failed to execute command",
            asError(error instanceof Error ? error : String(error))
          )
        );
      }
    }
    this.running = undefined;
  }
  private async run(command: HubCommand | InternalCommand) {
    this.log({
      level: "info",
      message: `hub received command of type ${command.type}`,
    });
    switch (command.type) {
      case "attempt_auto_collect": {
        await this.autoCollect(command.clientRef, command.generation);
        break;
      }
      case "collect": {
        await this.collect(command);
        break;
      }
      case "collect_to_side_channel": {
        const { generation } = command;
        const client = this.clientFor(command.clientRef);
        if (generation === undefined || generation === client?.generation) {
          await client?.collectSideChannel();
        }
        break;
      }
      case "consent_change": {
        if (this.latest) {
          this.changeConsent(this.latest);
        }
        break;
      }
      case "debug": {
        this.debug(command);
        break;
      }
      case "launch_sync_container": {
        this.sync();
        break;
      }
      case "log": {
        this.addLog(command);
        break;
      }
      case "new_id5_available": {
        this.addId5(command.data);
        break;
      }
      case "nonid": {
        await this.clientFor(command.clientRef)?.resolveNonId(command);
        break;
      }
      case "register_client": {
        await this.register(command);
        break;
      }
      default: {
        await this.clientFor(command.clientRef)?.resolve(command);
      }
    }
  }
  private clientFor(clientRef: ClientRef) {
    const client = this.clients.get(clientRef);
    if (!client) {
      this.failed(
        liveConnectError(
          "UnknownClientError",
          "Client passed an unknown client ref"
        )
      );
    }
    return client;
  }
  private debug({ onEvents, onHub }: DebugCommand) {
    onEvents?.([...this.entries]);
    onHub?.({
      hasAutoCollected: () => this.hasCollected,
      hasSyncContainerFired: () => this.hasSynced,
    });
  }
  private addLog(command: LogCommand) {
    const { cause, level, message, name } = command;
    if (level === "error") {
      this.failed(
        liveConnectError(name ?? "Error", message, cause),
        command.context
      );
    } else {
      this.log({ level, message });
    }
  }

  private async register(command: RegisterCommand) {
    const registration = registrationOf(command);
    const { clientRef } = registration;
    if (this.clients.has(clientRef)) {
      this.failed(
        liveConnectError(
          "DuplicateClientRegisterError",
          "Received duplicate registration for the same ref"
        )
      );
      return;
    }
    this.firstClient ??= registration;
    const consent = registration.consent
      ? consentFrom(registration.consent)
      : await this.pageConsent();
    if (this.signal.aborted) {
      return;
    }
    const client = new ClientHandler(registration, consent, this.shared);
    this.clients.set(clientRef, client);
    this.forgetPrivate();
    this.scheduleSync();
    if (registration.id5CollectionSettings.enabled) {
      this.watchId5(registration.id5CollectionSettings.pollingInterval);
    }
    this.watchPage(client.rules.triggers, clientRef);
    this.startClient(client, clientRef);
  }
  /** The page's current consent, which can differ from its first answer. */
  private async pageConsent() {
    const loaded = await this.manager.load();
    this.latest ??= loaded;
    return this.latest;
  }
  /** Work that starts again whenever consent changes. */
  private startClient(client: ClientHandler, clientRef: ClientRef) {
    const { generation, registration, rules } = client;
    client.readPartners();
    if (Object.values(rules.extraction).some((names) => names.length > 0)) {
      later(this.signal, sideChannelDelay, () =>
        this.enqueue({ clientRef, generation, type: "collect_to_side_channel" })
      );
    }
    const { delay, enabled } = registration.autoCollectSettings;
    if (enabled) {
      later(this.signal, delay, () =>
        this.enqueue({ clientRef, generation, type: "attempt_auto_collect" })
      );
    }
  }
  private changeConsent(consent: Consent) {
    for (const [clientRef, client] of this.clients) {
      if (!client.registration.consent) {
        const wasPrivate = isPrivate(client.consent);
        client.updateConsent(consent);
        this.startClient(client, clientRef);
        if (wasPrivate && !isPrivate(consent)) {
          this.scheduleSync();
        }
      }
    }
    this.forgetPrivate();
  }
  private get isOpen() {
    return [...this.clients.values()].some(
      ({ consent }) => !isPrivate(consent)
    );
  }
  /** Delete identifiers when no client on the page may use them. */
  private forgetPrivate() {
    if (!this.isOpen) {
      if (this.hasSynced) {
        this.syncing.abort();
      }
      document.querySelector("#li_sync_frame")?.remove();
      this.shared.pool.clear();
      forgetIdentity([...this.shared.domains]);
      this.shared.domains.clear();
    }
  }

  private async autoCollect(clientRef: ClientRef, generation: number) {
    const client = this.clientFor(clientRef);
    if (
      !client ||
      isPrivate(client.consent) ||
      client.generation !== generation ||
      this.hasCollected
    ) {
      return;
    }
    this.hasCollected = true;
    const isQueued = this.queue.some(({ type }) => type === "collect");
    if (!this.pageHasCollected() && !isQueued) {
      this.announce();
      await client.collect({});
    }
  }
  private async collect({ clientRef, sourceEvent }: CollectCommand) {
    const client = this.clientFor(clientRef);
    const event = plainEvent(sourceEvent);
    if (client && event) {
      this.announce();
      await client.collect(event);
    }
  }
  /** Whether any LiveIntent tag on this page has sent an event. */
  private pageHasCollected() {
    const host: InstanceHost = window;
    let collected = false;
    const mark = () => {
      collected = true;
    };
    host.liQ_instances ??= [];
    try {
      for (const { eventBus } of host.liQ_instances) {
        eventBus.once("pre_lips", mark);
      }
    } catch (error) {
      this.failed(
        liveConnectError(
          "LiQInstancesError",
          "Error while checking if collect has been called globally",
          asError(error instanceof Error ? error : String(error))
        )
      );
    }
    return collected;
  }
  private announce() {
    if (this.pageHasCollected()) {
      return;
    }
    const host: InstanceHost = window;
    const instance: Instance = {
      config: this.firstClient ?? {},
      eventBus: {
        once(name, listener) {
          if (name === "pre_lips") {
            listener();
          }
        },
      },
    };
    host.liQ_instances?.push(instance);
    this.signal.addEventListener(
      "abort",
      () => {
        const index = host.liQ_instances?.indexOf(instance) ?? -1;
        if (index !== -1) {
          host.liQ_instances?.splice(index, 1);
        }
        if (host.liQ_instances?.length === 0) {
          delete host.liQ_instances;
        }
      },
      { once: true }
    );
  }

  private scheduleSync() {
    this.cancelSync?.();
    this.cancelSync = later(this.signal, syncDelay, () =>
      this.enqueue({ type: "launch_sync_container" })
    );
  }
  private sync() {
    const members = [...this.clients.values()]
      .map((client) => client.syncMember())
      .filter((member): member is SyncMember => member !== undefined);
    if (members.length > 0 && !this.hasSynced) {
      this.hasSynced = true;
      quietly(syncPartners(this.syncing.signal, members));
    }
  }

  private watchPage({ pageEvents }: TriggerRules, clientRef: ClientRef) {
    const { signal } = this;
    const send = () =>
      this.enqueue({ clientRef, type: "collect_to_side_channel" });
    const subscribe = () => {
      for (const { eventSourceCssSelector, eventType } of pageEvents) {
        try {
          for (const element of document.querySelectorAll(
            eventSourceCssSelector
          )) {
            element.addEventListener(eventType, send, { signal });
          }
        } catch (error) {
          this.failed(
            liveConnectError(
              "SubscribeToPageEventsError",
              "Failed to subscribe listener",
              asError(error instanceof Error ? error : String(error))
            )
          );
        }
      }
    };
    if (pageEvents.length === 0) {
      return;
    }
    if (document.readyState === "loading") {
      document.addEventListener("DOMContentLoaded", subscribe, {
        once: true,
        signal,
      });
    } else {
      subscribe();
    }
  }
  /** Wait for the page's own ID5 library. This package never loads it. */
  private watchId5(interval: number) {
    if (this.hasId5) {
      return;
    }
    this.hasId5 = true;
    const host: Id5Host = window;
    const updated = (status: Id5Status) => {
      const data = { id5: status.getUserId(), linkType: status.getLinkType() };
      this.enqueue({ data, type: "new_id5_available" });
    };
    const connect = () => {
      const { ID5: library } = host;
      if (!library || !this.isPermitted) {
        return false;
      }
      try {
        library.init({ partnerId: id5Partner }).onUpdate(updated);
      } catch (error) {
        this.failed(
          liveConnectError(
            "Id5RegisterError",
            "Failed to register to id5 api",
            asError(error instanceof Error ? error : String(error))
          )
        );
      }
      return true;
    };
    if (!connect()) {
      const stop = every(this.signal, interval, () => {
        if (connect()) {
          stop();
        }
      });
    }
  }
  private addId5(data: Id5Data) {
    if (this.isOpen) {
      this.shared.pool.id5 = data;
    }
    for (const [clientRef, client] of this.clients) {
      if (
        !isPrivate(client.consent) &&
        client.rules.triggers.onId5Change.enabled
      ) {
        this.enqueue({ clientRef, type: "collect_to_side_channel" });
      }
    }
  }
}
