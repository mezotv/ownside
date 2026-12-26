import { readableOn } from "@ownside/widget/theme";

import type { ConversationColors, ConversationTheme } from "./options.js";

const defaultAccent = "#5375ff";
const darkColors: ConversationColors = {
  agentBubble: "#27272a",
  background: "#18181b",
  border: "#3f3f46",
  mutedText: "#a1a1aa",
  surface: "#27272a",
  text: "#fafafa",
};
const unsafe = /[{};<>]/u;

/** Take the changes over the earlier theme. An undefined value removes a choice. */
export const mergeThemes = (
  earlier: ConversationTheme | undefined,
  changes: ConversationTheme | undefined
): ConversationTheme => ({
  ...earlier,
  ...changes,
  dark: { ...earlier?.dark, ...changes?.dark },
});

const colorVariables = (
  colors: ConversationColors,
  accent: string,
  onAccent: string = readableOn(accent)
) =>
  new Map([
    ["primary", accent],
    ["on-primary", onAccent],
    ["bg", colors.background],
    ["surface", colors.surface],
    ["text", colors.text],
    ["muted", colors.mutedText],
    ["border", colors.border],
    ["agent-bubble", colors.agentBubble],
  ]);

const declare = (
  values: ReadonlyMap<string, string | undefined>,
  warn: (message: string) => void
) =>
  [...values]
    .map(([name, value]) => {
      if (!value) {
        return "";
      }
      if (unsafe.test(value)) {
        warn(`The theme value for --ph-conv-${name} is not valid.`);
        return "";
      }
      return `--ph-conv-${name}:${value};`;
    })
    .join("");

/** Values from PostHog's custom properties, which the page's own CSS can also set. */
const layout = `
:host{--ownside-accent:var(--ph-conv-primary);--ownside-on-accent:var(--ph-conv-on-primary);--ownside-background:var(--ph-conv-bg,#fff);--ownside-text:var(--ph-conv-text,#020617);--ownside-muted:var(--ph-conv-muted,#6b7280);--ownside-line:var(--ph-conv-border,#e5e7eb);--ownside-soft:var(--ph-conv-agent-bubble,#f1f3f6);--ownside-font:var(--ph-conv-font,system-ui,-apple-system,"Segoe UI",Roboto,sans-serif);--ownside-radius:var(--ph-conv-radius,10px)}
.launcher{box-shadow:none;filter:var(--ph-conv-launcher-shadow,drop-shadow(0 4px 12px rgb(0 0 0/.3)))}
.panel{box-shadow:var(--ph-conv-window-shadow,0 12px 32px rgb(0 0 0/.18))}
.body{background:var(--ph-conv-surface,transparent)}
:host([data-edge=top]) .launcher{top:20px;bottom:auto}
:host([data-edge=top]) .panel{top:90px;bottom:auto}
.bubble p{margin:0 0 8px}
.ticket strong{font-weight:400}
.ticket.unread strong{font-weight:700}
.ticket{flex-wrap:wrap}
.ticket strong{flex:1;min-width:0;color:var(--ownside-text);font-size:14px;overflow:hidden;text-overflow:ellipsis;white-space:nowrap}
.ticket .count{padding:0 7px;border-radius:9px;background:var(--ownside-accent);color:var(--ownside-on-accent);font-size:11px}
.ticket .detail{display:flex;gap:8px;flex-basis:100%;font-size:11px}
.new,.empty{display:grid;gap:10px;justify-items:center;padding:16px;text-align:center}
.empty{padding-top:56px}
.empty p,.form p{margin:0}
.resolved{padding:12px 16px;border-top:1px solid var(--ownside-line);text-align:center}
.resolved p{margin:0 0 8px}
.problem{padding:8px 16px;color:var(--ownside-danger);font-size:13px}
.recover{padding:0 16px 10px;color:var(--ownside-muted);font-size:12px;text-align:center}
.plain{padding:0;border:0;background:none;text-decoration:underline}
.form h3{margin:0;font-size:16px}
.form label i{color:var(--ownside-muted);font-style:normal;font-weight:400}
`;

/** Turn a theme into a style sheet for the widget's own root. */
export const themeCss = (
  theme: ConversationTheme,
  color: string | undefined,
  warn: (message: string) => void
) => {
  const accent = theme.primary || color || defaultAccent;
  const base = declare(
    new Map([
      ...colorVariables(theme, accent, theme.primaryText || undefined),
      ["font", theme.fontFamily],
      ["radius", theme.borderRadius],
      ["launcher-shadow", theme.launcherShadow],
      ["window-shadow", theme.windowShadow],
    ]),
    warn
  );
  const given = Object.entries(theme.dark ?? {}).filter(([, value]) => value);
  const colors: ConversationColors = {
    ...darkColors,
    ...Object.fromEntries(given),
  };
  const onDark =
    colors.primaryText ||
    (colors.primary ? undefined : theme.primaryText) ||
    undefined;
  const dark = `${declare(colorVariables(colors, colors.primary || accent, onDark), warn)}color-scheme:dark;`;
  const rules = new Map([
    [
      "auto",
      `:host{${base}}@media (prefers-color-scheme:dark){:host{${dark}}}`,
    ],
    ["dark", `:host{${base}${dark}}`],
  ]);
  return `${rules.get(theme.colorScheme ?? "") ?? `:host{${base}}`}${layout}`;
};
