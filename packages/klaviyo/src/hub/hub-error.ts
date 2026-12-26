/** The service refused a request, or did not answer. */
export class HubError extends Error {
  override readonly name = "HubError";
  readonly status: number;
  /** How many seconds the service wants to rest. */
  readonly wait: number | undefined;

  constructor(status: number, detail: string, wait?: number) {
    super(detail || `The Customer Hub answered with ${status}`);
    this.status = status;
    this.wait = wait;
  }
}
