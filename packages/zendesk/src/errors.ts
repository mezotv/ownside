import { textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

/** A command that failed, with the reason that Zendesk documents. */
export class ZendeskError extends Error {
  override name = "ZendeskError";
  readonly type: string;
  readonly reason: string;
  constructor({ message, reason, type }: Fields) {
    super(textOf(message) ?? "The command failed");
    this.type = textOf(type) ?? "";
    this.reason = textOf(reason) ?? "";
  }
}
