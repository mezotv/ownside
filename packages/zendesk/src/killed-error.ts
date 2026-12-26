/** Zendesk switched this messenger off. */
export class KilledError extends Error {
  override name = "KilledError";
}
