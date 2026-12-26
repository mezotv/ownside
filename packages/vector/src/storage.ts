import { cookieEntries, readCookie, writeCookie } from "@ownside/core/cookies";
import { readStorage, writeStorage } from "@ownside/core/storage";

const prefix = "vector_";
const expired = "Thu, 01 Jan 1970 00:00:00 GMT";
const year = 31_536_000_000;
const memory = new Map<string, string>();

const cookiesWork = () => {
  const name = `${prefix}cookie_test`;
  writeCookie(name, "1", "path=/");
  const works = readCookie(name) === "1";
  writeCookie(name, "", `path=/; expires=${expired}`);
  return works;
};

const areaWorks = (area: "localStorage" | "sessionStorage") => {
  const name = `${prefix}test`;
  const works = writeStorage(area, name, "test");
  writeStorage(area, name, null);
  return works;
};

const chooseArea = () => {
  if (areaWorks("localStorage")) {
    return "localStorage";
  }
  if (areaWorks("sessionStorage")) {
    return "sessionStorage";
  }
  return cookiesWork() ? "cookie" : "memory";
};

const readFrom = (area: ReturnType<typeof chooseArea>, name: string) => {
  switch (area) {
    case "cookie": {
      return readCookie(name) ?? null;
    }
    case "memory": {
      return memory.get(name) ?? null;
    }
    default: {
      return readStorage(area, name);
    }
  }
};

const writeTo = (
  area: ReturnType<typeof chooseArea>,
  name: string,
  value: string | null
) => {
  switch (area) {
    case "cookie": {
      const expires = value === null ? expired : new Date(Date.now() + year);
      const until = expires instanceof Date ? expires.toUTCString() : expires;
      const secure = value === null ? "" : "; Secure";
      return writeCookie(
        name,
        encodeURIComponent(value ?? ""),
        `path=/; expires=${until}${secure}`
      );
    }
    case "memory": {
      if (value === null) {
        memory.delete(name);
      } else {
        memory.set(name, value);
      }
      return true;
    }
    default: {
      return writeStorage(area, name, value);
    }
  }
};

const segment = (value: string) =>
  value.replaceAll(/[^a-z0-9_-]/giu, "_").toLowerCase();

/** One pixel's saved state, in the best storage area this browser permits. */
export const pixelStore = (pixelId: string) => {
  const area = chooseArea();
  const namespace = `pixel_${segment(pixelId)}`;
  const name = (key: string) => `${prefix}${namespace}_${key}`;
  return {
    namespace,
    read: (key: string) => readFrom(area, name(key)),
    remove: (key: string) => writeTo(area, name(key), null),
    /** False when the browser refused to save the value. */
    write: (key: string, value: string) => writeTo(area, name(key), value),
  };
};
export type PixelStore = ReturnType<typeof pixelStore>;

const visitorCookie = "vector_visitor_id";
const sharedAttributes = () => {
  const labels = location.hostname.split(".");
  const domain =
    labels.length > 2 ? labels.slice(-2).join(".") : location.hostname;
  return `path=/; domain=.${domain}; SameSite=None; Secure`;
};
/** The optional cookie that keeps one visitor ID across subdomains for ten years. */
export const sharedVisitor = {
  clear() {
    const attributes = `expires=${expired}; ${sharedAttributes()}`;
    writeCookie(visitorCookie, "", attributes);
    for (const [name] of cookieEntries()) {
      if (name.startsWith(prefix)) {
        writeCookie(name, "", attributes);
      }
    }
  },
  read: () => readCookie(visitorCookie),
  write(value: string) {
    const until = new Date(Date.now() + 3650 * 86_400_000).toUTCString();
    writeCookie(
      visitorCookie,
      encodeURIComponent(value),
      `expires=${until}; ${sharedAttributes()}`
    );
  },
};

const blockKey = "vector_visitor_blocked";
const saysBlocked = (raw: string | null) => {
  try {
    const saved: { blocked?: boolean } | null = JSON.parse(raw ?? "null");
    return saved?.blocked === true;
  } catch {
    return false;
  }
};
/** The local opt-out left by removeVisitor. It applies to every pixel on the site. */
export const isBlocked = (store: PixelStore) =>
  saysBlocked(
    store.read("visitor_blocked") ??
      readStorage("localStorage", blockKey) ??
      readStorage("sessionStorage", blockKey)
  );
export const block = (store: PixelStore) => {
  const value = JSON.stringify({
    blocked: true,
    reason: "user_requested_removal",
    timestamp: Date.now(),
  });
  store.write("visitor_blocked", value);
  writeStorage("localStorage", blockKey, value);
  writeStorage("sessionStorage", blockKey, value);
};

/** HubSpot's visitor token lets Vector join its own record with a HubSpot contact. */
export const hubspotToken = (store: PixelStore) =>
  (readCookie("hubspotutk") || store.read("hubspotutk")) ?? null;
