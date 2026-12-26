import type { Fields } from "@ownside/core/values";
import { textOf } from "@ownside/core/values";

/** The store refused the login that it was asked for. */
export class LoginError extends Error {
  readonly email: string;
  override readonly name = "LoginError";
  readonly needsCode: boolean;
  readonly status: number;

  constructor(status: number, reply: Fields = {}) {
    super(textOf(reply.message) || "The store did not log the customer in");
    this.email = textOf(reply.email) ?? "";
    this.needsCode = reply.needs_verification === true;
    this.status = status;
  }
}
