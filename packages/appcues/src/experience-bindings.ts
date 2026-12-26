import { withEventData } from "./experience-actions.js";
import { whenInserted } from "./experience-find.js";
import type {
  ActionCallback,
  ActionData,
  StepData,
  TraitContext,
} from "./experience-types.js";
import { localized } from "./experience-types.js";
import { queryDeep } from "./locate.js";

const controls = "a, button, video, input, textarea, select, form";
const hookPrefix = "hooks/";

interface Binder {
  /** Run while the handlers of one event work, so that a stop waits for them. */
  busy: (task: () => void) => void;
  context: () => TraitContext;
  find: (type: string) => ActionCallback | undefined;
  locale: string | undefined;
  /** Ends when the client stops, not when a step ends. */
  signal: AbortSignal;
}

const isFocusInside = (target: Element) => {
  const root = target.getRootNode();
  if (!("activeElement" in root)) {
    return false;
  }
  // SAFETY: Documents and shadow roots have this member, and nothing else does.
  const { activeElement } = root as Document | ShadowRoot;
  return activeElement !== target && target.contains(activeElement);
};
const codeOf = (event: Event | undefined) =>
  event && "code" in event ? String(event.code) : undefined;

/** Connect elements with the actions that the account gave them. */
export const createBindings = ({
  busy,
  context,
  find,
  locale,
  signal: client,
}: Binder) => {
  const run = (
    list: ActionData[],
    event: Event | undefined,
    own: TraitContext
  ) =>
    busy(() => {
      try {
        for (const { allowedKeys, config, mapping, type } of list) {
          // An earlier action can withdraw consent.
          if (client.aborted) {
            return;
          }
          const isForeignKey =
            own.fromHostElement &&
            allowedKeys &&
            !allowedKeys.includes(codeOf(event));
          const action = isForeignKey ? undefined : find(type);
          const settings = localized(config, locale);
          void action?.(
            mapping && event
              ? withEventData(settings, mapping, event)
              : settings,
            own,
            event
          );
        }
      } catch {
        own.reportError("something bad happened while running an action.");
      }
    });

  const bindElement = (target: Element, entries: ActionData[]) => {
    const names = new Set(entries.map(({ on }) => on));
    const guarded = new Set(
      entries.filter((entry) => entry.guarded).map(({ on }) => on)
    );
    // Space on a guarded element also clicks it. That click belongs to the control inside.
    const keyboard = { isSpace: false };
    for (const name of names) {
      if (name.startsWith(hookPrefix)) {
        continue;
      }
      const list = entries.filter(({ on }) => on === name);
      // The keys of the last action count for the whole event, as in Appcues.
      const keys = list.at(-1)?.allowedKeys;
      target.addEventListener(name, (event) => {
        if (keys && !keys.includes(codeOf(event))) {
          return;
        }
        if (guarded.has(name)) {
          const inner =
            event.target instanceof Element
              ? event.target.closest(controls)
              : null;
          const isEcho =
            name === "click" &&
            keyboard.isSpace &&
            event instanceof UIEvent &&
            event.detail === 0;
          if (
            (inner && inner !== target) ||
            (isEcho && isFocusInside(target))
          ) {
            return;
          }
        }
        const isSubmit =
          name === "click" &&
          (target instanceof HTMLButtonElement ||
            target instanceof HTMLInputElement) &&
          target.type === "submit" &&
          target.form;
        if (!isSubmit) {
          event.preventDefault();
        }
        event.stopPropagation();
        run(list, event, context());
      });
    }
    if (guarded.has("click")) {
      target.addEventListener("keyup", (event) => {
        if (
          event instanceof KeyboardEvent &&
          event.key === " " &&
          event.target !== target
        ) {
          keyboard.isSpace = true;
          setTimeout(() => {
            keyboard.isSpace = false;
          }, 0);
        }
      });
    }
  };

  return {
    /** Connect the elements of the content before it is on the page. */
    bindContent(root: ParentNode, { actions }: StepData) {
      for (const target of root.querySelectorAll("[id]")) {
        const entries = actions.get(target.id);
        if (entries) {
          bindElement(target, entries);
        }
      }
    },
    /** Connect elements of the page itself, now or when they appear. */
    bindPage(signal: AbortSignal, { actions }: StepData) {
      for (const [selector, entries] of actions) {
        const external = entries.filter(
          ({ config, on }) => config.external && !on.startsWith(hookPrefix)
        );
        if (!entries.some(({ config }) => config.external)) {
          continue;
        }
        const targets = () => {
          try {
            return queryDeep(selector);
          } catch {
            return [];
          }
        };
        const bind = (found: Element[]) => {
          for (const name of new Set(external.map(({ on }) => on))) {
            const list = external.filter(({ on }) => on === name);
            for (const target of found) {
              target.addEventListener(
                name,
                (event) =>
                  run(list, event, { ...context(), fromHostElement: true }),
                { signal }
              );
            }
          }
        };
        const found = targets();
        if (found.length > 0) {
          bind(found);
        } else {
          whenInserted(signal, targets, () => bind(targets()));
        }
      }
    },
    /** Run what the content does when it enters or leaves the page. */
    runHook(name: string, root: ParentNode, { actions }: StepData) {
      for (const target of root.querySelectorAll("[id]")) {
        const list = (actions.get(target.id) ?? []).filter(
          ({ on }) => on === `${hookPrefix}${name}`
        );
        if (list.length > 0) {
          run(list, undefined, context());
        }
      }
    },
  };
};
export type Bindings = ReturnType<typeof createBindings>;

/** Make the parts of an older tooltip usable with a keyboard. */
export const makeAccessible = (root: ParentNode, step: StepData) => {
  if (step.type !== "tooltip" || step.contentType === "application/json") {
    return;
  }
  const targets = new Set(
    step.traits.map(({ config }) => config.targetId).filter(Boolean)
  );
  const label = `content-${String(step.data.index)}`;
  for (const canvas of root.querySelectorAll(".canvas")) {
    canvas.id = label;
  }
  for (const target of root.querySelectorAll<HTMLElement>("[id]")) {
    if (target.hasAttribute("tabindex")) {
      continue;
    }
    if (step.actions.get(target.id)?.some(({ on }) => on === "click")) {
      const button = document.createElement("button");
      for (const name of target.getAttributeNames()) {
        button.setAttribute(name, target.getAttribute(name) ?? "");
      }
      button.style.cssText = target.style.cssText;
      button.tabIndex = 0;
      button.style.border ||= "none";
      if (target.childNodes.length > 0) {
        button.style.backgroundColor ||= "transparent";
      }
      button.append(...target.childNodes);
      target.replaceWith(button);
    } else if (targets.has(target.id)) {
      target.tabIndex = 0;
      target.setAttribute("role", "dialog");
      target.setAttribute("aria-labelledby", label);
      target.setAttribute("aria-describedby", label);
    }
  }
};
