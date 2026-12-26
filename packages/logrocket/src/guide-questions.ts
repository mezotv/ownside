import { createFrame, headingOf, icon, optionButton } from "./guide-card.js";
import type { Card, CardOptions } from "./guide-card.js";
import { box, merge, part } from "./guide-dom.js";
import type { Child } from "./guide-dom.js";
import type { Choice } from "./guide-model.js";
import { shuffle } from "./guide-shuffle.js";
import * as styles from "./guide-styles.js";
import { linkText } from "./guide-text.js";
import { isString } from "./items.js";
import type { Item } from "./items.js";

export interface QuestionOptions extends CardOptions {
  content: string;
  description: string;
}
interface AnswerOptions<Value> extends QuestionOptions {
  initial: Value | undefined;
  isReadOnly?: boolean;
  isRequired: boolean;
  onSubmit: (value: Value) => void;
}
const plainHeading = ({ content, description }: QuestionOptions) =>
  headingOf(content ? [content] : [], description ? [description] : []);
const paintBorder = (color: string) => (event: Event) => {
  if (event.currentTarget instanceof HTMLElement) {
    event.currentTarget.style.borderColor = color;
  }
};
/** Mark a field while it has the focus. */
const focusBorder = (primary: string) => ({
  blur: paintBorder(styles.border),
  focus: paintBorder(primary),
});
const valueOf = ({ currentTarget }: Event) =>
  currentTarget instanceof HTMLInputElement ||
  currentTarget instanceof HTMLTextAreaElement
    ? currentTarget.value
    : "";

/** A message with links, at the start or the end of a survey. */
export const messageCard = (
  options: QuestionOptions & { onContinue: () => void }
): Card => {
  const frame = createFrame(options);
  const { content, description, onContinue } = options;
  return () =>
    frame([headingOf(linkText(content), linkText(description))], {
      isBlocked: false,
      onNext: onContinue,
    });
};

export const textCard = (
  options: AnswerOptions<string> & {
    longest: number;
    placeholder: string | undefined;
  }
): Card => {
  const frame = createFrame(options);
  const {
    isReadOnly = false,
    isRequired,
    longest,
    placeholder,
    theme,
  } = options;
  let answer = options.initial ?? "";
  return () =>
    frame(
      [
        plainHeading(options),
        part("textarea", {
          attributes: { maxlength: String(longest), placeholder },
          disabled: isReadOnly,
          on: {
            ...focusBorder(theme.primary),
            input(event) {
              answer = valueOf(event).slice(0, longest);
              options.refresh();
            },
          },
          style: merge(
            isReadOnly ? styles.text.readOnlyArea : styles.text.area,
            `${styles.thinBorder};border-radius:${theme.radius / 2}px;border-color:${styles.border}`
          ),
          value: answer,
        }),
        box(styles.text.count, String(answer.length), "/", String(longest)),
      ],
      {
        isBlocked: isReadOnly || (isRequired && answer === ""),
        onNext() {
          if (answer || !isRequired) {
            options.onSubmit(answer);
          }
        },
      }
    );
};

const longestRange = 100;
const starIcon =
  "M12 1.8l3.1 6.6 7 .9-5.1 5 1.3 7.2L12 18l-6.3 3.5L7 14.3 1.9 9.3l7-.9z";
const faces: ReadonlyMap<number, readonly string[]> = new Map([
  [1, ["😐"]],
  [2, ["😞", "😄"]],
  [3, ["😞", "😐", "😄"]],
  [4, ["😞", "😕", "🙂", "😄"]],
]);
const allFaces = ["😞", "😕", "😐", "🙂", "😄"];
const ratingKind = (style: Item) => {
  if (style === 1) {
    return "star";
  }
  if (style === 2) {
    return "emoji";
  }
  const name = isString(style) ? style.toLowerCase() : "";
  return name === "star" || name === "emoji" ? name : "number";
};

export const ratingCard = (
  options: AnswerOptions<number | null> & {
    high: string;
    low: string;
    range: readonly [number, number];
    style: Item;
  }
): Card => {
  const frame = createFrame(options);
  const { high, isRequired, low, onSubmit, refresh, theme } = options;
  const { primary, radius } = theme;
  const kind = ratingKind(options.style);
  const [first, last] = options.range;
  const values = Array.from(
    { length: Math.min(last - first + 1, longestRange) },
    (_entry, index) => first + index
  );
  // Without a way back or a next question, the choice itself is the answer.
  const isConfirmed = Boolean(options.progress ?? options.onBack);
  const hasLabels = Boolean(low || high);
  const gap = `margin-bottom:${hasLabels ? "0.5rem" : "2rem"}`;
  let selected = options.initial ?? null;
  let hovered: number | null = null;
  const choose = (value: number) => () => {
    if (isConfirmed) {
      selected = value;
      refresh();
    } else {
      onSubmit(value);
    }
  };
  const hover = (value: number) => ({
    mouseenter() {
      hovered = value;
      refresh();
    },
    mouseleave() {
      hovered = null;
      refresh();
    },
  });
  const iconStyle = (value: number) => {
    const shown = selected ?? hovered;
    if (kind === "emoji") {
      return `opacity:${shown === value ? 1 : 0.4};font-size:2rem`;
    }
    const isFilled = shown !== null && value <= shown;
    return `color:${primary}${isFilled ? "" : "44"};font-size:1.5rem`;
  };
  const drawIcon = (index: number) => {
    if (kind === "star") {
      return icon(
        "0 0 24 24",
        { d: starIcon },
        { fill: "currentColor", size: ["1em", "1em"] }
      );
    }
    const drawn = faces.get(values.length) ?? allFaces;
    return drawn[Math.min(index, drawn.length - 1)];
  };
  const numberStyle = (value: number, isLast: boolean) => {
    const base = merge(
      styles.rating.number,
      isLast ? "border-right:none" : undefined
    );
    if (selected === value) {
      return merge(
        base,
        `outline-offset:-1px;z-index:1;position:relative;background:${primary};color:#FFFFFF;outline:2px solid ${primary}`
      );
    }
    return hovered === value ? merge(base, "background:#F5F5F5") : base;
  };
  const drawScale = () =>
    kind === "number"
      ? box(
          merge(styles.rating.numbers, `border-radius:${radius / 2}px;${gap}`),
          ...values.map((value, index) =>
            optionButton(
              numberStyle(value, index === values.length - 1),
              choose(value),
              { on: hover(value) },
              box(merge("font-weight:700"), String(value))
            )
          )
        )
      : box(
          merge(
            styles.rating.icons,
            `gap:${kind === "emoji" ? "0.75rem" : "0.5rem"};${gap}`
          ),
          ...values.map((value, index) =>
            optionButton(
              merge(styles.rating.icon, iconStyle(value)),
              choose(value),
              { on: hover(value) },
              drawIcon(index)
            )
          )
        );
  return () =>
    frame(
      [
        plainHeading(options),
        drawScale(),
        hasLabels
          ? box(
              styles.rating.labels,
              part("span", {}, low || undefined),
              part("span", {}, high || undefined)
            )
          : undefined,
      ],
      isConfirmed
        ? {
            isBlocked: isRequired && selected === null,
            onNext() {
              if (selected !== null || !isRequired) {
                onSubmit(selected);
              }
            },
          }
        : undefined
    );
};

const longestOther = 75;
const otherText = /^[a-z0-9 ]+$/iu;
const isSpecial = ({ metadata }: Choice) =>
  metadata === "OTHER" || metadata === "NONE";
/** Options such as "other" stay at the end. */
const orderChoices = (choices: readonly Choice[], isRandomized: boolean) =>
  isRandomized
    ? [
        ...shuffle(choices.filter((entry) => !isSpecial(entry))),
        ...choices.filter(isSpecial),
      ]
    : [...choices];

export const choiceCard = (
  options: Omit<AnswerOptions<Choice[]>, "onSubmit"> & {
    allowMultiple: boolean;
    choices: readonly Choice[];
    initialOrder: Choice[] | undefined;
    isRandomized: boolean;
    onSubmit: (value: Choice[], order: Choice[]) => void;
    /** Runs after the browser has drawn the card. */
    whenDrawn: (task: () => void) => void;
  }
): Card => {
  const frame = createFrame(options);
  const { allowMultiple, initial = [], isRequired, refresh, theme } = options;
  const { primary, radius } = theme;
  const order =
    options.initialOrder ?? orderChoices(options.choices, options.isRandomized);
  const other = order.findIndex(({ metadata }) => metadata === "OTHER");
  let selected = initial
    .map((answer) =>
      order.findIndex(
        (entry) =>
          entry.metadata === answer.metadata &&
          (entry.metadata === "OTHER" || entry.label === answer.label)
      )
    )
    .filter((index) => index >= 0);
  let written =
    initial.findLast(({ metadata }) => metadata === "OTHER")?.label ?? "";
  let field: Element | undefined;
  let wasOtherOpen = false;

  const toggle = (index: number) => {
    const isSelected = selected.includes(index);
    if (!allowMultiple || order[index]?.metadata === "NONE") {
      selected = isSelected ? [] : [index];
    } else {
      const kept = isSelected
        ? selected.filter((entry) => entry !== index)
        : [...selected, index];
      selected = kept.filter((entry) => order[entry]?.metadata !== "NONE");
    }
    refresh();
  };
  const answers = () =>
    selected.flatMap((index) => {
      const entry = order[index];
      return entry
        ? [
            {
              ...entry,
              label: (index === other && written.trim()) || entry.label,
            },
          ]
        : [];
    });
  const drawOther = () => {
    const isWrong = written.trim() !== "" && !otherText.test(written.trim());
    return [
      part("input", {
        attributes: { maxlength: String(longestOther), type: "text" },
        on: {
          ...focusBorder(primary),
          input(event) {
            written = valueOf(event);
            refresh();
          },
        },
        onCreate(element) {
          field = element;
        },
        style: styles.choice.other(radius / 2),
        value: written,
      }),
      isWrong
        ? part(
            "span",
            { style: styles.choice.problem },
            "Use letters and numbers only."
          )
        : undefined,
    ];
  };
  const drawMark = (isSelected: boolean): Child => {
    if (!isSelected) {
      return;
    }
    return allowMultiple
      ? icon(
          "0 0 10 8",
          {
            d: "M1.2 3.8L3.8 6.4 8.8 1.4",
            stroke: "#fff",
            "stroke-linecap": "round",
            "stroke-linejoin": "round",
            "stroke-width": "2",
          },
          { fill: "none", size: ["10", "8"] }
        )
      : box(merge(styles.choice.dot, `background:${primary}`));
  };
  const drawOption = ({ label, metadata }: Choice, index: number) => {
    const isSelected = selected.includes(index);
    const isOpen = isSelected && metadata === "OTHER";
    const edge = isSelected ? primary : styles.border;
    return part(
      "label",
      {
        key: `${label}-${metadata}-${index}`,
        style: merge(
          styles.choice.option,
          `align-items:${isOpen ? "flex-start" : "center"};border-radius:${radius / 2}px;border-color:${edge};background:${isSelected ? `${primary}11` : "transparent"}`
        ),
      },
      part("input", {
        attributes: { type: allowMultiple ? "checkbox" : "radio" },
        checked: isSelected,
        on: { change: () => toggle(index) },
        style: merge("display:none"),
      }),
      box(
        merge(
          styles.choice.mark,
          `margin-top:${isOpen ? ".15em" : "0px"};border-radius:${allowMultiple ? "4px" : "50%"};border-color:${edge};background:${allowMultiple && isSelected ? primary : "transparent"}`
        ),
        drawMark(isSelected)
      ),
      box(
        styles.choice.label,
        part("span", {}, label || undefined),
        ...(isOpen ? drawOther() : [])
      )
    );
  };
  return () => {
    const isOtherOpen = selected.includes(other);
    if (isOtherOpen && !wasOtherOpen) {
      options.whenDrawn(() => {
        if (field instanceof HTMLElement) {
          field.focus();
        }
      });
    }
    wasOtherOpen = isOtherOpen;
    const isIncomplete = isOtherOpen && !otherText.test(written.trim());
    const isBlocked = (isRequired && selected.length === 0) || isIncomplete;
    return frame(
      [
        plainHeading(options),
        box(styles.choice.list, ...order.map(drawOption)),
        box(
          styles.card.hint,
          allowMultiple ? "Select all that apply." : "Select one option."
        ),
      ],
      {
        isBlocked,
        onNext() {
          if (!isBlocked) {
            options.onSubmit(answers(), order);
          }
        },
      }
    );
  };
};

export const rankingCard = (
  options: AnswerOptions<string[]> & {
    entries: readonly string[];
    isRandomized: boolean;
  }
): Card => {
  const frame = createFrame(options);
  const { entries, initial, isRandomized, isRequired, refresh, theme } =
    options;
  const { primary } = theme;
  let order = [...(initial ?? (isRandomized ? shuffle(entries) : entries))];
  let drag: { from: number; to: number } | undefined;
  const rows: Element[] = [];

  const start = (index: number) => (event: Event) => {
    event.preventDefault();
    if (event instanceof PointerEvent && event.target instanceof Element) {
      event.target.setPointerCapture(event.pointerId);
    }
    drag = { from: index, to: index };
    refresh();
  };
  const move = (event: Event) => {
    if (!drag || !(event instanceof PointerEvent)) {
      return;
    }
    const index = rows.slice(0, order.length).findIndex((row) => {
      const { height, top } = row.getBoundingClientRect();
      return event.clientY < top + height / 2;
    });
    drag = { ...drag, to: index === -1 ? order.length - 1 : index };
    refresh();
  };
  const drop = () => {
    if (drag) {
      const { from, to } = drag;
      const moved = order[from];
      if (moved !== undefined && from !== to) {
        order = order.toSpliced(from, 1).toSpliced(to, 0, moved);
      }
      drag = undefined;
      refresh();
    }
  };
  const rowStyle = (index: number) => {
    if (drag?.from === index) {
      return merge(
        styles.ranking.dragged,
        `border-color:${primary};background:${primary}10`
      );
    }
    return drag?.to === index
      ? merge(
          styles.ranking.target,
          `border-color:${primary};background:${primary}08`
        )
      : merge(styles.ranking.row, `border-color:${styles.border}`);
  };
  const drawRow = (label: string, index: number) =>
    part(
      "div",
      {
        key: `${label}${index}`,
        onCreate(element) {
          rows[index] = element;
        },
        style: rowStyle(index),
      },
      part(
        "span",
        {
          on: { pointerdown: start(index), pointermove: move, pointerup: drop },
          style: styles.ranking.handle,
        },
        icon(
          "0 0 8 14",
          {
            d: "M1 1h2v2H1zM5 1h2v2H5zM1 6h2v2H1zM5 6h2v2H5zM1 11h2v2H1zM5 11h2v2H5z",
          },
          { fill: "currentColor", size: ["8", "14"] }
        )
      ),
      part("span", { style: styles.ranking.position }, String(index + 1)),
      part("span", { style: styles.ranking.label }, label || undefined)
    );
  return () =>
    frame(
      [
        plainHeading(options),
        box(styles.ranking.list, ...order.map(drawRow)),
        box(styles.card.hint, "Drag to reorder."),
      ],
      {
        isBlocked: isRequired && order.length === 0,
        onNext: () => options.onSubmit(order),
      }
    );
};
