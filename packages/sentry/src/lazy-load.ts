import { objectOf, inspect, isPrimitive, member } from "./detail.js";
import type { Loose } from "./detail.js";

/** Give out an integration by its name. Every one is part of this package. */
export const createLazyLoader =
  <Catalog extends Record<string, (...args: never[]) => object>>(
    catalog: Catalog
  ) =>
  async <Name extends keyof Catalog & string>(
    name: Name,
    _scriptNonce?: string
  ): Promise<Catalog[Name]> => {
    if (!Object.hasOwn(catalog, name)) {
      throw new Error(`Cannot lazy load integration: ${name}`);
    }
    // The original yields while its script loads, so callers never run at once.
    await Promise.resolve();
    const integration = catalog[name];
    const page = member(inspect(globalThis), "Sentry");
    if (!isPrimitive(page)) {
      const { Integrations = {} }: Loose = objectOf(page);
      Object.assign(page, {
        Integrations: { ...objectOf(Integrations), [name]: integration },
      });
    }
    return integration;
  };
