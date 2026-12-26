import { BlockedByConsentError } from "./failures.js";
import { rememberTargets } from "./identity-storage.js";
import { HubSession } from "./session.js";
import type { HubCommand, RegisterCommand } from "./types.js";
import { isCommand } from "./validation.js";

/** A hub that keeps its clients while consent is withdrawn and granted again. */
export class Hub {
  private readonly registrations: RegisterCommand[] = [];
  private session: HubSession | undefined;

  get length() {
    return this.session?.length ?? 0;
  }
  start(signal: AbortSignal) {
    const session = new HubSession(signal);
    this.session = session;
    for (const command of this.registrations) {
      session.push(command);
    }
    signal.addEventListener(
      "abort",
      () => {
        this.session = undefined;
      },
      { once: true }
    );
  }
  push(...commands: HubCommand[]) {
    for (const command of commands) {
      if (command?.type === "register_client" && isCommand(command)) {
        this.registrations.push(command);
      }
      if (command?.type === "resolve" && isCommand(command)) {
        rememberTargets(command.onSuccess);
      }
      if (this.session) {
        this.session.push(command);
      } else if (
        isCommand(command) &&
        (command.type === "nonid" || command.type === "resolve")
      ) {
        command.onFailure?.(new BlockedByConsentError());
      }
    }
    return this.length;
  }
  async settled() {
    await this.session?.settled();
  }
}
