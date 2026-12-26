import type { AdobeHost } from "./page.js";

export type StorageArea = "localStorage" | "sessionStorage";

/** Storage with a prefix. Blocked or full storage acts as if it were empty. */
export const createStorage = (
  host: AdobeHost,
  area: StorageArea,
  prefix: string,
  blocked?: () => void
) => ({
  get(name: string) {
    try {
      return host[area].getItem(prefix + name);
    } catch {
      blocked?.();
      return null;
    }
  },
  set(name: string, value: string | number | boolean) {
    try {
      host[area].setItem(prefix + name, String(value));
    } catch {
      blocked?.();
    }
  },
});
