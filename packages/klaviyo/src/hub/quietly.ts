/** Do work that nothing depends on. A failure leaves nothing. */
export const quietly = async <Result>(work: Promise<Result>) => {
  let result: Result | undefined;
  try {
    result = await work;
  } catch {
    // The rest goes on without it.
  }
  return result;
};
