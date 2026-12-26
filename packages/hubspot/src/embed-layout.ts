import { fieldsOf, isNumber, textOf } from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";
import { isPassiveAddress } from "@ownside/widget/markup";

import type { Part } from "./embed-parts.js";
import { block, decoded, plain, styleText } from "./embed-shell.js";
import type { Attributes, FieldKit } from "./embed-shell.js";
import type { View, ViewChild } from "./forms-view.js";

/** Some parts consist of several elements without one around them. */
const alertLook = (style: Value): Attributes => ({
  role: "alert",
  style: styleText(style),
});
export type DrawPart = (part: Part) => ViewChild | readonly ViewChild[];
const buttonKinds = new Set(["nextButton", "previousButton", "submitButton"]);
const hiddenIf = (isHidden: boolean): Fields | undefined =>
  isHidden ? { display: "none" } : undefined;
const themed = (name: string, value: string) =>
  `var(--hsf-divider__${name}, ${value})`;
const measured = (value: Value) => {
  const { units, value: size } = fieldsOf(value);
  return value ? `${String(size)}${String(units)}` : "10px";
};
const amount = (value: Value, usual: number) =>
  isNumber(value) ? value : Number(value) || usual;

/** Steps, rows, buttons and everything else around the questions. */
export const createLayout = ({ host, shell }: FieldKit, draw: DrawPart) => {
  const { state, text } = host;
  const { steps } = state;
  const { idOf, lang } = shell;
  /** The step in which a part stands. */
  const homes = new Map<string, string>();
  const homeOf = ({ id }: Part) => homes.get(id) ?? "";

  const buttonOf = (
    part: Part,
    attributes: Attributes,
    click?: () => void,
    isLoading = false
  ): View => ({
    ...block(
      "Button",
      {
        class: `hsfc-Button${isLoading ? " hsfc-Button--loading" : ""}`,
        id: idOf(part),
        lang,
        style: styleText(part.source.style),
        ...attributes,
      },
      [decoded(textOf(part.source.text) ?? "")],
      "button"
    ),
    ...(click && { on: { click } }),
  });
  const submitButton: DrawPart = (part) => {
    const home = homeOf(part);
    if (steps.last !== home) {
      return;
    }
    const isSending = host.isSending();
    const isLoading = isSending || host.isShortening();
    return buttonOf(
      part,
      {
        "aria-busy": String(isLoading),
        controllingruleids: part.controlledBy.join(","),
        disabled:
          steps.current !== home ||
          isLoading ||
          !state.isSettled ||
          host.isDone(),
        type: "submit",
      },
      undefined,
      isLoading
    );
  };
  const nextButton: DrawPart = (part) => {
    const home = homeOf(part);
    if (steps.last === home) {
      return;
    }
    const { isChecking, isWrong } = state.stateOf(home);
    const hint = text("NEXT_BUTTON_STEP_VALIDATION_TOOLTIP");
    return buttonOf(
      part,
      {
        "aria-busy": String(isChecking),
        disabled: !state.isSettled || host.isShortening() || isWrong,
        title: isWrong && hint ? hint : undefined,
        type: "button",
      },
      host.next,
      (steps.wasTried(home) && isChecking) || host.isShortening()
    );
  };
  const previousButton: DrawPart = (part) =>
    buttonOf(
      part,
      {
        controllingruleids: part.controlledBy.join(","),
        disabled: host.isShortening(),
        type: "button",
      },
      host.previous
    );

  const alerts = ({ source }: Part): ViewChild[] => {
    const alert = host.alert();
    if (!alert) {
      return [];
    }
    const { attempt, text: message, warning } = alert;
    return [
      message !== "" && {
        ...shell.errorAlert(message, alertLook(source.errorStyle)),
        key: `error-${attempt}`,
      },
      warning !== "" && {
        ...shell.infoAlert(warning, alertLook(source.infoStyle)),
        key: `info-${attempt}`,
      },
    ];
  };
  const navigationRow: DrawPart = (part) => {
    const id = idOf(part);
    const isLast = steps.current === homeOf(part) && steps.next === undefined;
    return block("NavigationRow", { id, style: styleText(part.source.style) }, [
      isLast && plain("NavigationRow__Alerts", alerts(part), { id: `${id}-a` }),
      plain("NavigationRow__Buttons", part.parts.flatMap(draw), {
        id: `${id}-b`,
      }),
    ]);
  };
  const isEmptyRow = (part: Part) =>
    part.parts.every(
      (item) =>
        item.kind === "hidden" ||
        state.isHidden(item) ||
        (item.kind === "dataPrivacy" && !state.isSettled)
    );
  const row: DrawPart = (part) =>
    block(
      "Row",
      {
        controllingruleids: part.controlledBy.join(","),
        id: idOf(part),
        style: styleText(part.source.style, hiddenIf(isEmptyRow(part))),
      },
      part.parts.flatMap(draw)
    );
  const remember = (part: Part, home: string) => {
    homes.set(part.id, home);
    for (const inner of part.parts) {
      remember(inner, home);
    }
  };
  const resetLink = (): View => ({
    ...block(
      "LinkButton",
      {
        "aria-live": "polite",
        class: "hsfc-LinkButton hsfc-ResetLink",
      },
      [text("STEP_RESET_LINK") || "Not you? Click here to reset"],
      "button"
    ),
    on: { click: host.reset },
  });
  const step: DrawPart = (part) => {
    remember(part, part.id);
    const { bannerStyle, layoutTemplate, style } = part.source;
    const layout = textOf(layoutTemplate) || "none";
    const isAway = steps.has(part.id) && steps.current !== part.id;
    const canReset =
      state.hasKnown &&
      Boolean(host.settings.includeResetLink) &&
      !host.isDone();
    return block(
      "Step",
      {
        class: `hsfc-Step${layout === "none" ? "" : ` hsfc-Step--layoutTemplate-${layout}`}`,
        id: idOf(part),
        style: styleText(style, hiddenIf(isAway)),
      },
      [
        layout !== "none" &&
          plain("Step__Banner", [], {
            "data-hsfc-id": "Banner",
            style: styleText(bannerStyle),
          }),
        plain("Step__Content", [
          canReset && resetLink(),
          ...part.parts.flatMap((item) =>
            item.parts.some(({ kind }) => buttonKinds.has(kind))
              ? navigationRow(item)
              : draw(item)
          ),
        ]),
      ]
    );
  };
  const progressBar: DrawPart = ({ id, source: { format } }) => {
    const { index, total } = steps.position;
    const page = index + 1;
    const share = Math.floor((page / total) * 100) || 0;
    const isShare = format === "percentage";
    const title = `page ${page} of ${total}`;
    return block(
      "ProgressBar",
      { id: `${host.instanceId}-${id}-${homes.get(id) ?? ""}` },
      [
        Boolean(format) &&
          plain(
            "ProgressBar__Text",
            [isShare ? `${share}%` : `${page}/${total}`],
            { "aria-hidden": "true" }
          ),
        plain(
          "ProgressBar__Progress",
          [
            share > 0 && {
              attributes: { style: `width: ${share}%;` },
              key: "line",
              tag: "div",
            },
          ],
          {
            "aria-live": "polite",
            "aria-valuemax": isShare ? 100 : total,
            "aria-valuemin": 0,
            "aria-valuenow": isShare ? share : page,
            "aria-valuetext": title,
            role: "progressbar",
            title,
          }
        ),
      ]
    );
  };

  const heading: DrawPart = (part) => {
    const level = Math.min(6, Math.max(1, amount(part.source.level, 1)));
    return block(
      "Heading",
      {
        "aria-level": level,
        id: idOf(part),
        style: styleText(part.source.style),
      },
      [textOf(part.source.text)],
      `h${level}`
    );
  };
  const richText: DrawPart = (part) => ({
    ...block(
      "RichText",
      { id: idOf(part), style: styleText(part.source.style) },
      []
    ),
    html: textOf(part.source.html) ?? "",
  });
  const image: DrawPart = (part) => {
    const { alt, height, linkUrl, rel, src, style, target, width } =
      part.source;
    const size = styleText(
      style,
      height && width ? { height, width } : undefined
    );
    const address = textOf(linkUrl);
    const name = textOf(alt);
    const picture: View = {
      attributes: {
        alt: address ? undefined : name,
        src: textOf(src),
        style: size,
      },
      key: "image",
      tag: "img",
    };
    return block("LinkImage", { id: idOf(part) }, [
      address
        ? {
            attributes: {
              "aria-label": name,
              "data-container-navigation-controller": "true",
              href: isPassiveAddress(address) ? address : undefined,
              rel: textOf(rel),
              style: size,
              target: textOf(target),
            },
            children: [picture],
            key: "link",
            tag: "a",
          }
        : picture,
    ]);
  };
  const divider: DrawPart = (part) => {
    const { line, size, spacing } = fieldsOf(part.source.styles);
    const { color, style: kind, thickness } = fieldsOf(line);
    const { color: ink, opacity } = fieldsOf(color);
    const { bottom, top } = fieldsOf(fieldsOf(spacing).margin);
    const height = themed("line-thickness", `${amount(thickness, 1)}px`);
    const tint = themed("line-color", textOf(ink) || "#000000");
    const own = textOf(kind) || "solid";
    const width = themed("width", `${amount(fieldsOf(size).width, 100)}%`);
    const lineLook = () => {
      if (own === "transparent") {
        return [{ backgroundColor: "transparent", border: "none" }];
      }
      return own === "solid"
        ? [{ backgroundColor: tint }]
        : [
            { borderStyle: themed("line-style", own) },
            { borderWidth: height },
            { borderColor: tint },
          ];
    };
    return block(
      "Divider",
      {
        id: idOf(part),
        style: styleText(
          { marginTop: themed("margin-top", measured(top)) },
          { marginBottom: themed("margin-bottom", measured(bottom)) },
          part.source.style
        ),
      },
      [
        {
          attributes: {
            style: styleText(
              { width },
              { height },
              {
                opacity: themed(
                  "line-opacity",
                  String(amount(opacity, 100) / 100)
                ),
              },
              ...lineLook()
            ),
          },
          key: "line",
          tag: "div",
        },
      ]
    );
  };
  return {
    divider,
    heading,
    image,
    navigationRow,
    nextButton,
    previousButton,
    privacyPolicyText: richText,
    progressBar,
    richText,
    row,
    step,
    submitButton,
  };
};
