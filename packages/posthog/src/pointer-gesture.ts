import { isEditable, isElement, isTextControl, targetOf } from "./elements.js";

const isField = (node: Node | EventTarget | null | undefined) =>
  isElement(node) && (isTextControl(node) || isEditable(node));

interface Gesture {
  clickDetail?: number;
  clickTarget?: Element;
  path: readonly EventTarget[];
  related: boolean;
  selectionChanged: boolean;
  trusted: boolean;
}

/** Walk outward through shadow roots. */
const isRelated = (start: Node | null, path: readonly EventTarget[]) => {
  const [first] = path;
  let node = start;
  while (node) {
    if (path.includes(node) || (isElement(first) && first.contains(node))) {
      return true;
    }
    const root = node.getRootNode();
    node = root instanceof ShadowRoot ? root.host : null;
  }
  return false;
};
const selectionTouches = (
  selection: Selection,
  path: readonly EventTarget[]
) => {
  const [first] = path;
  const range = selection.rangeCount > 0 ? selection.getRangeAt(0) : undefined;
  if (
    range &&
    isElement(first) &&
    range.startContainer.getRootNode() === first.getRootNode()
  ) {
    return range.collapsed
      ? isRelated(
          range.startContainer.childNodes[range.startOffset] ??
            range.startContainer,
          path
        )
      : range.intersectsNode(first);
  }
  return (
    isRelated(selection.focusNode, path) ||
    isRelated(selection.anchorNode, path)
  );
};
const deepActiveElement = () => {
  let active = document.activeElement;
  while (active?.shadowRoot?.activeElement) {
    active = active.shadowRoot.activeElement;
  }
  return active;
};

/** Find the field that holds the caret after a selection change. */
const caretPlace = (event: Event) => {
  const selection = getSelection();
  const focus = selection?.focusNode ?? null;
  const focused = isElement(focus) ? focus : focus?.parentElement;
  const active = deepActiveElement();
  const { activeElement: outer } = document;
  const target = targetOf(event);
  const caret = selection?.type === "Caret";
  /** The caret belongs to a component that hides its real position. */
  const hosted =
    caret &&
    focus !== null &&
    focus !== outer &&
    active !== null &&
    !active.shadowRoot &&
    focus.contains(outer);
  const inField = [target, focused, active].some(isField);
  let field: Element | null | undefined;
  if (isElement(target) && isField(target)) {
    field = target;
  } else if (caret && (inField || hosted)) {
    const inActive = isField(active) || hosted;
    field = inActive ? active : focused;
  }
  return { field, hosted, inField, selection };
};

/** Notice when a mouse click also selected text, so that it does not look dead. */
export class SelectionWatcher {
  #gesture: Gesture | undefined;
  #hadRange = getSelection()?.type === "Range";
  #timer: ReturnType<typeof setTimeout> | undefined;
  readonly #onChange: (time: number) => void;

  constructor(signal: AbortSignal, onChange: (time: number) => void) {
    this.#onChange = onChange;
    const options = { capture: true, signal };
    const forget = () => this.#forget();
    window.addEventListener(
      "mousedown",
      (event) => this.#press(event),
      options
    );
    window.addEventListener(
      "mouseup",
      (event) => this.#release(event),
      options
    );
    window.addEventListener(
      "mouseout",
      ({ relatedTarget }) => {
        if (relatedTarget === null) {
          forget();
        }
      },
      options
    );
    window.addEventListener("dragstart", forget, options);
    window.addEventListener("pointercancel", forget, options);
    window.addEventListener("blur", forget, { signal });
    document.addEventListener(
      "visibilitychange",
      () => {
        if (document.visibilityState === "hidden") {
          forget();
        }
      },
      { signal }
    );
    document.addEventListener(
      "selectionchange",
      (event) => this.#select(event),
      { signal }
    );
    signal.addEventListener("abort", forget, { once: true });
  }
  #forget() {
    clearTimeout(this.#timer);
    this.#gesture = undefined;
  }
  #press(event: MouseEvent) {
    this.#forget();
    if (event.button !== 0) {
      return;
    }
    const path = event.composedPath();
    const selection = getSelection();
    this.#gesture = {
      path,
      related: selection?.type === "Range" && selectionTouches(selection, path),
      selectionChanged: false,
      trusted: event.isTrusted,
    };
  }
  #release(event: MouseEvent) {
    const gesture = this.#gesture;
    if (!gesture || event.button !== 0 || event.isTrusted !== gesture.trusted) {
      return;
    }
    const released = event.composedPath();
    const target = gesture.path.find(
      (item): item is Element => isElement(item) && released.includes(item)
    );
    if (target) {
      gesture.clickTarget = target;
    }
    gesture.clickDetail = event.detail;
    this.#timer = setTimeout(() => this.#forget(), 0);
  }
  /** Whether this click ended a gesture that changed the selection. */
  finish(event: MouseEvent, target: Element) {
    const gesture = this.#gesture;
    const belongs =
      gesture &&
      event.button === 0 &&
      event.detail > 0 &&
      event.detail === gesture.clickDetail &&
      event.isTrusted === gesture.trusted &&
      target === gesture.clickTarget;
    if (!belongs) {
      return false;
    }
    this.#forget();
    return gesture.selectionChanged;
  }

  #select(event: Event) {
    const hadRange = this.#hadRange;
    const place = caretPlace(event);
    this.#hadRange = place.selection?.type === "Range";
    const ranged = hadRange || this.#hadRange;
    if (!ranged && !place.inField && !place.hosted) {
      return;
    }
    const gesture = this.#gesture;
    if (gesture && (ranged || place.inField)) {
      gesture.selectionChanged ||= SelectionWatcher.#concerns(
        gesture,
        place.selection,
        place.field,
        hadRange
      );
    }
    this.#onChange(Date.now());
  }
  static #concerns(
    gesture: Gesture,
    selection: Selection | null,
    field: Element | null | undefined,
    hadRange: boolean
  ) {
    if (field) {
      return isRelated(field, gesture.path);
    }
    if (selection && (selection.focusNode || selection.anchorNode)) {
      return selectionTouches(selection, gesture.path);
    }
    return hadRange && gesture.related;
  }
}
