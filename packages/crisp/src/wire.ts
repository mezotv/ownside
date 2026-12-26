import { textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import type { Scope } from "@ownside/widget/scope";

import type { CrispOptions } from "./options.js";
import type { Signer } from "./signature.js";
import type { Socket } from "./socket.js";
import type { Tickets } from "./ticket.js";

/** What every feature of one running session shares. */
export interface Wire {
  options: CrispOptions;
  scope: Scope;
  sign: Signer;
  signal: AbortSignal;
  socket: Socket;
  tickets: Tickets;
  /** The main session. Child conversations have their own IDs. */
  session: { id: string; hash?: string };
}

/** The main session is implied on the wire. Only child sessions are named. */
export const childField = (wire: Wire, session: string): Fields =>
  session === wire.session.id ? {} : { session_id: session };
export const sessionOf = (wire: Wire, data: Fields) =>
  textOf(data.session_id) ?? wire.session.id;
