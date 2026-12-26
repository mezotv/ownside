import { memberOf } from "@ownside/core/forms";

import {
  checksum,
  decodeLinkerValue,
  encodeLinkerValue,
  encodeQuery,
} from "./encoding.js";
import type { Query } from "./encoding.js";

export const linkerName = "_gl";
/** Linked values expire after this many minutes. */
const lifetime = 3;

export interface Decorator {
  /** Domains to decorate. Text matches a part of the host. */
  domains: readonly (string | RegExp)[];
  forms: boolean;
  /** Values that go next to the linker as ordinary parameters. */
  parameters?: () => Query;
  placement: "fragment" | "query";
  /** Decorate links within this host too. */
  sameHost?: boolean;
  values: () => Query;
}

const fingerprint = (payload: string, age = 0) =>
  checksum(
    [
      navigator.userAgent,
      new Date().getTimezoneOffset(),
      navigator.language,
      Math.floor(Date.now() / 60_000) - age,
      payload,
    ].join("*")
  );

export const encodeLinker = (values: Query) => {
  const payload = Object.entries(values)
    .flatMap(([name, value]) =>
      value === undefined ? [] : [name, encodeLinkerValue(value)]
    )
    .join("*");
  return payload && ["1", fingerprint(payload), payload].join("*");
};

export const decodeLinker = (text: string): Record<string, string> => {
  const [version, print, ...parts] = text.split("*");
  const payload = parts.join("*");
  const fresh = Array.from({ length: lifetime }, (_, age) => age).some(
    (age) => fingerprint(payload, age) === print
  );
  if (version !== "1" || !fresh) {
    return {};
  }
  try {
    return Object.fromEntries(
      parts.flatMap((name, index) =>
        index % 2 === 0 && parts[index + 1] !== undefined
          ? [[name, decodeLinkerValue(parts[index + 1] ?? "")]]
          : []
      )
    );
  } catch {
    return {};
  }
};

const withoutLinker = (query: string) =>
  query
    .split("&")
    .filter((pair) => pair && !pair.startsWith(`${linkerName}=`))
    .join("&");

/** Add the linker to a URL, replacing an older one. */
export const decorateUrl = (
  url: string,
  value: string,
  placement: Decorator["placement"]
) => {
  const match = /^(?<base>[^?#]+)(?<query>\?[^#]*)?(?<fragment>#.*)?/u.exec(
    url
  )?.groups;
  if (!match?.base) {
    return url;
  }
  const add = (text = "") =>
    [withoutLinker(text.slice(1)), `${linkerName}=${value}`]
      .filter(Boolean)
      .join("&");
  return placement === "fragment"
    ? `${match.base}${match.query ?? ""}#${add(match.fragment)}`
    : `${match.base}?${add(match.query)}${match.fragment ?? ""}`;
};

const addParameters = (url: string, parameters: Query) => {
  const pairs = encodeQuery(parameters);
  if (!pairs) {
    return url;
  }
  const [address = "", ...fragment] = url.split("#");
  const names = new Set(new URLSearchParams(pairs).keys());
  const [base = "", query = ""] = address.split("?");
  const kept = query
    .split("&")
    .filter((pair) => pair && !names.has(pair.split("=")[0] ?? ""));
  return [`${base}?${[...kept, pairs].join("&")}`, ...fragment].join("#");
};

const matchesHost = (host: string, { domains, sameHost }: Decorator) =>
  (sameHost || host !== location.hostname) &&
  domains.some((domain) => {
    if (domain instanceof RegExp) {
      return domain.test(host);
    }
    return (
      host.includes(domain) || (sameHost === true && domain.includes(host))
    );
  });

const isFragmentLink = ({ hash, href }: HTMLAnchorElement | HTMLAreaElement) =>
  Boolean(hash) && href.split("#")[0] === location.href.split("#")[0];

// Fields such as <input name="action"> hide the members of their form.
const actionOf = (form: HTMLFormElement) =>
  memberOf(form, "getAttribute").call(form, "action");
const setAction = (form: HTMLFormElement, address: string) =>
  memberOf(form, "setAttribute").call(form, "action", address);

/** Forms with the GET method replace the query of their address, so use a field. */
const setInput = (
  form: HTMLFormElement,
  name: string,
  value: string,
  signal: AbortSignal
) => {
  const existing = [...memberOf(form, "elements")].find(
    (element): element is HTMLInputElement =>
      element instanceof HTMLInputElement && element.name === name
  );
  if (existing) {
    existing.value = value;
    return;
  }
  const input = document.createElement("input");
  input.type = "hidden";
  input.name = name;
  input.value = value;
  memberOf(form, "append").call(form, input);
  signal.addEventListener("abort", () => input.remove(), { once: true });
};

const decorateForm = (
  form: HTMLFormElement,
  value: string,
  fragment: boolean,
  signal: AbortSignal
) => {
  const action = actionOf(form);
  if (!action) {
    return;
  }
  if (memberOf(form, "method") !== "get") {
    const url = new URL(action, document.baseURI);
    setAction(
      form,
      decorateUrl(url.href, value, fragment ? "fragment" : "query")
    );
    return;
  }
  setInput(form, linkerName, value, signal);
};
const addFormParameters = (
  form: HTMLFormElement,
  parameters: Query,
  signal: AbortSignal
) => {
  const action = actionOf(form);
  if (!action || Object.keys(parameters).length === 0) {
    return;
  }
  if (memberOf(form, "method") !== "get") {
    const url = new URL(action, document.baseURI).href;
    setAction(form, addParameters(url, parameters));
    return;
  }
  for (const [name, value] of Object.entries(parameters)) {
    if (value !== undefined) {
      setInput(form, name, value, signal);
    }
  }
};

const readLinker = (text: string) => {
  const pair = text
    .slice(1)
    .split("&")
    .find((part) => part.startsWith(`${linkerName}=`));
  try {
    return pair
      ? decodeLinker(decodeURIComponent(pair.slice(linkerName.length + 1)))
      : {};
  } catch {
    return {};
  }
};

/** Pass values between domains in link and form addresses. */
export const linker = (signal: AbortSignal) => {
  const decorators = new Set<Decorator>();
  const incoming = {
    fragment: readLinker(location.hash),
    query: readLinker(location.search),
  };

  const matching = (
    host: string,
    placement: Decorator["placement"],
    form: boolean
  ) =>
    [...decorators].filter(
      (decorator) =>
        decorator.placement === placement &&
        (!form || decorator.forms) &&
        matchesHost(host, decorator)
    );
  const collect = (
    host: string,
    placement: Decorator["placement"],
    form: boolean
  ) => {
    const values: Query = {};
    for (const decorator of matching(host, placement, form)) {
      Object.assign(values, decorator.values());
    }
    return encodeLinker(values);
  };
  const parametersFor = (host: string, form: boolean) => {
    const parameters: Query = {};
    for (const decorator of matching(host, "query", form)) {
      Object.assign(parameters, decorator.parameters?.());
    }
    return parameters;
  };
  const decorateLink = (target: EventTarget | null) => {
    const link = target instanceof Element ? target.closest("a,area") : null;
    if (
      !(link instanceof HTMLAnchorElement || link instanceof HTMLAreaElement) ||
      !/^https?:$/u.test(link.protocol)
    ) {
      return;
    }
    for (const placement of ["query", "fragment"] as const) {
      const value = collect(link.hostname, placement, false);
      if (value && !isFragmentLink(link)) {
        link.href = decorateUrl(link.href, value, placement);
      }
    }
    if (!isFragmentLink(link)) {
      const url = addParameters(link.href, parametersFor(link.hostname, false));
      if (url !== link.href) {
        link.href = url;
      }
    }
  };
  const decorateTarget = (form: HTMLFormElement) => {
    // Another script can hold on to the wrapped submit() after a withdrawal.
    if (signal.aborted) {
      return;
    }
    const action = actionOf(form);
    if (!action || !URL.canParse(action, document.baseURI)) {
      return;
    }
    const { hostname } = new URL(action, document.baseURI);
    for (const placement of ["query", "fragment"] as const) {
      const value = collect(hostname, placement, true);
      if (value) {
        decorateForm(form, value, placement === "fragment", signal);
      }
    }
    addFormParameters(form, parametersFor(hostname, true), signal);
  };

  let watching = false;
  const watch = () => {
    if (watching) {
      return;
    }
    watching = true;
    for (const type of ["mousedown", "keyup"]) {
      document.addEventListener(type, ({ target }) => decorateLink(target), {
        signal,
      });
    }
    document.addEventListener(
      "submit",
      ({ target }) => {
        if (target instanceof HTMLFormElement) {
          decorateTarget(target);
        }
      },
      { signal }
    );
    // Scripts that call submit() do not cause a submit event.
    const { prototype } = HTMLFormElement;
    const { submit } = prototype;
    const wrapped = function wrapped(this: HTMLFormElement) {
      decorateTarget(this);
      submit.call(this);
    };
    prototype.submit = wrapped;
    signal.addEventListener(
      "abort",
      () => {
        if (prototype.submit === wrapped) {
          prototype.submit = submit;
        }
      },
      { once: true }
    );
  };
  return {
    add(decorator: Decorator) {
      watch();
      decorators.add(decorator);
      return () => decorators.delete(decorator);
    },
    /** Values that a decorated link carried to this page. */
    incoming: (fragment = true): Record<string, string> =>
      fragment ? { ...incoming.query, ...incoming.fragment } : incoming.query,
  };
};
export type Linker = ReturnType<typeof linker>;
