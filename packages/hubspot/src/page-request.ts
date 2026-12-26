import { request as send } from "@ownside/core/request";
import type { PageRequest } from "@ownside/core/request";

/** Send a request, unless the visitor has withdrawn what permitted it. */
export const request = (options: PageRequest) =>
  options.signal?.aborted
    ? Promise.resolve({ status: 0, text: "" })
    : send(options);
