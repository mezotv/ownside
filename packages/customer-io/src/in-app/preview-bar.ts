import { isWidePlace, overlayPlaces, placeOf } from "./display.js";
import { addStyles, create, find } from "./dom.js";
import type { Preview } from "./preview.js";
import type { DisplaySettings, DisplayType, Side } from "./types.js";

const barId = "gist-preview-bar";
const stylesId = "gist-pb-styles";
const styles = `
#gist-preview-bar {
  background: #f7f8f8;
  bottom: 0;
  box-shadow: 0 -2px 10px rgb(0 0 0 / 12%);
  box-sizing: border-box;
  color: #2f3e40;
  display: flex;
  flex-wrap: wrap;
  font: 13px/1.4 system-ui, sans-serif;
  gap: 12px;
  left: 0;
  padding: 10px 16px;
  position: fixed;
  right: 0;
  z-index: 99999999999;
}
#gist-preview-bar.gist-pb-hidden { display: none; }
#gist-preview-bar label { display: grid; font-size: 11px; gap: 4px; }
#gist-preview-bar label.gist-pb-check { align-self: end; display: flex; }
#gist-preview-bar input, #gist-preview-bar select {
  background: #fff;
  border: 1px solid #ccd3d4;
  border-radius: 6px;
  box-sizing: border-box;
  color: inherit;
  font: inherit;
  height: 32px;
  padding: 0 8px;
}
#gist-preview-bar input[type="checkbox"] { height: 16px; }
#gist-preview-bar input.gist-pb-input--invalid { border-color: #a11; }
#gist-preview-bar button {
  align-self: end;
  background: #12353a;
  border: 0;
  border-radius: 6px;
  color: #fff;
  cursor: pointer;
  font: inherit;
  height: 32px;
  padding: 0 14px;
}
#gist-preview-bar button:disabled { cursor: not-allowed; opacity: 0.5; }
#gist-preview-bar p { margin: 0; }
.gist-pb-save-btn { margin-left: auto; }
.gist-pb-picker-overlay {
  cursor: crosshair;
  inset: 0;
  position: fixed;
  z-index: 99999999998;
}
.gist-pb-pick-highlight { outline: 2px solid #0a6cf0 !important; }
.gist-pb-pick-error { outline-color: #a11 !important; }
`;

const labelled = (text: string, control: HTMLElement) =>
  create("label", {}, text, control);
const button = (textContent: string, className: string, run: () => void) => {
  const created = create("button", { className, textContent, type: "button" });
  created.addEventListener("click", run);
  return created;
};
const select = <Choice extends string>(
  label: string,
  choices: readonly Choice[],
  value: string,
  change: (choice: Choice) => void
) => {
  const list = create(
    "select",
    { className: "gist-pb-select" },
    ...choices.map((choice) =>
      create("option", {
        // Turn "topLeft" into "Top left".
        textContent: `${choice.charAt(0).toUpperCase()}${choice
          .slice(1)
          .replaceAll(/[A-Z]/gu, (letter) => ` ${letter.toLowerCase()}`)}`,
        value: choice,
      })
    )
  );
  list.value = value;
  list.addEventListener("change", () => {
    const choice = choices[list.selectedIndex];
    if (choice !== undefined) {
      change(choice);
    }
  });
  return labelled(label, list);
};
const input = (
  label: string,
  type: string,
  value: string,
  change: (value: string) => void
) => {
  const field = create("input", { className: "gist-pb-input", type, value });
  field.addEventListener("change", () => change(field.value));
  return labelled(label, field);
};

/** Split "#RRGGBBAA" into the color and how much of the page it hides. */
const readColor = (value = "#00000033") => {
  const alpha = value.length === 9 ? Number.parseInt(value.slice(7), 16) : 255;
  return {
    color: value.slice(0, 7),
    opacity: String(Math.round((alpha / 255) * 100)),
  };
};
const writeColor = (color: string, opacity: string) => {
  const percent = Math.min(Math.max(Number(opacity) || 0, 0), 100);
  const alpha = Math.round((percent / 100) * 255).toString(16);
  return `${color}${alpha.padStart(2, "0")}`.toUpperCase();
};

const widthInput = (preview: Preview) =>
  input(
    "Max width",
    "number",
    String(preview.settings.maxWidth ?? 414),
    (value) =>
      preview.change({
        ...preview.settings,
        maxWidth: Math.trunc(Number(value)) || 414,
      })
  );
const modalControls = (preview: Preview) => {
  const {
    dismissOutsideClick,
    modalPosition = "center",
    overlayColor,
  } = preview.settings;
  const { color, opacity } = readColor(overlayColor);
  const change = (settings: Partial<DisplaySettings>) =>
    preview.change({ ...preview.settings, ...settings });
  const closes = create("input", {
    checked: dismissOutsideClick ?? false,
    type: "checkbox",
  });
  closes.addEventListener("change", () =>
    change({ dismissOutsideClick: closes.checked })
  );
  return [
    select("Position", ["top", "center", "bottom"], modalPosition, (choice) =>
      change({ modalPosition: choice })
    ),
    widthInput(preview),
    input("Overlay color", "color", color, (value) =>
      change({
        overlayColor: writeColor(
          value,
          readColor(preview.settings.overlayColor).opacity
        ),
      })
    ),
    input("Overlay opacity", "number", opacity, (value) =>
      change({
        overlayColor: writeColor(
          readColor(preview.settings.overlayColor).color,
          value
        ),
      })
    ),
    create(
      "label",
      { className: "gist-pb-check" },
      closes,
      "Close on a click outside"
    ),
  ];
};
const overlayControls = (preview: Preview) => {
  const { overlayPosition = "topCenter" } = preview.settings;
  return [
    select(
      "Position",
      Object.keys(overlayPlaces),
      overlayPosition,
      async (choice) => {
        await preview.change({ ...preview.settings, overlayPosition: choice });
        preview.draw();
      }
    ),
    ...(isWidePlace(placeOf(overlayPosition)) ? [] : [widthInput(preview)]),
  ];
};
const targetControls = (preview: Preview) => {
  const { elementSelector = "" } = preview.settings;
  const field = input("Element", "text", elementSelector, (value) =>
    preview.changeTarget(value.trim())
  );
  if (elementSelector && !find(elementSelector)) {
    field.querySelector("input")?.classList.add("gist-pb-input--invalid");
  }
  const pick = button("Select element", "gist-pb-select-elem-btn", () =>
    preview.pick()
  );
  pick.disabled = preview.picking;
  return [field, pick];
};
const sides: Side[] = ["top", "bottom", "left", "right"];
const types: DisplayType[] = ["modal", "overlay", "inline", "tooltip"];
const controls: Record<DisplayType, (preview: Preview) => HTMLElement[]> = {
  inline: targetControls,
  modal: modalControls,
  overlay: overlayControls,
  tooltip: (preview) => [
    select(
      "Position",
      sides,
      preview.settings.tooltipPosition ?? "top",
      (tooltipPosition) =>
        preview.change({ ...preview.settings, tooltipPosition })
    ),
    ...targetControls(preview),
  ],
};

const editControls = (preview: Preview) => {
  const { displayType = "modal" } = preview.settings;
  const names = preview.steps.map(({ stepName }) => stepName);
  return [
    ...(names.length > 0
      ? [
          select("Step", names, preview.step ?? "", (name) =>
            preview.openStep(name)
          ),
        ]
      : []),
    select("Display type", types, displayType, (type) =>
      preview.changeType(type)
    ),
    ...controls[displayType](preview),
    button("End session", "gist-pb-save-btn", () => preview.end()),
  ];
};
const endControls = (preview: Preview, seconds: number) => [
  create(
    "p",
    { className: "gist-pb-ended-text" },
    preview.closesTab
      ? `The preview is over. This tab closes in ${seconds} s.`
      : `The preview is over. It ends in ${seconds} s and this tab stays open.`
  ),
  ...(preview.closesTab
    ? [button("Keep the tab", "gist-pb-cancel-btn", () => preview.keepTab())]
    : []),
];

/** Draw the bar at the bottom of the page for the state of the preview. */
export const drawPreviewBar = (preview: Preview) => {
  addStyles(stylesId, styles);
  let bar = find(barId);
  if (!bar) {
    bar = create("div", { id: barId });
    document.body.append(bar);
  }
  const { collapsed, countdown, isEditing } = preview;
  bar.classList.toggle("gist-pb-hidden", !isEditing && countdown === undefined);
  if (countdown !== undefined) {
    bar.replaceChildren(...endControls(preview, countdown));
    return bar;
  }
  bar.replaceChildren(
    button(collapsed ? "Expand" : "Collapse", "gist-pb-toggle-btn", () =>
      preview.toggle()
    ),
    ...(collapsed ? [] : editControls(preview))
  );
  return bar;
};
export const removePreviewBar = () => {
  find(barId)?.remove();
  find(stylesId)?.remove();
};
