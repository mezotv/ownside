import type { Value } from "@ownside/core/values";

/**
 * React reports an error, and may render the page again, when a script changes
 * markup before React has taken it over. Changes wait until that is done.
 */
interface Fiber {
  alternate?: Fiber | null;
  child?: Fiber | null;
  effectTag?: number;
  flags?: number;
  memoizedState?: { dehydrated?: Value; isDehydrated?: boolean } | null;
  return?: Fiber | null;
  sibling?: Fiber | null;
  subtreeFlags?: number;
  tag?: number;
}
interface FiberRoot {
  current?: Fiber;
}
type Reactive = Node & Record<string, { stateNode?: FiberRoot } | undefined>;

const limit = 30_000;
const placement = 2;
const hydrating = { current: 4096, legacy: 1024 };
const hostRoot = 3;
/** Suspense and Activity boundaries, whose content can arrive later. */
const boundaries = new Set([13, 31]);
const streamMarkers = new Set(["$", "$!", "$?", "$~"]);
const frameworkGlobals = ["__next_f", "__reactRouterContext", "__remixContext"];
const rendered = "#__NEXT_DATA__, #___gatsby, [data-reactroot]";
const announced =
  'script[src*="/_next/"], link[href*="/_next/"], meta[name="generator"][content^="Gatsby"], link[rel="modulepreload"]';

const propertyOf = (node: Node, prefix: string) => {
  const key = Object.keys(node).find((name) => name.startsWith(prefix));
  const plain: Node = node;
  // SAFETY: React stores its own records under these random names.
  return key ? (plain as Reactive)[key] : undefined;
};
const hasStreamMarker = () => {
  const comments = document.createTreeWalker(document, NodeFilter.SHOW_COMMENT);
  while (comments.nextNode()) {
    if (streamMarkers.has(comments.currentNode.nodeValue ?? "")) {
      return true;
    }
  }
  return false;
};
const isFlagged = (fiber: Fiber, flags: number) => {
  const value = fiber.flags ?? fiber.effectTag ?? 0;
  // oxlint-disable-next-line no-bitwise -- React defines these as bit flags.
  return (value & flags) !== 0;
};
const isWaiting = ({ memoizedState, tag }: Fiber) =>
  boundaries.has(tag ?? 0) && Boolean(memoizedState?.dehydrated);

const isFiberReady = (first: Fiber) => {
  if (!("flags" in first) && !("effectTag" in first)) {
    return true;
  }
  const pending =
    "subtreeFlags" in first ? hydrating.current : hydrating.legacy;
  const flags = first.alternate ? 0 : placement + pending;
  let fiber = first;
  while (fiber.return) {
    if (isFlagged(fiber, flags) || isWaiting(fiber)) {
      return false;
    }
    fiber = fiber.return;
  }
  return fiber.tag === hostRoot;
};

export const createHydration = () => {
  let answer: boolean | undefined;
  let settled: FiberRoot | undefined;
  /** Whether the server rendered this page for React. */
  const isHydrated = () => {
    if (answer !== undefined) {
      return answer;
    }
    const isParsed = document.readyState !== "loading";
    const found =
      frameworkGlobals.some((name) => name in globalThis) ||
      hasStreamMarker() ||
      (isParsed && Boolean(document.querySelector(rendered)));
    if (found || isParsed) {
      answer = found;
    }
    return (
      found || (!isParsed && Boolean(document.head.querySelector(announced)))
    );
  };
  /** Whether nothing under this root still waits for its markup. */
  const isSettled = (root: FiberRoot | undefined) => {
    if (!root?.current || root === settled) {
      return true;
    }
    if (root.current.memoizedState?.isDehydrated) {
      return false;
    }
    const queue: Fiber[] = [root.current];
    for (const fiber of queue) {
      if (isWaiting(fiber)) {
        return false;
      }
      for (const next of [fiber.child, fiber.sibling]) {
        if (next) {
          queue.push(next);
        }
      }
    }
    settled = root;
    return true;
  };
  const containerState = (node: Node) => {
    if ("_reactRootContainer" in node && node._reactRootContainer) {
      return true;
    }
    const container = propertyOf(node, "__reactContainer$");
    return container ? isSettled(container.stateNode) : undefined;
  };
  /** Markup that React does not know is ready once the root around it is. */
  const isOutsideReady = (element: Element) => {
    let node: Node | null = element;
    while (node) {
      const state = containerState(node);
      if (state !== undefined) {
        return state;
      }
      node = node.parentNode;
    }
    const states = document.body
      ? [document.body, ...document.body.children]
          .map(containerState)
          .filter((state) => state !== undefined)
      : [];
    return states.length > 0 && states.every(Boolean);
  };
  return {
    /** Whether a change to this element is safe, or has waited long enough. */
    isReady(element: Element, startTime: number) {
      if (element === document.documentElement) {
        return true;
      }
      if (element === document.head) {
        return Boolean(document.body);
      }
      if (!isHydrated() || Date.now() - startTime > limit) {
        return true;
      }
      const record =
        propertyOf(element, "__reactFiber$") ??
        propertyOf(element, "__reactInternalInstance$");
      if (!record) {
        return isOutsideReady(element);
      }
      const known: object = record;
      // SAFETY: React stores the fiber of an element under this name.
      return isFiberReady(known as Fiber);
    },
  };
};
export type Hydration = ReturnType<typeof createHydration>;
