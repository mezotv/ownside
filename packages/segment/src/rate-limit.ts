/** The service asked the client to wait. */
export class RateLimitError extends Error {
  readonly delay: number;
  constructor(status: number, delay: number) {
    super(`Rate limit exceeded: ${status}`);
    this.name = "RateLimitError";
    this.delay = delay;
  }
}
