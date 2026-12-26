export class HeadlessModeError extends Error {
  constructor(method: string) {
    super(`HeadlessModeError: ${method} is not available in headless mode`);
    this.name = "HeadlessModeError";
  }
}
