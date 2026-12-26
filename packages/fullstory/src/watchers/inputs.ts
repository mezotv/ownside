import { later } from "@ownside/core/client";
import { eventNode, isElement, isShadowRoot } from "@ownside/replay/dom";

import { privacyLevels } from "../blocks.js";
import { afterCall, afterSet } from "../hooks.js";
import { kinds } from "../kinds.js";
import type { NodeRecord } from "../nodes.js";
import type { CreateWatcher, Scope } from "../scope.js";
import { maskText } from "../scrub.js";
import { isTrusted, readLater } from "./targets.js";

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
type State = "checked" | "indeterminate";
const names = new Set(["input", "select", "textarea"]);

const isField = (node: Node | null | undefined): node is Field =>
  node !== null &&
  node !== undefined &&
  isElement(node) &&
  names.has(node.localName);
const isInput = (field: Field): field is HTMLInputElement =>
  field.localName === "input";
const isSelect = (field: Field): field is HTMLSelectElement =>
  field.localName === "select";
const isRadio = (field: Field): field is HTMLInputElement =>
  isInput(field) && field.type === "radio";
const isToggle = (field: Field): field is HTMLInputElement =>
  isInput(field) && (field.type === "checkbox" || field.type === "radio");

const valueOf = (field: Field) =>
  isToggle(field) ? String(field.checked) : field.value;

/** The value that the markup gives a field. */
const markupValue = (field: Field) => {
  if (!isSelect(field)) {
    return field.getAttribute("value") ?? "";
  }
  const option =
    field.querySelector<HTMLOptionElement>("option[selected]") ??
    field.querySelector("option");
  return option?.value ?? "";
};
const differsFromMarkup = (field: Field) => {
  if (isRadio(field)) {
    return field.checked || field.hasAttribute("checked");
  }
  return isToggle(field)
    ? field.checked !== field.hasAttribute("checked")
    : field.value !== markupValue(field);
};

const isShown = (field: Field) => {
  const { height, width } = field.getBoundingClientRect();
  return width > 0 && height > 0;
};

const focused = (root: Document) => {
  let active = root.activeElement;
  while (active?.shadowRoot?.activeElement) {
    active = active.shadowRoot.activeElement;
  }
  return active;
};

class Inputs {
  readonly #scope: Scope;
  readonly #values = new Map<number, string>();
  readonly #states = new Map<string, boolean>();
  /** The chosen button of each group. */
  readonly #chosen = new Map<string, number>();
  /** Changes by scripts, which often set a value several times. */
  readonly #changed = new Map<Field, string>();
  /** Lists whose options are not recorded yet. */
  readonly #incomplete = new Set<Field>();
  #isWaiting = false;

  constructor(scope: Scope) {
    this.#scope = scope;
  }

  add({ id, node }: NodeRecord) {
    if (!isField(node) || !this.#scope.tree.openId(node)) {
      return;
    }
    if (isInput(node) && node.indeterminate) {
      this.setState(node, "indeterminate", true);
    }
    if (differsFromMarkup(node)) {
      this.#record(node, false, true);
    } else if (isRadio(node)) {
      if (node.checked) {
        this.#chosen.set(this.#groupOf(node), id);
      }
    } else {
      this.#values.set(id, valueOf(node));
    }
  }

  remove({ id, node }: NodeRecord) {
    this.#values.delete(id);
    if (isField(node)) {
      this.#incomplete.delete(node);
      this.#changed.delete(node);
    }
  }

  onChange(field: Field, trusted: boolean, value = valueOf(field)) {
    if (
      this.#scope.tree.openId(field) &&
      (trusted || this.differs(field, value))
    ) {
      this.#record(field, trusted);
    }
  }

  /** Wait until the script is done, because only the last value counts. */
  collect(field: Field, value = valueOf(field)) {
    if (!this.#scope.tree.openId(field)) {
      return;
    }
    this.#changed.set(field, value);
    if (this.#isWaiting) {
      return;
    }
    this.#isWaiting = true;
    later(this.#scope.signal, 0, () => {
      this.#isWaiting = false;
      const changed = [...this.#changed];
      this.#changed.clear();
      for (const [target, latest] of changed) {
        this.onChange(target, false, latest);
      }
    });
  }

  onSet(field: Field, value: string) {
    if (this.#scope.tree.openId(field) && this.differs(field, value)) {
      this.collect(field, value);
    }
  }

  setState(field: HTMLInputElement, name: State, value: boolean) {
    const id = this.#scope.tree.openId(field);
    const key = `${id} ${name}`;
    if (id && this.#states.get(key) !== value) {
      this.#states.set(key, value);
      this.#scope.record(kinds.inputState, [id, name, value]);
    }
  }

  readonly tick = () => {
    for (const field of this.#incomplete) {
      if (this.#hasOptions(field)) {
        this.#incomplete.delete(field);
        this.#record(field, false);
      }
    }
  };

  differs(field: Field, value = valueOf(field)) {
    const id = this.#scope.tree.id(field);
    return isRadio(field)
      ? (this.#chosen.get(this.#groupOf(field)) === id) !== (value === "true")
      : this.#values.get(id) !== value;
  }

  #groupOf(field: HTMLInputElement) {
    const { tree } = this.#scope;
    return `${tree.id(field.closest("form"))}:${field.name || `_fs_${tree.id(field)}`}`;
  }

  #hasOptions(field: Field) {
    return (
      !isSelect(field) ||
      [...field.options].every((option) => this.#scope.tree.openId(option))
    );
  }

  #record(field: Field, trusted: boolean, initial = false) {
    const { record, tree } = this.#scope;
    const known = tree.get(field);
    // A rule that excludes the field can be newer than its description.
    if (!known || tree.privacyNow(field) === privacyLevels.exclude) {
      return;
    }
    if (!this.#hasOptions(field)) {
      this.#incomplete.add(field);
      return;
    }
    const value = valueOf(field);
    if (isRadio(field)) {
      const group = this.#groupOf(field);
      if (value === "true") {
        this.#chosen.set(group, known.id);
      } else if (this.#chosen.get(group) === known.id) {
        this.#chosen.delete(group);
      }
    } else {
      this.#values.set(known.id, value);
    }
    const shown = readLater(this.#scope, () => isShown(field));
    const hidden = tree.hides(field);
    record(kinds.change, [known.id], () => [
      known.id,
      hidden || known.masked || tree.hides(field) ? maskText(value) : value,
      trusted,
      shown(),
      initial,
    ]);
  }
}

const watchSetters = (scope: Scope, inputs: Inputs) => {
  const {
    HTMLInputElement: input,
    HTMLOptionElement: option,
    HTMLSelectElement: select,
    HTMLTextAreaElement: area,
  } = scope.view;
  afterSet(scope, input.prototype, "value", (field, value) =>
    inputs.onSet(field, isToggle(field) ? valueOf(field) : String(value))
  );
  afterSet(scope, input.prototype, "checked", (field, value) => {
    inputs.setState(field, "checked", value);
    inputs.onSet(field, valueOf(field));
  });
  afterSet(scope, input.prototype, "indeterminate", (field, value) =>
    inputs.setState(field, "indeterminate", Boolean(value))
  );
  afterSet(scope, area.prototype, "value", (field, value) =>
    inputs.onSet(field, String(value))
  );
  for (const key of ["value", "selectedIndex"] as const) {
    afterSet(scope, select.prototype, key, (field) =>
      inputs.onSet(field, valueOf(field))
    );
  }
  afterSet(scope, option.prototype, "selected", (target) => {
    const list = target.closest("select");
    if (list) {
      inputs.onSet(list, valueOf(list));
    }
  });
  for (const key of ["stepUp", "stepDown"] as const) {
    afterCall(scope, input.prototype, key, (field) =>
      inputs.onSet(field, valueOf(field))
    );
  }
};

const withField =
  (handle: (field: Field, event: Event) => void) => (event: Event) => {
    const node = eventNode(event);
    if (isField(node)) {
      handle(node, event);
    }
  };

/** Record what visitors and scripts enter into fields. */
export const watchInputs: CreateWatcher = (scope) => {
  const { collect, listen, view } = scope;
  const inputs = new Inputs(scope);
  const onChange = withField((field, event) =>
    inputs.onChange(field, isTrusted(event))
  );
  listen(view, ["change"], onChange);
  listen(
    view,
    ["input"],
    withField((field) => inputs.collect(field))
  );
  listen(view, ["keydown", "keyup"], (event) => {
    const active = focused(view.document);
    if (isField(active) && inputs.differs(active)) {
      inputs.onChange(active, isTrusted(event));
    }
  });
  watchSetters(scope, inputs);
  collect(inputs.tick);
  return {
    onAdd(record) {
      if (isShadowRoot(record.node)) {
        listen(record.node, ["change"], (event) => {
          // Events that leave the shadow root also reach the page.
          if (!event.composed) {
            onChange(event);
          }
        });
      }
      inputs.add(record);
    },
    onRemove: (record) => inputs.remove(record),
  };
};
