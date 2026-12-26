import { fieldsOf, isNumber, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

import type { Part } from "./embed-parts.js";
import type { EmbedState } from "./embed-state.js";
import type { Answer } from "./embed-values.js";
import type { View, ViewChild } from "./forms-view.js";

export type Attributes = NonNullable<View["attributes"]>;
export interface EmbedNotes {
  /** Forget what the page or visitor noted about one text. */
  drop: (kind: string, name: string) => void;
  note: (kind: string, values: Record<string, boolean | string>) => void;
  read: (kind: string, name: string) => Value;
}
/** The text for the whole form above its buttons. */
export interface EmbedAlert {
  /** Counts the attempts, so that screen readers hear the same text again. */
  attempt: number;
  text: string;
  warning: string;
}
export interface ViewHost {
  alert: () => EmbedAlert | undefined;
  /** The country of the visitor, if HubSpot knows it. */
  country: () => string;
  /** The answers have arrived, but the form stays on the page. */
  isDone: () => boolean;
  /** The ID of the form element. */
  htmlId: string;
  /** Every ID in the form starts with this. */
  instanceId: string;
  isSending: () => boolean;
  /** HubSpot is looking up which questions it can leave out. */
  isShortening: () => boolean;
  locale: string;
  next: () => void;
  notes: EmbedNotes;
  previous: () => void;
  redraw: () => void;
  reset: () => void;
  settings: Fields;
  signal: AbortSignal;
  state: EmbedState;
  text: (key: string, values?: Record<string, string>) => string;
  /** What HubSpot says about the email address, below its field. */
  emailInfo: () => ViewChild;
  /** The text about the files of a field, while they are on their way. */
  uploadInfo: (name: string) => string;
  upload: (name: string, files: readonly File[]) => void;
}

const kebab = (name: string) =>
  name.startsWith("--")
    ? name
    : name
        .replace(/^(?:Webkit|Moz|ms)(?=[A-Z])/u, "-$&")
        .replaceAll(/[A-Z]/gu, (letter) => `-${letter.toLowerCase()}`)
        .replace(/^--/u, "-");
const plainNumbers =
  /^(?:flex(?:-grow|-shrink)?|font-weight|line-clamp|line-height|opacity|order|orphans|widows|z-index|zoom)$/u;
/** The control that an event belongs to. */
export const controlOf = (event: Event) =>
  // SAFETY: Only the controls of a form get the listeners that call this.
  event.currentTarget as HTMLInputElement;
export const keyOf = (event: Event) =>
  // SAFETY: Only the listeners of key events call this.
  event as KeyboardEvent;
export const htmlOf = (element: Element) =>
  // SAFETY: The views of a form only create HTML elements around their icons.
  element as HTMLElement;
/** The styles that an account gives to one part, as the browser understands them. */
export const styleText = (...sources: readonly Value[]) => {
  const { style } = document.createElement("i");
  for (const [name, value] of sources.flatMap((source) =>
    Object.entries(fieldsOf(source))
  )) {
    const property = kebab(name);
    const text =
      isNumber(value) && value !== 0 && !plainNumbers.test(property)
        ? `${value}px`
        : String(value ?? "").trim();
    style.setProperty(property, text);
  }
  return style.cssText || undefined;
};
/** Turn entities into characters, and leave everything else. */
export const decoded = (text: string) =>
  text.replaceAll(
    /&#?\w+;/gu,
    (entity) =>
      new DOMParser().parseFromString(entity, "text/html").body.textContent
  );
const rightToLeft = /AR(?:_[A-Z]+)?|FA|HE|UR/iu;
export const isRightToLeft = (locale: string) => rightToLeft.test(locale);
/** A language as browsers write it. Others stay out of the page. */
export const languageOf = (locale: string) => {
  try {
    return Intl.getCanonicalLocales(locale.replaceAll("_", "-"))[0];
  } catch {
    // Accounts can store names that are no languages.
  }
};

export const block = (
  name: string,
  attributes: Attributes,
  children: readonly ViewChild[],
  tag = "div"
): View => ({
  attributes: {
    class: `hsfc-${name}`,
    "data-hsfc-id": name,
    ...attributes,
  },
  children,
  key: String(attributes.id ?? name),
  tag,
});
/** An element that only carries a class. */
export const plain = (
  name: string,
  children: readonly ViewChild[],
  attributes: Attributes = {},
  tag = "div"
): View => ({
  attributes: { class: `hsfc-${name}`, ...attributes },
  children,
  key: String(attributes.id ?? name),
  tag,
});
export const hiddenInput = (
  value: string,
  attributes: Attributes = {}
): View => ({
  attributes: { type: "hidden", ...attributes },
  key: "value",
  tag: "input",
  value,
});

interface LabelOptions {
  /** What stands before the text, such as a check box. */
  before?: ViewChild;
  /** Labels of groups belong to no control. */
  isGroup?: boolean;
  marksWithoutText?: boolean;
}
const textOfLabel = (html: string, isMarked: boolean): View => ({
  children: [
    html !== "" && { html, key: "text", tag: "span" },
    isMarked && plain("FieldLabel__RequiredIndicator", ["*"], {}, "span"),
  ],
  key: "label",
  tag: "span",
});
/** The label, texts and problem around every kind of field. */
export const createShell = ({
  instanceId,
  locale,
  text,
}: Pick<ViewHost, "instanceId" | "locale" | "text">) => {
  const lang = languageOf(locale);
  const idOf = ({ id }: Part) => `${instanceId}-${id}`;
  const errorAlert = (message: string, attributes: Attributes = {}) =>
    block("ErrorAlert", { "aria-live": "polite", lang, ...attributes }, [
      plain(
        "ScreenReaderOnly",
        [`${text("GLOBAL_ERROR_PREFIX") || "Error:"} `],
        {},
        "span"
      ),
      message,
    ]);
  const infoAlert = (message: ViewChild, attributes: Attributes = {}) =>
    block("InfoAlert", { "aria-live": "polite", lang, ...attributes }, [
      message,
    ]);
  const labelOf = (
    part: Part,
    { before, isGroup, marksWithoutText }: LabelOptions = {}
  ): View =>
    block(
      "FieldLabel",
      {
        for: isGroup ? undefined : `${idOf(part)}-input`,
        id: `${idOf(part)}-label`,
        lang,
        style: styleText(part.source.labelStyle),
      },
      [
        before,
        textOfLabel(
          part.label,
          part.isRequired && (part.label !== "" || marksWithoutText === true)
        ),
      ],
      "label"
    );
  const noteOf = (part: Part, name: "description" | "footer"): ViewChild => {
    const html = textOf(part.source[name]);
    return (
      Boolean(html) && {
        ...block(
          name === "footer" ? "FieldFooter" : "FieldDescription",
          {
            id: `${idOf(part)}-${name}`,
            lang,
            style: styleText(part.source[`${name}Style`]),
          },
          []
        ),
        html,
      }
    );
  };
  const problemOf = ({ isChecking, isDirty, problems }: Answer) => {
    const [first] = problems;
    return isDirty && !isChecking && first
      ? text(`FIELD_ERROR_${first.key}`, first.values) ||
          first.message ||
          `FIELD_ERROR_${first.key}`
      : "";
  };
  return {
    describedBy: (part: Part, problem: string) => {
      if (problem) {
        return `${idOf(part)}-error`;
      }
      return part.source.description ? `${idOf(part)}-description` : undefined;
    },
    errorAlert,
    /** Put a control into its field. */
    fieldOf(
      name: string,
      part: Part,
      problem: string,
      {
        control,
        info,
        label = labelOf(part),
        ...more
      }: {
        control: ViewChild | readonly ViewChild[];
        info?: ViewChild;
        label?: ViewChild;
        on?: NonNullable<View["on"]>;
      }
    ): View {
      const id = idOf(part);
      return {
        ...block(name, { id, style: styleText(part.source.style) }, [
          label,
          noteOf(part, "description"),
          ...[control].flat(),
          noteOf(part, "footer"),
          problem !== "" &&
            errorAlert(problem, {
              id: `${id}-error`,
              style: styleText(part.source.errorStyle),
            }),
          info &&
            infoAlert(info, {
              id: `${id}-info`,
              style: styleText(part.source.infoStyle),
            }),
        ]),
        ...more,
      };
    },
    idOf,
    infoAlert,
    labelOf,
    lang,
    noteOf,
    problemOf,
    textOfLabel,
  };
};
export type EmbedShell = ReturnType<typeof createShell>;
/** What every kind of field draws with. */
export interface FieldKit {
  host: ViewHost;
  shell: EmbedShell;
}
export type DrawField = (
  part: Part,
  answer: Answer
) => ViewChild | readonly ViewChild[];

/** Whether the focus stays within an element. */
export const staysWithin = (event: Event) => {
  // SAFETY: Only focus events reach the listeners that call this, on HTML elements.
  const { currentTarget, relatedTarget } = event as FocusEvent & {
    currentTarget: Element;
    relatedTarget: Node | null;
  };
  return relatedTarget !== null && currentTarget.contains(relatedTarget);
};
/** Fields of several controls count as one, which the focus enters and leaves. */
export const focusOf = (
  { state }: ViewHost,
  { name }: Part,
  left?: () => void
): NonNullable<View["on"]> => ({
  focusin(event) {
    if (!staysWithin(event)) {
      state.focus(name);
    }
  },
  focusout(event) {
    if (!staysWithin(event)) {
      left?.();
      state.blur(name);
    }
  },
});
