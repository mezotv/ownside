export class ReviewServiceError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ReviewServiceError";
  }
}
