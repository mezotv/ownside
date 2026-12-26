let depth = 0;

/** Start one of the client's own requests, which the client must not measure. */
export const asOwnRequest = <Result>(start: () => Result) => {
  depth += 1;
  try {
    return start();
  } finally {
    depth -= 1;
  }
};
/** Whether the request that starts now belongs to a client. */
export const isOwnRequest = () => depth > 0;
