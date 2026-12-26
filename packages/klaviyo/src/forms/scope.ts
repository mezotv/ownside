/** A controller that ends with its parent, or earlier. */
export const nestedController = (parent: AbortSignal) => {
  const controller = new AbortController();
  if (parent.aborted) {
    controller.abort();
  }
  parent.addEventListener("abort", () => controller.abort(), {
    once: true,
    signal: controller.signal,
  });
  return controller;
};
