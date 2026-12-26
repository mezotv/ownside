import { box, merge, part } from "./guide-dom.js";
import type { Child, Part, Styles } from "./guide-dom.js";
import { card } from "./guide-styles.js";

export interface Theme {
  primary: string;
  radius: number;
}
export interface Progress {
  current: number;
  style: string;
  total: number;
}
export interface CardOptions {
  buttonText: string;
  isMobile: () => boolean;
  /** Undefined hides the button. */
  onBack: (() => void) | undefined;
  onCancel: () => void;
  progress: Progress | undefined;
  /** Draw the card again after its state has changed. */
  refresh: () => void;
  theme: Theme;
}
/** One question or message. It keeps its state for as long as it is shown. */
export type Card = () => Part;

export const icon = (
  viewBox: string,
  drawing: Readonly<Record<string, string>>,
  {
    size,
    style,
    ...attributes
  }: {
    fill?: string;
    size?: readonly [string, string];
    style?: Styles;
    xmlns?: string;
  } = {}
) =>
  part(
    "svg",
    {
      attributes: {
        height: size?.[1],
        viewBox,
        width: size?.[0],
        ...attributes,
      },
      ...(style && { style }),
    },
    part("path", { attributes: drawing })
  );
const button = (
  style: Styles,
  onClick: () => void,
  { disabled, on }: { disabled?: boolean; on?: Part["on"] },
  ...children: Child[]
) =>
  part(
    "button",
    {
      attributes: { type: "button" },
      disabled,
      on: { click: onClick, ...on },
      style,
    },
    ...children
  );

const closeButton = (onCancel: () => void) =>
  button(
    card.close,
    onCancel,
    {},
    icon(
      "0 0 11 11",
      {
        d: "M1.4 .6L5.5 4.7 9.6 .6l.8.8L6.3 5.5l4.1 4.1-.8.8L5.5 6.3 1.4 10.4l-.8-.8L4.7 5.5 .6 1.4z",
        fill: "black",
      },
      {
        fill: "none",
        size: ["11", "11"],
        style: card.closeIcon,
        xmlns: "http://www.w3.org/2000/svg",
      }
    )
  );
const header = ({ onCancel, progress, theme: { primary } }: CardOptions) => {
  const close = closeButton(onCancel);
  if (!progress) {
    return box(card.header, close);
  }
  const { current, style, total } = progress;
  const isCounted = style === "steps" || style === "percentage";
  return box(
    undefined,
    style === "bar"
      ? box(
          merge(card.bar, `background:${primary}22`),
          box(
            merge(
              card.barValue,
              `width:${(current / total) * 100}%;background:${primary}`
            )
          )
        )
      : undefined,
    box(
      merge(
        card.header,
        `justify-content:${isCounted ? "space-between" : "flex-end"}`
      ),
      style === "steps"
        ? box(
            merge(card.steps, "margin-right:.9em"),
            ...Array.from({ length: total }, (_entry, index) =>
              box(
                merge(
                  card.step,
                  `background:${primary}${index < current ? "" : "22"}`
                )
              )
            )
          )
        : undefined,
      style === "percentage"
        ? box(card.percentage, String(current), " / ", String(total))
        : undefined,
      close
    )
  );
};

export const headingOf = (title: Child[], description: Child[]) =>
  box(
    card.heading,
    box(card.title, ...title),
    description.length > 0 ? box(card.description, ...description) : undefined
  );

/** The frame around a question: progress, a button to close it, and the way on. */
export const createFrame = (options: CardOptions) => {
  const { buttonText, isMobile, onBack, refresh, theme } = options;
  let isBackHovered = false;
  let isNextHovered = false;
  const { primary, radius } = theme;
  const corner = `border-radius:${radius / 2}px`;
  const hover = (change: (isHovered: boolean) => void) => ({
    mouseenter() {
      change(true);
      refresh();
    },
    mouseleave() {
      change(false);
      refresh();
    },
  });
  const footer = (onNext: () => void, isBlocked: boolean) => {
    const highlight = isNextHovered ? "filter:brightness(0.88)" : "";
    return box(
      card.actions,
      onBack &&
        button(
          merge(
            card.back,
            corner,
            isBackHovered ? "background:#F5F5F5" : undefined
          ),
          onBack,
          {
            on: hover((isHovered) => {
              isBackHovered = isHovered;
            }),
          },
          "Back"
        ),
      button(
        merge(
          card.action,
          `background:${primary};${corner}`,
          isBlocked ? `background:${primary}44` : highlight
        ),
        onNext,
        {
          disabled: isBlocked,
          on: hover((isHovered) => {
            isNextHovered = isHovered;
          }),
        },
        buttonText
      )
    );
  };
  return (
    children: Child[],
    next: { isBlocked: boolean; onNext: () => void } | undefined
  ) =>
    box(
      merge(
        card.frame,
        isMobile() ? "width:100%" : undefined,
        Number.isNaN(radius)
          ? undefined
          : `border-radius:${Math.max(0, Math.min(20, radius))}px`
      ),
      header(options),
      box(
        card.body,
        box(card.content, ...children),
        next && footer(next.onNext, next.isBlocked)
      )
    );
};
export const optionButton = button;
