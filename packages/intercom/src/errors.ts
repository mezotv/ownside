import { fieldsOf, listOf, parseFields, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Services } from "./services.js";

interface Refusal {
  status: number;
  value: Value;
}

/** Code that `onError` reports: the service's own code, the status or the network. */
export const codeOf = (answer: Refusal | undefined) => {
  if (!answer) {
    return "network";
  }
  const text = textOf(answer.value);
  const body = fieldsOf(text ? parseFields(text) : answer.value);
  return (
    textOf(fieldsOf(listOf(body.errors)[0]).code) ?? `http_${answer.status}`
  );
};

interface Failure {
  /** Command of the page that failed. */
  method?: string;
  what: string;
  type: string;
  /** What could not be loaded. */
  target?: Fields;
}
/** Tell `onError` callbacks what failed. */
export const reportFailure = (
  emit: Services["emit"],
  { method, target, type, what }: Failure,
  code: string
) =>
  // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
  emit("error", {
    type,
    ...(method && { method }),
    message: `Intercom Messenger failed to ${what}`,
    data: { code, ...target },
  });
