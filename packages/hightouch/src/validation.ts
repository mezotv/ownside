import { everyEvent } from "@ownside/analytics-js/plugin";
import type { Plugin } from "@ownside/analytics-js/plugin";
import { isFields, isPresent, isText } from "@ownside/analytics-js/values";

/** Names the part of an event that the collection endpoint would refuse. */
export class ValidationError extends Error {
  readonly field: string;
  constructor(field: string, problem: string) {
    super(`${field} ${problem}`);
    this.field = field;
    this.name = "ValidationError";
  }
}

/** Refuse incomplete events. As in the original, a refused event is retried. */
export const eventValidation: Plugin = {
  isLoaded: () => true,
  load: () => Promise.resolve(),
  name: "Event Validation",
  type: "before",
  version: "1.0.0",
  ...everyEvent((context) => {
    const { event } = context;
    if (event.type === "track" && !isText(event.event)) {
      throw new ValidationError(".event", "is not a string");
    }
    if (event.type !== "alias" && !isFields(event.properties ?? event.traits)) {
      throw new ValidationError(".properties", "is not an object");
    }
    const id =
      event.userId ?? event.anonymousId ?? event.groupId ?? event.previousId;
    if (!isPresent(id)) {
      const field = ".userId/anonymousId/previousId/groupId";
      throw new ValidationError(field, "is nil");
    }
    return context;
  }),
};
