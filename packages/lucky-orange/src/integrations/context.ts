import type { Fields } from "@ownside/core/values";

import type { Context } from "../context.js";
import type { Events } from "../events.js";
import type { Visitor } from "../visitor.js";

export interface IntegrationContext extends Context {
  /** The settings of this integration. */
  about: Fields;
  events: Events;
  visitor: Visitor;
}
