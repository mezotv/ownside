import { limitRate, markedBy, markerOf } from "./change-tools.js";
import type { ChangeContext } from "./change-tools.js";
import { canRunCode, passiveMarkup } from "./markup.js";
import { insertedNodes, parseHtml } from "./persist-html.js";
import type { Change } from "./project.js";
import type { Applier } from "./runtime.js";

const positionOf = (operator: string | undefined): InsertPosition => {
  switch (operator) {
    case "after": {
      return "afterend";
    }
    case "before": {
      return "beforebegin";
    }
    case "prepend": {
      return "afterbegin";
    }
    default: {
      return "beforeend";
    }
  }
};

const place = (
  target: Element,
  position: InsertPosition,
  content: DocumentFragment
) => {
  switch (position) {
    case "afterbegin": {
      target.prepend(content);
      break;
    }
    case "afterend": {
      target.after(content);
      break;
    }
    case "beforebegin": {
      target.before(content);
      break;
    }
    default: {
      target.append(content);
    }
  }
};

/** Insert HTML beside or inside every element that a selector matches. */
export const appendChange = (
  definition: Change,
  context: ChangeContext
): Applier => {
  const { runtime, startTime } = context;
  const { isDownloaded, observer } = runtime;
  const { operator, selector = "" } = definition;
  const html = String(definition.value ?? "");
  const position = positionOf(operator);
  const isInside = position === "afterbegin" || position === "beforeend";
  const marker = markerOf(definition);
  const inserted = new Set<ChildNode>();
  const stopped = new AbortController();
  const signal = AbortSignal.any([runtime.signal, stopped.signal]);
  const cancel = () => stopped.abort();
  const countRound = limitRate(context, definition, cancel);

  const read = () => (isDownloaded ? passiveMarkup(html) : parseHtml(html));
  const insertInto = (target: Element) => {
    if (isDownloaded) {
      const content = passiveMarkup(html);
      const nodes = [...content.childNodes];
      place(target, position, content);
      return nodes;
    }
    target.insertAdjacentHTML(position, html);
    return insertedNodes(target, position, read().childNodes.length);
  };
  const insert = (target: Element) => {
    const nodes = insertInto(target);
    target.setAttribute(marker, "");
    for (const node of nodes) {
      inserted.add(node);
      const element = node instanceof Element ? node : node.parentElement;
      element?.setAttribute(marker, "");
      for (const child of element?.querySelectorAll("*") ?? []) {
        child.setAttribute(marker, "");
      }
    }
  };
  return {
    apply() {
      const { promise, reject, resolve } = Promise.withResolvers<null>();
      if (!read().childNodes.length) {
        reject(
          new Error(`No DOM elements to be created for this change: ${html}`)
        );
        return promise;
      }
      const applyTo = (target: Element) => {
        if (isDownloaded && isInside && canRunCode(target)) {
          reject(
            new Error(
              `A downloaded project cannot change a <${target.localName}>`
            )
          );
          return;
        }
        if (!target.hasAttribute(marker)) {
          countRound();
          insert(target);
        }
        resolve(null);
      };
      const stop = observer.observe(selector, applyTo, {
        waitForHydration: true,
      });
      signal.addEventListener("abort", stop, { once: true });
      for (const target of document.querySelectorAll(selector)) {
        if (observer.hydration.isReady(target, startTime)) {
          applyTo(target);
        }
      }
      return promise;
    },
    cancel,
    undo() {
      for (const node of inserted) {
        node.remove();
      }
      inserted.clear();
      for (const element of markedBy(definition)) {
        element.removeAttribute(marker);
      }
    },
  };
};
