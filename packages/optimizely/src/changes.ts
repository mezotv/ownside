import { isCallable } from "@ownside/core/callable";
import { isText } from "@ownside/core/values";

import { appendChange } from "./append-change.js";
import { attributeChange } from "./attribute-change.js";
import type { ChangeContext } from "./change-tools.js";
import type { Change } from "./project.js";
import type { Applier } from "./runtime.js";
import { cookieNames, getCookie } from "./visitor-cookies.js";

const destination = ({ dest, preserveParameters }: Change) => {
  const address = isCallable(dest) ? dest() : dest;
  if (!address || !isText(address)) {
    throw new Error("Redirect destination is not a string or function");
  }
  const url = new URL(address, document.baseURI);
  // Other addresses can run code in this page.
  if (!/^https?:$/u.test(url.protocol)) {
    throw new Error(`Redirect to ${url.protocol} is refused`);
  }
  const { search } = location;
  if (preserveParameters && search) {
    url.search = url.search ? `${url.search}&${search.slice(1)}` : search;
  }
  return url.href;
};
const hidePage = () => {
  const style = document.createElement("style");
  style.textContent = "body{display:none;visibility:hidden;}";
  document.head.append(style);
};
/** Open another page. A page that was reached by a redirect stays open. */
const redirectChange = (
  change: Change,
  { action, runtime }: ChangeContext
): Applier => {
  const { log, redirect, signal } = runtime;
  const isRedirected = getCookie(cookieNames.redirect) !== undefined;
  if (isRedirected && !change.allowAdditionalRedirect) {
    return {
      async apply() {
        await Promise.resolve();
        log.warn("Page was already redirected");
      },
    };
  }
  const address = destination(change);
  redirect.campaignId ??= action.layerId;
  return {
    async apply() {
      await Promise.resolve();
      if (signal.aborted) {
        return;
      }
      if (change.hidePage !== false) {
        hidePage();
      }
      location.replace(address);
    },
  };
};

/** Ask the page's own code to show a widget. */
const widgetChange = (change: Change, { runtime }: ChangeContext): Applier => {
  const { events } = runtime;
  const emit = (type: string) =>
    events.emit({ data: { ...change }, name: change.widget_id ?? "", type });
  return {
    async apply() {
      emit("showWidget");
      await Promise.resolve();
    },
    undo: () => emit("hideWidget"),
  };
};
const codeChange = ({ value }: Change): Applier => {
  if (!isCallable(value)) {
    throw new Error("Custom code must be a function");
  }
  return {
    async apply() {
      value();
      await Promise.resolve();
    },
  };
};

const create = (change: Change, context: ChangeContext): Applier => {
  switch (change.type) {
    case "append": {
      return appendChange(change, context);
    }
    case "attribute": {
      return attributeChange(change, context);
    }
    case "custom_code": {
      return codeChange(change);
    }
    case "redirect": {
      return redirectChange(change, context);
    }
    case "widget": {
      return widgetChange(change, context);
    }
    default: {
      throw new Error(`Unrecognized change type ${change.type}`);
    }
  }
};
/** Prepare a change. An invalid one fails when it is applied. */
export const createApplier = (
  change: Change,
  context: ChangeContext
): Applier => {
  try {
    return create(change, context);
  } catch (error) {
    context.runtime.log.error("A change is invalid", String(error));
    return {
      async apply() {
        await Promise.reject(error);
      },
    };
  }
};
