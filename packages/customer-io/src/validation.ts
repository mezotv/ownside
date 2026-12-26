import { everyEvent } from "@ownside/analytics-js/plugin";
import type { Plugin } from "@ownside/analytics-js/plugin";
import { isFields, isText } from "@ownside/analytics-js/values";

/** Names the part of an event that the collection endpoint would refuse. */
export class ValidationError extends Error {
  readonly field: string;
  constructor(field: string, message: string) {
    super(message);
    this.name = "ValidationError";
    this.field = field;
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
    const { anonymousId, groupId, previousId, type, userId } = event;
    if (type === "track" && !isText(event.event)) {
      throw new ValidationError("event", "Event is not a string");
    }
    if (type !== "alias" && !isFields(event.properties ?? event.traits)) {
      throw new ValidationError("properties", "properties is not an object");
    }
    if (!isText(userId ?? anonymousId ?? groupId ?? previousId)) {
      throw new ValidationError("userId", "Missing userId or anonymousId");
    }
    return context;
  }),
};
