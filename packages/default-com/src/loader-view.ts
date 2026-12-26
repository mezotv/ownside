const block = "dftOsLoadingModal";
const message = "dftSchedulerError";
const styleId = `${block}__style`;
export const loaderClass = block;
export const errorClass = `${block}--error`;
export const containedClass = `${block}--contained`;

const steps = [
  { id: "processing", label: "Processing your submission." },
  { id: "routing", label: "Getting you to the right place..." },
  { id: "almost-there", label: "Hang tight..." },
] as const;
const icons: Record<(typeof steps)[number]["id"], string[]> = {
  "almost-there": ["M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0", "m8 12 3 3 5-6"],
  processing: ["M2 12a10 10 0 1 0 20 0a10 10 0 1 0-20 0", "M12 6v6l4 2"],
  routing: [
    "M12 22s8-6 8-12a8 8 0 0 0-16 0c0 6 8 12 8 12",
    "M9 10a3 3 0 1 0 6 0a3 3 0 1 0-6 0",
  ],
};

const css = `
.${block} { font-family: var(--dft-modal-font, inherit); inset: 0; position: fixed; z-index: 999999; }
.${containedClass} { position: absolute; z-index: auto; }
.${block}__overlay { align-items: center; backdrop-filter: var(--dft-modal-overlay-blur, none); background: var(--dft-modal-overlay); box-sizing: border-box; display: flex; inset: 0; justify-content: center; padding: 16px; position: absolute; }
.${block}__card { background: var(--dft-modal-bg); border-radius: 16px; box-shadow: 0 8px 24px rgb(0 0 0 / 12%); box-sizing: border-box; color: var(--dft-modal-fg); max-width: 502px; overflow: hidden; width: 100%; }
.${block}__banner { align-items: center; box-sizing: border-box; display: flex; flex-direction: column; gap: 4px; padding: 36px 32px; }
.${block}__logo { background: #fff; border-radius: 10px; height: 48px; margin-bottom: 8px; object-fit: cover; width: 48px; }
.${block}--noLogo .${block}__logo { display: none; }
.${block}__progressRow { align-items: center; display: flex; font-size: 13px; gap: 10px; line-height: 18px; padding: 10px 0; width: 100%; }
.${block}__progressPercent, .${block}__progressStatus { opacity: 0.6; }
.${block}__progressStatus { margin-left: auto; }
.${block}__progressBar { background: color-mix(in srgb, currentColor 12%, transparent); border-radius: 8px; height: 8px; overflow: hidden; width: 100%; }
.${block}__progressBarFill { background: currentColor; height: 100%; transition: width 350ms ease; width: 0; }
.${block}__steps { background: color-mix(in srgb, currentColor 6%, var(--dft-modal-bg)); border-radius: 32px 32px 0 0; box-sizing: border-box; display: flex; flex-direction: column; gap: 12px; padding: 32px; }
.${block}__step { align-items: center; display: flex; font-size: 13px; gap: 12px; height: 20px; line-height: 18px; transition: opacity 200ms ease; }
.${block}__step[data-state="pending"] { opacity: 0.4; }
.${block}__step[data-state="completed"] { opacity: 0.6; }
.${block}__step[data-state="active"] { font-weight: 500; }
.${block}__stepText { margin: 0; white-space: nowrap; }
.${block}__stepDots { display: none; gap: 3px; margin-left: 4px; }
.${block}__step[data-state="active"] .${block}__stepDots { display: inline-flex; }
.${block}__stepDots > span { animation: dft-loading-dot 1200ms infinite ease-in-out; background: currentColor; border-radius: 50%; height: 4px; width: 4px; }
.${block}__stepDots > span:nth-child(2) { animation-delay: 150ms; }
.${block}__stepDots > span:nth-child(3) { animation-delay: 300ms; }
@keyframes dft-loading-dot { 0%, 100% { opacity: 0.3; } 50% { opacity: 0.8; } }
@media (prefers-reduced-motion: reduce) { .${block}__stepDots > span { animation: none; } }
.${message} { align-items: center; box-sizing: border-box; color: var(--dft-scheduler-error-fg); display: none; flex-direction: column; font-family: var(--dft-scheduler-error-font, inherit); justify-content: center; min-height: 200px; padding: 24px; text-align: center; width: 100%; }
.${message}__title { font: 500 16px/24px inherit; margin: 0; }
.${message}__description { font-size: 14px; line-height: 20px; margin: 8px 0 0; opacity: 0.7; }
.${message}__action { background: var(--dft-scheduler-error-button-bg); border: 1px solid var(--dft-scheduler-error-button-bg); border-radius: 10px; color: var(--dft-scheduler-error-button-fg); cursor: pointer; font: inherit; font-size: 14px; margin-top: 24px; padding: 8px 12px; }
.${message}__action:focus-visible { outline: 2px solid var(--dft-scheduler-error-fg); outline-offset: 3px; }
.${errorClass} .${message} { display: flex; }
.${errorClass} .${block}__overlay { backdrop-filter: none; background: rgb(0 0 0 / 50%); }
.${errorClass} .${block}__card { background: var(--dft-scheduler-error-bg); border-radius: 24px; max-height: 85vh; max-width: 720px; overflow-y: auto; }
.${errorClass} .${block}__banner { padding: 24px; }
.${errorClass} :is(.${block}__logo, .${block}__progressRow, .${block}__progressBar, .${block}__steps) { display: none; }
`;
export const addLoaderStyle = () => {
  const style = document.createElement("style");
  style.id = styleId;
  style.textContent = css;
  document.head.append(style);
  return style;
};

const element = <Name extends keyof HTMLElementTagNameMap>(
  name: Name,
  className: string,
  ...children: (Node | string)[]
) => {
  const node = document.createElement(name);
  node.className = className;
  node.append(...children);
  return node;
};
const icon = (paths: string[]) => {
  const namespace = "http://www.w3.org/2000/svg";
  const drawing = document.createElementNS(namespace, "svg");
  const attributes = {
    "aria-hidden": "true",
    fill: "none",
    height: "16",
    stroke: "currentColor",
    "stroke-linecap": "round",
    "stroke-width": "2",
    viewBox: "0 0 24 24",
    width: "16",
  };
  for (const [name, value] of Object.entries(attributes)) {
    drawing.setAttribute(name, value);
  }
  for (const line of paths) {
    const path = document.createElementNS(namespace, "path");
    path.setAttribute("d", line);
    drawing.append(path);
  }
  return drawing;
};
const createStep = ({ id, label }: (typeof steps)[number]) => {
  const dots = element(
    "span",
    `${block}__stepDots`,
    ...Array.from({ length: 3 }, () => document.createElement("span"))
  );
  dots.ariaHidden = "true";
  const row = element(
    "div",
    `${block}__step`,
    element("span", `${block}__stepIcon`, icon(icons[id])),
    element("span", `${block}__stepText`, label),
    dots
  );
  row.dataset.stepId = id;
  return row;
};

/** Build a loading screen. It can turn into a message with a button. */
export const loaderView = () => {
  const logo = element("img", `${block}__logo`);
  logo.alt = "";
  const label = element("span", `${block}__progressLabel`);
  const percent = element("span", `${block}__progressPercent`);
  const progress = element(
    "div",
    `${block}__progressRow`,
    label,
    percent,
    element("span", `${block}__progressStatus`, "loading...")
  );
  progress.role = "status";
  progress.ariaLive = "polite";
  const fill = element("div", `${block}__progressBarFill`);
  const title = element("h2", `${message}__title`);
  const description = element("p", `${message}__description`);
  const button = element("button", `${message}__action`, "Close");
  button.type = "button";
  const body = element("div", message, title, description, button);
  body.role = "alert";
  const rows = steps.map(createStep);
  const card = element(
    "div",
    `${block}__card`,
    element(
      "div",
      `${block}__banner`,
      logo,
      progress,
      element("div", `${block}__progressBar`, fill),
      body
    ),
    element("div", `${block}__steps`, ...rows)
  );
  const root = element("div", block, element("div", `${block}__overlay`, card));
  return {
    button,
    card,
    root,
    setLogo(address: string | undefined) {
      root.classList.toggle(`${block}--noLogo`, !address);
      if (address) {
        logo.src = address;
      } else {
        logo.removeAttribute("src");
      }
    },
    /** Mark steps as done. The last step stays active until the screen closes. */
    showProgress(done: number) {
      const active = Math.min(done, steps.length - 1);
      const share = `${Math.round((done / steps.length) * 100)}%`;
      label.textContent = steps[active]?.label ?? "";
      percent.textContent = share;
      fill.style.width = share;
      for (const [index, row] of rows.entries()) {
        const state = index === active ? "active" : "pending";
        row.dataset.state = index < done ? "completed" : state;
      }
    },
    write(heading: string, text: string) {
      title.textContent = heading;
      description.textContent = text;
    },
  };
};
export type LoaderView = ReturnType<typeof loaderView>;
export const stepCount = steps.length;
