/** The messaging service refused a request. */
export class ServiceError extends Error {
  override name = "ServiceError";
  readonly status: number;
  readonly code: string;
  readonly reason: string;
  constructor(status: number, code: string, reason: string) {
    super(String(status));
    this.status = status;
    this.code = code;
    this.reason = reason;
  }
}
