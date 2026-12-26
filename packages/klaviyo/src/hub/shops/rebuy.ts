import { isCallable } from "@ownside/core/callable";
import { later } from "@ownside/core/client";

/** The cart drawer of Rebuy, which opens whenever the cart changes. */
interface RebuyCart {
  hide?: () => void;
  show?: () => void;
  visible?: boolean;
}
type Host = Window & {
  Rebuy?: { Cart?: { isCartQuiescent?: () => boolean }; SmartCart?: RebuyCart };
};
const host = (): Host => window;
const patience = 3000;
const look = 100;
const rest = 500;

const pause = (signal: AbortSignal, delay: number) => {
  const { promise, resolve } = Promise.withResolvers<null>();
  later(signal, delay, () => resolve(null));
  return promise;
};

let holders = 0;
let release: (() => void) | undefined;

const hold = (cart: RebuyCart) => {
  const own = Object.getOwnPropertyDescriptor(cart, "show");
  const wasVisible = cart.visible === true;
  Object.defineProperty(cart, "show", {
    configurable: true,
    value: () => {
      // The visitor did not change the cart.
    },
    writable: true,
  });
  return () => {
    if (own) {
      Object.defineProperty(cart, "show", own);
    } else {
      Reflect.deleteProperty(cart, "show");
    }
    if (!wasVisible && cart.visible) {
      cart.hide?.();
    }
  };
};

const isQuiet = () => host().Rebuy?.Cart?.isCartQuiescent?.() ?? true;

/** Wait until the cart rests. This never ends when the signal does. */
const settle = async (signal: AbortSignal) => {
  const end = Date.now() + patience;
  do {
    // oxlint-disable-next-line no-await-in-loop -- It waits until the cart rests.
    await pause(signal, look);
  } while (!isQuiet() && Date.now() < end);
  await pause(signal, rest);
};

/**
 * Keep Rebuy's cart closed while the hub tries discount codes. The page has its own cart
 * back at once when the hub ends.
 */
export const holdRebuy = async <Result>(
  signal: AbortSignal,
  work: () => Promise<Result>
) => {
  const cart = host().Rebuy?.SmartCart;
  if (!cart || !isCallable(cart.show) || signal.aborted) {
    return work();
  }
  if (holders === 0) {
    release = hold(cart);
  }
  holders += 1;
  const own = new AbortController();
  const leave = () => {
    own.abort();
    holders -= 1;
    if (holders === 0) {
      release?.();
      release = undefined;
    }
  };
  signal.addEventListener("abort", leave, { once: true, signal: own.signal });
  const finish = async () => {
    await settle(signal);
    leave();
  };
  try {
    return await work();
  } finally {
    void finish();
  }
};
