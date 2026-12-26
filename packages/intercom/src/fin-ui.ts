import { quietly } from "@ownside/core/async";
import { fieldsOf, isText, listOf, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import { element } from "@ownside/widget/dom";

import { idOf, rowsOf } from "./data.js";
import { childrenOf, drawNode, propsOf } from "./fin-ui-parts.js";
import type { Services } from "./services.js";
import type { Answer } from "./session.js";

const catalog = "fin_ui.v1";
/** Tells the service what this messenger can draw. */
const capabilities = JSON.stringify({
  catalog,
  primitives: [
    "Card",
    "Group",
    "Rows",
    "Text",
    "Actions",
    "TextField",
    "Select",
    "DateTime",
    "Checkbox",
    "OptionList",
    "Image",
    "Carousel",
  ],
});
/** Whether the workspace lets the bot put forms in a message. */
const isEnabled = ({ features }: Services["data"]) =>
  Boolean(features.fin_skills_ui_parts);
export const finUiParams = (data: Services["data"]): Fields =>
  isEnabled(data) ? { fin_ui_capabilities: capabilities } : {};

const inputs = new Set(["Checkbox", "DateTime", "Select", "TextField"]);
const groups = new Set(["Card", "Carousel", "Group"]);
const isOneOf = (value: Value, ...names: string[]) =>
  isText(value) && names.includes(value);
const always = () => true;
/** Forms of each part that this messenger knows. */
const known = new Map<string, (node: Fields) => boolean>([
  [
    "Actions",
    (node) =>
      rowsOf(propsOf(node).actions).every(({ style }) =>
        isOneOf(style, "primary", "secondary")
      ),
  ],
  ["Card", always],
  ["Carousel", (node) => childrenOf(node).length > 0],
  ["Checkbox", always],
  ["DateTime", always],
  ["Group", always],
  [
    "Image",
    (node) => isOneOf(propsOf(node).aspect ?? "square", "landscape", "square"),
  ],
  ["OptionList", always],
  ["Rows", (node) => isOneOf(propsOf(node).variant, "lead", "details")],
  ["Select", always],
  ["Text", (node) => isOneOf(propsOf(node).style ?? "body", "body", "muted")],
  [
    "TextField",
    (node) => isOneOf(propsOf(node).variant, "shortText", "longText", "number"),
  ],
]);
const isKnown = (node: Fields): boolean => {
  const type = textOf(node.type) ?? "";
  return (
    known.get(type)?.(node) === true &&
    (!groups.has(type) ||
      (Array.isArray(node.children) && childrenOf(node).every(isKnown)))
  );
};
/** The form of a message, unless a part of it is unknown. */
const treeOf = (content: Fields) => {
  const { catalog: name, tree } = fieldsOf(content.public);
  return name === catalog && isKnown(fieldsOf(tree))
    ? fieldsOf(tree)
    : undefined;
};
const inputsOf = (node: Fields): Fields[] =>
  inputs.has(textOf(node.type) ?? "")
    ? [node]
    : childrenOf(node).flatMap(inputsOf);

/** Answer to a question in the form that the service takes. */
const answerOf = (node: Fields, value: Value): Value => {
  if (node.type === "Checkbox") {
    return value === true;
  }
  if (node.type !== "Select") {
    return value || null;
  }
  const options = listOf(propsOf(node).options);
  if (propsOf(node).multiple) {
    return listOf(value).filter((item) => options.includes(item));
  }
  return isText(value) && options.includes(value) ? value : null;
};

interface Form {
  content: Fields;
  errors: Fields;
  node: HTMLElement;
  notice: string | undefined;
  sending: boolean;
  /** Content of the message that this form started with. */
  source: string;
  /** What the visitor entered. */
  values: Record<string, Value>;
}
const valuesOf = ({ content, values }: Form): Fields => ({
  ...fieldsOf(fieldsOf(content.state).values),
  ...(content.inputs_enabled === true && values),
});
const actionOf = ({ content }: Form, id: string) =>
  fieldsOf(fieldsOf(content.actions)[id]);

/** Forms and choices that the bot puts in a message. */
export const createFinUi = (
  { data, labels, session, signal }: Services,
  conversation: () => string | undefined
) => {
  const forms = new Map<string, Form>();

  /** Take the answer of the service into the form. */
  const receive = (form: Form, answer: Answer | undefined) => {
    const value = fieldsOf(
      answer?.ok || answer?.status === 422 ? answer.value : undefined
    );
    const { field_errors: errors, form_error: notice } = fieldsOf(
      answer?.ok ? undefined : value.errors
    );
    form.errors = fieldsOf(errors);
    const next = fieldsOf(value.fin_ui_content);
    if (next.public) {
      form.content = next;
      if (next.inputs_enabled !== true) {
        form.values = {};
      }
    }
    if (!answer?.ok || !next.public) {
      form.notice =
        textOf(notice) ??
        (Object.keys(form.errors).length ? undefined : labels.formError);
    }
  };
  const draw = (part: string, form: Form) => {
    const { content, errors, notice, sending } = form;
    const footer = fieldsOf(content.footer);
    const failed = footer.tone === "error";
    const drawn = drawNode(treeOf(content) ?? {}, {
      change(id, value) {
        form.values[id] = value;
        form.errors = Object.fromEntries(
          Object.entries(form.errors).filter(([name]) => name !== id)
        );
      },
      content,
      errors,
      locked: sending || content.inputs_enabled !== true,
      press(id, withAnswers) {
        // oxlint-disable-next-line no-use-before-define -- These functions call each other after setup.
        void perform(part, form, id, withAnswers);
      },
      values: valuesOf(form),
      works(id) {
        const action = actionOf(form, id);
        return (
          !sending &&
          action.available === true &&
          Boolean(action.idempotency_key)
        );
      },
    });
    form.node.setAttribute("aria-busy", String(sending));
    form.node.replaceChildren(
      ...[
        drawn,
        notice ? element("p", { role: "alert" }, notice) : null,
        footer.text
          ? element(
              "p",
              { role: failed ? "alert" : "status" },
              `${footer.icon === "check" ? "✓ " : ""}${textOf(footer.text) ?? ""}`
            )
          : null,
      ].filter((child) => child !== null && child !== undefined)
    );
  };
  const perform = async (
    part: string,
    form: Form,
    id: string,
    withAnswers: boolean
  ) => {
    const place = conversation();
    const action = actionOf(form, id);
    if (form.sending || !place) {
      return;
    }
    const { content } = form;
    const values = valuesOf(form);
    const questions =
      withAnswers && action.collects_inputs !== false
        ? inputsOf(treeOf(content) ?? {})
        : [];
    form.sending = true;
    form.errors = {};
    form.notice = undefined;
    draw(part, form);
    const answer = await quietly(
      // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
      session.send(`/conversations/${place}/fin_ui_action`, {
        // oxlint-disable-next-line sort-keys -- The service receives the fields in this order.
        fin_ui_params: JSON.stringify({
          part_id: part,
          action_id: id,
          idempotency_key: action.idempotency_key,
          values: Object.fromEntries(
            questions.map((node) => {
              const name = idOf(node.id);
              return [name, answerOf(node, values[name])];
            })
          ),
        }),
        fin_ui_capabilities: capabilities,
      })
    );
    form.sending = false;
    if (signal.aborted || form.content !== content) {
      return;
    }
    receive(form, answer);
    draw(part, form);
    form.node.querySelector<HTMLElement>("[aria-invalid=true]")?.focus();
  };

  return {
    /** The form of one part. The same element keeps what the visitor entered. */
    form(part: Fields) {
      const content = fieldsOf(part.fin_ui_content);
      if (!isEnabled(data) || !treeOf(content)) {
        return;
      }
      const id = idOf(part.id);
      const source = JSON.stringify(content);
      const present = forms.get(id);
      if (present?.source === source) {
        return present.node;
      }
      const form: Form = {
        content,
        errors: {},
        node: present?.node ?? element("div", { class: "rich" }),
        notice: undefined,
        sending: false,
        source,
        values: {},
      };
      forms.set(id, form);
      draw(id, form);
      return form.node;
    },
  };
};
