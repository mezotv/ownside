import { Fault, Privacy } from "./codes.js";
import type { PrivacyLevel } from "./codes.js";
import { isFailure } from "./context.js";
import type { Context } from "./context.js";
import type { Regions } from "./regions.js";
import type { Rules } from "./tree.js";

/** Match the project's region, mask, unmask and checksum selectors against the page. */
export const createRules = (context: Context, regions: Regions) => {
  const { settings } = context;
  const checksums = new WeakMap<Node, number>();
  const levels = new WeakMap<Node, PrivacyLevel>();
  const readable = settings.unmask
    .filter((rule) => rule.includes("!"))
    .map((rule) => rule.slice(1));
  const unmasked = settings.unmask.filter((rule) => !rule.includes("!"));
  const rules: Rules = { checksums, levels, readable, regions };
  const markMasked = (root: Document | ShadowRoot) => {
    const found: Node[] = [];
    for (const selector of settings.mask) {
      for (const node of root.querySelectorAll(selector)) {
        if (levels.get(node) !== Privacy.TextImage) {
          levels.set(node, Privacy.TextImage);
          found.push(node);
        }
      }
    }
    return found;
  };
  /** An unmask selector can win over a mask, so this follows both. */
  let masked: ((node: Node) => void) | undefined;
  const announce = (found: Node[]) => {
    for (const node of found) {
      if (levels.get(node) === Privacy.TextImage) {
        masked?.(node);
      }
    }
  };
  const guard = (match: () => void) => {
    try {
      match();
    } catch (error) {
      context.fault(
        Fault.Selector,
        1,
        isFailure(error) ? { name: error.name } : {}
      );
    }
  };
  return {
    /** Follow which nodes a mask newly covers. They may be recorded already. */
    onMask(listener: (node: Node) => void) {
      masked = listener;
    },
    rules,
    scan(root: Document | ShadowRoot) {
      guard(() => {
        for (const [name, selector] of settings.regions) {
          for (const node of root.querySelectorAll(selector)) {
            regions.add(node, String(name));
          }
        }
        const found = markMasked(root);
        for (const [id, selector] of settings.checksum) {
          for (const node of root.querySelectorAll(selector)) {
            checksums.set(node, id);
          }
        }
        for (const selector of unmasked) {
          for (const node of root.querySelectorAll(selector)) {
            levels.set(node, Privacy.None);
          }
        }
        announce(found);
      });
    },
    /** The other selectors do not apply in frames, but a mask must hide its matches there too. */
    scanMasks: (root: Document) => guard(() => announce(markMasked(root))),
  };
};
