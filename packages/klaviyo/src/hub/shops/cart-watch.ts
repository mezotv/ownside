import { exposeGlobal } from "@ownside/core/client";

export type CartChange = "add" | "update";

/** What a request of the page does to the cart. */
export const readCartChange = (
  address: string,
  body: BodyInit | null | undefined
): CartChange | undefined => {
  const graph =
    address.includes("graphql") && !(body instanceof Object)
      ? String(body)
      : "";
  if (
    /\/cart\/add(?:\.js)?$/u.test(address) ||
    graph.includes("cartLinesAdd")
  ) {
    return "add";
  }
  return /\/cart\/(?:change|clear|update)\.js$/u.test(address) ||
    /cartLines(?:Remove|Update)/u.test(graph)
    ? "update"
    : undefined;
};

/** Notice when the page itself changes the cart. */
export const watchCart = (
  signal: AbortSignal,
  onChange: (change: CartChange) => void
) => {
  const before = window.fetch;
  const restore = exposeGlobal(window, "fetch", async (input, init) => {
    // oxlint-disable-next-line anti-slop/no-reflect-apply -- The page can have replaced the function by one that needs its window.
    const response = await Reflect.apply(before, window, [input, init]);
    if (!signal.aborted && response.ok) {
      const change = readCartChange(
        input instanceof Request ? input.url : String(input),
        init?.body
      );
      if (change) {
        onChange(change);
      }
    }
    return response;
  });
  signal.addEventListener("abort", restore, { once: true });
};
