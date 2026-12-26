/** The service will never accept this request. */
export class NonRetryableError extends Error {
  constructor(status: number) {
    super(`Non-retryable error: ${status}`);
    // Applications compare this name.
    this.name = "NonRetryableError";
  }
}
