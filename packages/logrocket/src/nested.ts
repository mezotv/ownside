/** A lifetime inside a longer one, which can also end on its own. */
export const nested = (parent: AbortSignal) => {
  const controller = new AbortController();
  if (parent.aborted) {
    controller.abort();
  } else {
    parent.addEventListener("abort", () => controller.abort(), {
      once: true,
      signal: controller.signal,
    });
  }
  return controller;
};
