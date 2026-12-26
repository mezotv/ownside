import { eventNode, isTag } from "@ownside/replay/dom";
import { observeSetter } from "@ownside/replay/patch";

import type { FieldPrivacy } from "./field-privacy.js";
import { listen } from "./listen.js";
import { maskText } from "./masking.js";
import type { Mirror } from "./mirror.js";
import { describePath } from "./selectors.js";
import type { Sink } from "./sink.js";

type Field = HTMLInputElement | HTMLSelectElement | HTMLTextAreaElement;
interface FieldState {
  isChecked: boolean;
  text: string;
}
interface InputOptions {
  fields: FieldPrivacy;
  mirror: Mirror;
  /** Text that stays out of the recording can still be looked for in requests. */
  onRedacted: (nodeID: number, value: string) => void;
  signal: AbortSignal;
  sink: Sink;
}
const maskedTypes = new Set(["password", "text", "textarea"]);

const isField = (node: Node): node is Field =>
  isTag(node, "input") || isTag(node, "textarea") || isTag(node, "select");
const isChoice = (field: Field): field is HTMLInputElement =>
  isTag(field, "input") &&
  (field.type === "radio" || field.type === "checkbox");

/** Record what form fields contain, whether a person or a script changes them. */
export const createInputs = ({
  fields,
  mirror,
  onRedacted,
  signal,
  sink,
}: InputOptions) => {
  const known = new WeakMap<Field, FieldState>();
  const report = (field: Field, state: FieldState) => {
    const last = known.get(field);
    if (last?.text === state.text && last.isChecked === state.isChecked) {
      return;
    }
    known.set(field, state);
    sink.add("browser.InputEvent", () => ({
      ...state,
      nodeId: mirror.idOf(field),
    }));
  };
  const record = (field: Field, isChange: boolean) => {
    const entry = mirror.get(field);
    if (!entry || fields.isPrivate(field)) {
      return;
    }
    const type = field.type.toLowerCase();
    const taint = entry.taint ?? "redact";
    const isMasked =
      entry.isTainted && (taint === "lipsum" || maskedTypes.has(type));
    if (isMasked) {
      onRedacted(entry.id, field.value);
    }
    const text = isMasked ? maskText(field.value, taint) : field.value;
    if (entry.isTainted && (!isMasked || text === "")) {
      return;
    }
    const isChecked = isChoice(field) && field.checked;
    if (isChange) {
      known.set(field, { isChecked, text });
      sink.add("browser.InputChangeEvent", () => ({
        isChecked,
        nodeId: entry.id,
        nodePath: describePath(field),
        text,
        type: field.type,
      }));
    } else {
      report(field, { isChecked, text });
    }
    if (type !== "radio" || !field.name || !isChecked) {
      return;
    }
    for (const other of document.querySelectorAll<HTMLInputElement>(
      `input[type=radio][name="${CSS.escape(field.name)}"]`
    )) {
      if (other !== field && !fields.isPrivate(other)) {
        report(other, { isChecked: false, text: other.value });
      }
    }
  };
  const onEvent = (event: Event) => {
    const target = eventNode(event);
    if (target && isField(target)) {
      record(target, event.type === "change");
    }
  };
  const onSet = (field: Field) => {
    if (mirror.get(field)) {
      setTimeout(() => {
        if (!signal.aborted) {
          record(field, false);
        }
      }, 0);
    }
  };
  const follow = (root: Document | ShadowRoot) =>
    listen(root, "change", signal, onEvent);
  return {
    /** Changes are not visible outside their shadow root. */
    follow,
    start() {
      const stops = [
        observeSetter(HTMLInputElement.prototype, "value", onSet),
        observeSetter(HTMLInputElement.prototype, "checked", onSet),
        observeSetter(HTMLSelectElement.prototype, "value", onSet),
        observeSetter(HTMLTextAreaElement.prototype, "value", onSet),
      ];
      signal.addEventListener(
        "abort",
        () => {
          for (const stop of stops) {
            stop();
          }
        },
        { once: true }
      );
      listen(document, "input", signal, onEvent);
      follow(document);
    },
  };
};
