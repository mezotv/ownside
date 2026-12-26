export interface PageRoute {
  /** The concrete path to report when the address bar shows a rewritten one. */
  path?: string | undefined;
  /** The route pattern, such as `/blog/[slug]`. */
  route?: string | undefined;
}

export interface RouteSource {
  onChange: (notify: () => void, signal: AbortSignal) => void;
  read: () => PageRoute;
  write: (route: PageRoute) => void;
}

const attributes = { path: "data-path", route: "data-route" } as const;

/** Read the route from a script tag that a framework keeps up to date. */
export const elementRoute = (element: HTMLElement): RouteSource => ({
  onChange(notify, signal) {
    const observer = new MutationObserver(notify);
    observer.observe(element, { attributeFilter: Object.values(attributes) });
    signal.addEventListener("abort", () => observer.disconnect(), {
      once: true,
    });
  },
  read: () => ({ path: element.dataset.path, route: element.dataset.route }),
  write({ path, route }) {
    for (const [name, value] of [
      [attributes.path, path],
      [attributes.route, route],
    ] as const) {
      if (value === undefined) {
        element.removeAttribute(name);
      } else {
        element.setAttribute(name, value);
      }
    }
  },
});

/** Hold the route in memory for applications without a script tag. */
export const memoryRoute = (initial: PageRoute): RouteSource => {
  const listeners = new Set<() => void>();
  let current = initial;
  return {
    onChange(notify, signal) {
      listeners.add(notify);
      signal.addEventListener("abort", () => listeners.delete(notify), {
        once: true,
      });
    },
    read: () => current,
    write(route) {
      current = route;
      for (const notify of listeners) {
        notify();
      }
    },
  };
};

const historyLimit = 10;

/** Remember the route of each visited path, because a metric can arrive after the next navigation. */
export const trackRoutes = (source: RouteSource, signal: AbortSignal) => {
  const firstPath = location.pathname;
  const visited = new Map<string, PageRoute>([[firstPath, source.read()]]);
  const needed = new Set<string>();
  const trim = () => {
    const unused = [...visited.keys()].filter(
      (path) => path !== firstPath && !needed.has(path)
    );
    for (const path of unused.slice(0, -historyLimit)) {
      visited.delete(path);
    }
  };
  const remember = () => {
    const { pathname } = location;
    if (pathname !== firstPath) {
      // Reinsert the path so that the oldest visits are dropped first.
      visited.delete(pathname);
    }
    visited.set(pathname, source.read());
    trim();
  };
  source.onChange(remember, signal);
  globalThis.navigation?.addEventListener("currententrychange", remember, {
    signal,
  });
  return {
    /** Allow routes to be dropped once their metrics have been sent. */
    release() {
      needed.clear();
      trim();
    },
    resolve(address: string): PageRoute {
      const { pathname } = new URL(address, location.href);
      const known = visited.get(pathname);
      if (known) {
        return known;
      }
      return pathname === location.pathname ? source.read() : {};
    },
    retain(address: string) {
      needed.add(new URL(address, location.href).pathname);
    },
  };
};
