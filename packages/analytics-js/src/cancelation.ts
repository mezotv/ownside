/** Thrown to stop one event. Set retry to false to discard it. */
export class ContextCancelation {
  readonly reason: string;
  readonly retry: boolean;
  readonly type: string;
  constructor({
    reason = "",
    retry = true,
    type = "plugin Error",
  }: { reason?: string; retry?: boolean; type?: string } = {}) {
    this.reason = reason;
    this.retry = retry;
    this.type = type;
  }
}

export type Failure = Error | ContextCancelation;
export const failureFrom = <Reason>(reason: Reason): Failure =>
  reason instanceof Error || reason instanceof ContextCancelation
    ? reason
    : new Error(String(reason));

export const cancelEvent = (reason?: Failure): never => {
  throw reason ?? new ContextCancelation({ reason: "Context Cancel" });
};
