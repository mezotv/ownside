export class CartError extends Error {
  /** Whether the store said that the product cannot be bought. */
  readonly isRefusal: boolean;

  constructor(message: string, isRefusal = false) {
    super(message);
    this.isRefusal = isRefusal;
    this.name = "CartError";
  }
}
