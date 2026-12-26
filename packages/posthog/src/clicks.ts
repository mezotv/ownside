import {
  holdsInput,
  isElement,
  isReadable,
  matchesAny,
  pathOf,
  targetOf,
} from "./elements.js";

const maxMovement = 5;
export const defaultIgnored = [
  ".ph-no-autocapture",
  "[data-ph-no-autocapture]",
];

interface Press {
  excluded: boolean;
  owner: string;
  pointer: number;
  released: boolean;
  target: Element;
  x: number;
  y: number;
}
const isNear = (press: Press, event: MouseEvent) =>
  Math.abs(event.clientX - press.x) <= maxMovement &&
  Math.abs(event.clientY - press.y) <= maxMovement;

/**
 * A click lands on the body when the pressed element moved away before the
 * release. Remember what the visitor pressed, so that the event names it.
 */
export class PressedElement {
  readonly #ignored: () => readonly string[];
  readonly #owner: () => string;
  #press: Press | undefined;
  #timer: ReturnType<typeof setTimeout> | undefined;

  constructor(owner: () => string, ignored: () => readonly string[]) {
    this.#owner = owner;
    this.#ignored = ignored;
  }
  forget() {
    clearTimeout(this.#timer);
    this.#press = undefined;
  }
  #isExcluded(element: Element) {
    const { complete, path } = pathOf(element);
    return (
      !complete ||
      !isReadable(element) ||
      holdsInput(element) ||
      matchesAny(path, this.#ignored())
    );
  }
  observe(event: PointerEvent) {
    if (event.type === "pointercancel") {
      this.forget();
      return;
    }
    if (event.type === "pointerdown") {
      this.#start(event);
      return;
    }
    const press = this.#press;
    if (!press) {
      return;
    }
    if (event.pointerId !== press.pointer || !isNear(press, event)) {
      this.forget();
    } else if (event.type === "pointerup") {
      press.released = true;
      this.#timer = setTimeout(() => this.forget(), 0);
    }
  }
  #start(event: PointerEvent) {
    this.forget();
    const target = targetOf(event);
    if (
      event.isPrimary &&
      event.button === 0 &&
      !event.ctrlKey &&
      isElement(target)
    ) {
      this.#press = {
        excluded: this.#isExcluded(target),
        owner: this.#owner(),
        pointer: event.pointerId,
        released: false,
        target,
        x: event.clientX,
        y: event.clientY,
      };
    }
  }
  /** The element a click belongs to. Null means that it must not be reported. */
  resolve(event: MouseEvent) {
    const press = this.#press;
    this.forget();
    const target = targetOf(event);
    const { body, documentElement: root } = document;
    const applies =
      press?.released &&
      press.target.isConnected &&
      press.owner === this.#owner() &&
      event instanceof PointerEvent &&
      event.pointerId === press.pointer &&
      (event.detail > 0 || ["pen", "touch"].includes(event.pointerType)) &&
      event.button === 0 &&
      isNear(press, event) &&
      (target === body || target === root);
    if (!press || !applies) {
      return;
    }
    return press.excluded || [root, body].some((item) => this.#isExcluded(item))
      ? null
      : press.target;
  }
}
