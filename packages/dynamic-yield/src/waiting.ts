import { every, later } from "@ownside/core/client";

import { readGlobal } from "./globals.js";

export const elementsFor = (selector: string): HTMLElement[] => {
  try {
    return [...document.querySelectorAll<HTMLElement>(selector)];
  } catch {
    return [];
  }
};

/** Look for elements every now and then. Resolves to nothing when time is up. */
export const findElements = (
  selector: string,
  {
    delay = 50,
    repeats = 100,
    signal,
  }: {
    delay?: number;
    repeats?: number;
    signal: AbortSignal;
  }
) => {
  const { promise, resolve } = Promise.withResolvers<HTMLElement[]>();
  let count = 0;
  const look = () => {
    const found = elementsFor(selector);
    if (found.length || signal.aborted) {
      resolve(signal.aborted ? [] : found);
      return;
    }
    count += 1;
    if (repeats === -1 || count <= repeats) {
      later(signal, delay, look);
    } else {
      resolve([]);
    }
  };
  look();
  return promise;
};

/** Run a task once an element comes close to the window. */
export const whenNear = (
  elements: Element[],
  signal: AbortSignal,
  task: () => void
) => {
  const observer = new IntersectionObserver(
    (entries) => {
      if (entries.some(({ isIntersecting }) => isIntersecting)) {
        observer.disconnect();
        task();
      }
    },
    { rootMargin: "200px" }
  );
  for (const element of elements) {
    observer.observe(element);
  }
  signal.addEventListener("abort", () => observer.disconnect());
};

const isDefined = (path: string) => readGlobal(path) !== undefined;

/** Wait until global variables that other scripts define exist. */
export const whenDefined = (
  paths: string[],
  signal: AbortSignal,
  task: () => void
) => {
  if (paths.every(isDefined)) {
    task();
    return;
  }
  const stop = every(signal, 20, () => {
    if (paths.every(isDefined)) {
      stop();
      task();
    }
  });
};
