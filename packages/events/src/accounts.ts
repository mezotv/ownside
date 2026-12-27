interface Claim {
  route: string;
  onTwice?: ((other: string) => void) | undefined;
}
const registryKey = Symbol.for("@ownside/accounts");
/** Every copy of Ownside on the page shares one registry. */
// SAFETY: Only this module uses the key, and it is absent at first.
const page = globalThis as typeof globalThis & {
  [registryKey]?: Map<string, Claim[]>;
};

/**
 * Say that a route loads a vendor account, and warn when another one already
 * does. `createOwnside` passes `onTwice`, so that it can report the problem in
 * either order. Call the returned function when the route stops.
 */
export const claimAccount = (
  account: string,
  route: string,
  onTwice?: (other: string) => void
) => {
  page[registryKey] ??= new Map();
  const accounts = page[registryKey];
  const own: Claim = { onTwice, route };
  const others = accounts.get(account) ?? [];
  const other = others.find((claim) => claim.onTwice) ?? others.at(-1);
  accounts.set(account, [...others, own]);
  if (other && onTwice) {
    onTwice(other.route);
  } else if (other?.onTwice) {
    other.onTwice(route);
  } else if (other) {
    console.warn(
      `[ownside] ${account} is loaded by ${other.route} and by ${route}. Remove one of them, because events may count twice.`
    );
  }
  return () => {
    const left = (accounts.get(account) ?? []).filter((claim) => claim !== own);
    if (left.length) {
      accounts.set(account, left);
    } else {
      accounts.delete(account);
    }
  };
};

let isAdapter = false;
/** Open a client for `createOwnside`, which claims the account itself. */
export const openUnclaimed = <Client>(open: () => Client): Client => {
  const before = isAdapter;
  isAdapter = true;
  try {
    return open();
  } finally {
    isAdapter = before;
  }
};

/** Claims of one client. Repeating an account that it already loads is quiet. */
export const accountClaims = (route: string) => {
  const releases = new Map<string, () => void>();
  let generation = 0;
  // A server shares its globals between visitors, and it loads no accounts.
  const isQuiet = isAdapter || typeof window === "undefined";
  return {
    /**
     * Returns false when a listener, which runs during the claim, released the
     * claims or claimed the account again. The caller then has nothing to start.
     */
    add(account: string) {
      if (isQuiet || releases.has(account)) {
        return true;
      }
      const before = generation;
      const release = claimAccount(account, route);
      if (generation !== before || releases.has(account)) {
        release();
        return false;
      }
      releases.set(account, release);
      return true;
    },
    /** Give up one account, and keep the others. */
    drop(account: string) {
      releases.get(account)?.();
      releases.delete(account);
    },
    release() {
      generation += 1;
      for (const release of releases.values()) {
        release();
      }
      releases.clear();
    },
  };
};
