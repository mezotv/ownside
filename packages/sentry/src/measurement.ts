import type { Span } from "./quiet-span.js";

/** Attach a number to the transaction that a span belongs to. */
export const addMeasurement = (
  span: Span | undefined,
  name: string,
  value: number,
  unit: string
) => {
  span?.root.addEvent(name, {
    "sentry.measurement_unit": unit,
    "sentry.measurement_value": value,
  });
};
