import { readStorage, writeStorage } from "@ownside/core/storage";

import type { Host } from "./host.js";
import { createId } from "./identifiers.js";
import { storageName } from "./persistence.js";
import { isEmpty, parseJson, recordOf, stringify, textOf } from "./values.js";
import type { Properties } from "./values.js";

export interface VisitorTraits {
  name?: string;
  email?: string;
}
export type WidgetState = "closed" | "open";

/** Names that older versions kept among the visitor's properties. */
const earlier = {
  session: "$conversations_widget_session_id",
  state: "$conversations_widget_state",
  ticket: "$conversations_ticket_id",
  traits: "$conversations_user_traits",
} as const;

export const readTraits = (value: Properties): VisitorTraits | undefined => {
  const name = textOf(value.name);
  const email = textOf(value.email);
  return name || email
    ? { ...(name && { name }), ...(email && { email }) }
    : undefined;
};
const stateOf = (value: Properties[string]): WidgetState | undefined =>
  value === "open" || value === "closed" ? value : undefined;

const fromEarlier = (source: Properties): Properties | undefined => {
  const session = textOf(source[earlier.session]);
  if (!session) {
    return;
  }
  const ticket = textOf(source[earlier.ticket]);
  const state = stateOf(source[earlier.state]);
  const traits = readTraits(recordOf(source[earlier.traits]));
  return {
    widgetSessionId: session,
    ...(ticket && { ticketId: ticket }),
    ...(state && { widgetState: state }),
    ...(traits && { userTraits: { ...traits } }),
  };
};

const keyFor = (token: string) => `ph_conv_${token}`;
export const forgetConversation = (token: string) =>
  writeStorage("localStorage", keyFor(token), null);

/** What this browser remembers about its conversations. */
export class ConversationState {
  readonly #host: Host;
  readonly #key: string;
  #saved: Properties;
  /** Whether this page created the widget session. */
  isNew = false;

  constructor(host: Host) {
    this.#host = host;
    this.#key = keyFor(host.config.token);
    this.#saved = this.#read();
    if (!textOf(this.#saved.widgetSessionId)) {
      this.#migrate();
    }
  }
  #read() {
    return this.#host.persistence.disabled
      ? {}
      : recordOf(parseJson(readStorage("localStorage", this.#key)));
  }
  #migrate() {
    const { config, persistence } = this.#host;
    if (persistence.disabled) {
      return;
    }
    const kept = fromEarlier(persistence.props);
    const found =
      kept ??
      fromEarlier(
        recordOf(parseJson(readStorage("localStorage", storageName(config))))
      );
    if (found) {
      this.#update(found);
    }
    if (kept) {
      persistence.unregister(...Object.values(earlier));
    }
  }
  #update(changes: Properties) {
    // Another tab may have written since this tab last read.
    this.#saved = { ...this.#saved, ...this.#read(), ...changes };
    for (const [name, value] of Object.entries(changes)) {
      if (value === undefined) {
        Reflect.deleteProperty(this.#saved, name);
      }
    }
    if (!this.#host.persistence.disabled) {
      writeStorage("localStorage", this.#key, stringify(this.#saved));
    }
  }

  get sessionId() {
    const known = textOf(this.#saved.widgetSessionId);
    if (known) {
      return known;
    }
    const id = createId();
    this.isNew = true;
    this.#update({ widgetSessionId: id });
    return id;
  }
  set sessionId(id: string) {
    this.isNew = false;
    this.#update({ widgetSessionId: id });
  }
  get ticketId() {
    return textOf(this.#saved.ticketId) || undefined;
  }
  set ticketId(id: string | undefined) {
    if (id !== this.ticketId) {
      this.#update({ ticketId: id });
    }
  }
  get widget() {
    return stateOf(this.#saved.widgetState);
  }
  set widget(state: WidgetState | undefined) {
    this.#update({ widgetState: state });
  }
  get traits() {
    return readTraits(recordOf(this.#saved.userTraits));
  }
  set traits(traits: VisitorTraits | undefined) {
    this.#update({ userTraits: traits && { ...traits } });
  }
  clear() {
    if (!isEmpty(this.#saved)) {
      this.#saved = {};
      writeStorage("localStorage", this.#key, null);
    }
  }
}
