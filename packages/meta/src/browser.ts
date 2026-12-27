import { observeRules } from "@ownside/core/automation";
import {
  cookieDomains,
  cookieEntries,
  writeCookie,
} from "@ownside/core/cookies";
import { memberOf } from "@ownside/core/forms";
import { observeHistory } from "@ownside/core/navigation";
import { tryBeacon } from "@ownside/core/transport";

import type { MetaRuntime } from "./types.js";

const ENDPOINT = "https://www.facebook.com/tr/";
const META_APP =
  /(?:Android.*(?:FB_IAB|Instagram)|(?:iPhone|iPad).*(?:FBIOS|Instagram|MessengerForiOS|MessengerLiteForiOS))/u;
const COOKIE = /^fb\.\d+\.\d+\..+$/u;

const read = (name: string) => {
  const value = cookieEntries().find(([key]) => key === name)?.[1];
  return value && COOKIE.test(value) ? value : undefined;
};

const write = (name: string, payload: string) => {
  for (const [index, domain] of cookieDomains(location.hostname, 1).entries()) {
    const value = `fb.${index}.${Date.now()}.${encodeURIComponent(payload)}`;
    writeCookie(
      name,
      value,
      `Max-Age=7776000; Domain=.${domain}; Path=/; SameSite=Lax`
    );
    if (read(name) === value) {
      return value;
    }
  }
};

interface Identifiers {
  fbp?: string;
  fbc?: string;
}
const cookies = () => {
  const fields: Identifiers = {};
  try {
    const fbp =
      read("_fbp") ??
      write("_fbp", String(crypto.getRandomValues(new Uint32Array(1))[0]));
    if (fbp) {
      fields.fbp = fbp;
    }
    const click = new URL(location.href).searchParams.get("fbclid");
    let fbc = read("_fbc");
    if (
      click &&
      fbc?.split(".").slice(3).join(".") !== encodeURIComponent(click)
    ) {
      fbc = write("_fbc", click);
    }
    if (fbc) {
      fields.fbc = fbc;
    }
  } catch {
    // Browsers can prohibit cookie access in sandboxed documents.
  }
  return fields;
};

const clearCookies = () => {
  for (const name of ["_fbp", "_fbc"]) {
    writeCookie(name, "", "Max-Age=0; Path=/");
    for (const domain of cookieDomains(location.hostname, 1)) {
      writeCookie(name, "", `Max-Age=0; Domain=.${domain}; Path=/`);
    }
  }
};

const sendImage = (url: string, signal?: AbortSignal) => {
  const image = new Image();
  // An empty address cancels the request.
  const cancel = () => {
    image.src = "";
  };
  const settle = () => signal?.removeEventListener("abort", cancel);
  signal?.addEventListener("abort", cancel, { once: true });
  image.addEventListener("load", settle, { once: true });
  image.addEventListener("error", settle, { once: true });
  image.src = url;
};

const deliver = async (
  fields: URLSearchParams,
  keepalive = false,
  signal?: AbortSignal
) => {
  const abortable = signal ? { signal } : {};
  fields.set("rqm", "GET");
  const url = `${ENDPOINT}?${fields}`;
  if (url.length < (META_APP.test(navigator.userAgent) ? 32_768 : 2048)) {
    if (keepalive && "keepalive" in Request.prototype) {
      await fetch(url, {
        ...abortable,
        credentials: "include",
        keepalive,
        mode: "no-cors",
      });
      return;
    }
    sendImage(url, signal);
    return;
  }
  // Keep the vendor response out of the DOM and disallow executing its scripts.
  const request = new FormData();
  for (const [key, value] of fields) {
    request.append(key, value);
  }
  if (!navigator.userAgent.includes("Chrome")) {
    request.set("rqm", "SB");
    if (tryBeacon(ENDPOINT, request)) {
      return;
    }
  }
  request.set("rqm", "formPOST");
  try {
    await fetch(ENDPOINT, {
      ...abortable,
      body: request,
      credentials: "include",
      keepalive: true,
      method: "POST",
      mode: "no-cors",
    });
  } catch {
    // As with image delivery, a blocked pixel must not interrupt the app.
  }
};

const bindNavigation = (onChange: () => void) => {
  let previous = location.href;
  const changed = () => {
    if (previous !== location.href) {
      previous = location.href;
      onChange();
    }
  };
  const restored = (event: PageTransitionEvent) => {
    if (event.persisted) {
      previous = location.href;
      onChange();
    }
  };
  const restore = observeHistory(history, changed);
  window.addEventListener("popstate", changed);
  window.addEventListener("pageshow", restored);
  return () => {
    restore();
    window.removeEventListener("popstate", changed);
    window.removeEventListener("pageshow", restored);
  };
};

// Several independent clients can coexist without stacking history wrappers.
const listeners = new Set<() => void>();
let unbind: (() => void) | undefined;
const observeNavigation = (onChange: () => void) => {
  listeners.add(onChange);
  unbind ??= bindNavigation(() => {
    for (const notify of listeners) {
      notify();
    }
  });
  return () => {
    listeners.delete(onChange);
    if (!listeners.size) {
      unbind?.();
      unbind = undefined;
    }
  };
};

export const browser: MetaRuntime = {
  clearCookies,
  context: () => ({
    height: screen.height,
    inFrame: window.top !== window,
    referrer: document.referrer,
    url: location.href,
    width: screen.width,
  }),
  cookies,
  deliver,
  observeClicks: (onClick) => {
    const clicked = (event: MouseEvent) => {
      const element = event.target;
      if (!(element instanceof Element)) {
        return;
      }
      onClick((selector) => {
        try {
          return memberOf(element, "closest").call(element, selector) !== null;
        } catch {
          // Ignore a malformed selector without suppressing the other rules.
          return false;
        }
      });
    };
    document.addEventListener("click", clicked, true);
    return () => document.removeEventListener("click", clicked, true);
  },
  observeNavigation,
  observePageHide: (onHide) => {
    window.addEventListener("pagehide", onHide);
    return () => window.removeEventListener("pagehide", onHide);
  },
  observeSubmits: (rules, onSubmit) => observeRules(document, rules, onSubmit),
};
