import { fieldsOf, numberOf, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";
import type { Chat } from "@ownside/widget/chat";
import { readableOn } from "@ownside/widget/theme";

import type { ColorName, Customization } from "./customization.js";

/** Custom property for every color that page code can choose. */
const properties: Record<ColorName, string> = {
  action: "--zd-action",
  background: "--ownside-background",
  businessMessage: "--zd-business",
  card: "--zd-card",
  conversationListBackground: "--zd-list",
  elevated: "--zd-elevated",
  error: "--ownside-danger",
  input: "--zd-input",
  message: "--zd-message",
  notify: "--zd-notify",
  onAction: "--zd-on-action",
  onBackground: "--ownside-text",
  onBusinessMessage: "--zd-on-business",
  onCard: "--zd-on-card",
  onConversationListBackground: "--zd-on-list",
  onElevated: "--zd-on-elevated",
  onError: "--zd-on-error",
  onInput: "--zd-on-input",
  onMessage: "--zd-on-message",
  onNotify: "--zd-on-notify",
  onPrimary: "--ownside-on-accent",
  onSecondaryAction: "--zd-on-secondary",
  onSuccess: "--zd-on-success",
  primary: "--ownside-accent",
  success: "--zd-success",
};
const pairs = [
  ["primary", "onPrimary"],
  ["message", "onMessage"],
  ["action", "onAction"],
] as const;

const bubbleRules = (kind: string, name: string) =>
  `[data-kind=${kind}] .bubble{max-width:var(--zd-width-${name},100%)}
:host([data-bare~=${name}]) [data-kind=${kind}] .bubble{padding:0;background:none;color:inherit}`;

/** Styles of this messenger. Only fixed text goes in here. */
export const viewStyles = `
.panel{border-radius:var(--zd-radius,16px);zoom:var(--zd-scale,1)}
.visitor .bubble{background:var(--zd-message,var(--ownside-accent));color:var(--zd-on-message,var(--ownside-on-accent))}
.agent .bubble{background:var(--zd-business,var(--ownside-soft));color:var(--zd-on-business,inherit)}
.agent .avatar{width:var(--zd-avatar,24px);height:var(--zd-avatar,24px)}
:host([data-corners=square]) .avatar{border-radius:4px}
.actions>*{border-color:var(--zd-action,var(--ownside-accent));color:var(--zd-on-secondary,inherit)}
.actions>button{background:var(--zd-action,none);color:var(--zd-on-action,inherit)}
.card{background:var(--zd-card,none);color:var(--zd-on-card,inherit)}
.badge{background:var(--zd-notify,#d32f2f);color:var(--zd-on-notify,#fff)}
.composer textarea{background:var(--zd-input,none);color:var(--zd-on-input,inherit)}
.conversations{background:var(--zd-list,none);color:var(--zd-on-list,inherit)}
.conversations li+li{border-top:1px solid var(--ownside-line)}
${bubbleRules("visitor", "visitor")}
${bubbleRules("bot", "bot")}
${bubbleRules("human", "human")}
:host([data-hide~=header]) .panel header{display:none}
:host([data-hide~=heading]) .panel header{justify-content:flex-end;min-height:0;background:none;color:inherit}
:host([data-hide~=heading]) .panel header>:not(:last-child){display:none}
:host([data-hide~=divider]) .conversations li{border-top:0}
:host([data-hide~=create]) .conversations+.form{display:none}
:host([data-embedded]){display:block;height:100%}
:host([data-embedded]) .panel{position:static;width:100%;height:100%;border:0;box-shadow:none}
:host([data-embedded]) .launcher{display:none}
.menu{position:absolute;z-index:1;top:52px;inset-inline-end:12px;display:grid;min-width:200px;padding:6px;background:var(--zd-elevated,var(--ownside-background));color:var(--zd-on-elevated,var(--ownside-text))}
.menu button{padding:9px 12px;border:0;border-radius:8px;background:none;text-align:start}
.menu button:hover{background:var(--ownside-soft)}
.staged{display:flex;flex-wrap:wrap;gap:6px;margin:0;padding:8px 12px 0;list-style:none;font-size:12px}
.staged:empty{display:none}
.staged li,.files li{display:flex;gap:4px;align-items:center;padding:2px 8px;border:1px solid var(--ownside-line);border-radius:12px}
.files{display:grid;gap:4px;margin:0;padding:0;list-style:none;font-size:13px}
.fields{display:grid;gap:12px}
.offers{position:fixed;z-index:var(--ownside-layer);bottom:calc(var(--ownside-bottom,20px) + 70px);right:var(--ownside-side,20px);display:grid;gap:8px;justify-items:end;max-width:min(300px,calc(100vw - 32px))}
:host([data-side=left]) .offers{right:auto;left:var(--ownside-side,20px)}
.offer{padding:12px 16px;text-align:start}
.offer strong{display:block;font-size:12px}
.offers .close{padding:4px 10px;border:1px solid var(--ownside-line);border-radius:12px;background:var(--ownside-background);color:var(--ownside-text);font:12px var(--ownside-font)}
.sheet h3{margin:0 0 8px;font-size:18px}
.sheet .detail{margin:0 0 12px;color:var(--ownside-muted);font-size:12px}
.sheet .extension{display:flex;flex-direction:column;height:100%}
.sheet .extension iframe{flex:1}
.choices{display:grid;gap:8px}
.choices button,.choices a{padding:12px;border:1px solid var(--ownside-line);border-radius:10px;background:none;color:inherit;text-align:start}
.channel{text-align:center}
.channel svg{width:180px;max-width:100%;border-radius:8px}
.greeting{padding:16px 0;text-align:center}
.greeting img{width:64px;height:64px;border-radius:50%;object-fit:cover}
.call{display:flex;gap:8px;align-items:center;padding:8px 12px;border-top:1px solid var(--ownside-line)}
.call span{flex:1}
.buttons{display:flex;gap:8px;justify-content:flex-end;margin-top:16px}
`;

/** Show the colors, sizes and hidden parts that the account and the page chose. */
export const applyLook = (
  chat: Chat,
  customization: Customization,
  radius: number | undefined
) => {
  const { element: host } = chat.host;
  const { style } = host;
  const set = (name: string, value: string | undefined) => {
    if (value === undefined) {
      style.removeProperty(name);
    } else {
      style.setProperty(name, value);
    }
  };
  const colors: Fields = customization.colors;
  for (const [name, property] of Object.entries(properties)) {
    set(property, textOf(colors[name]));
  }
  for (const [name, contrast] of pairs) {
    const chosen = textOf(colors[name]);
    if (chosen && !textOf(colors[contrast])) {
      set(properties[contrast], readableOn(chosen));
    }
  }
  const common = customization.part("common");
  const log = customization.part("messageLog");
  const list = customization.part("conversationList");
  const avatar = fieldsOf(log.avatar);
  const scale = numberOf(common.contentScale);
  const size = numberOf(avatar.size);
  set("--zd-scale", scale === undefined ? undefined : String(scale / 100));
  set("--zd-avatar", size === undefined ? undefined : `${size}px`);
  set("--zd-radius", radius === undefined ? undefined : `${radius}px`);
  const business = fieldsOf(log.businessMessage);
  const bubbles: Record<"bot" | "human" | "visitor", Fields> = {
    bot: { ...business, ...fieldsOf(business.bot) },
    human: { ...business, ...fieldsOf(business.humanAgent) },
    visitor: fieldsOf(log.userMessage),
  };
  const bare: string[] = [];
  for (const [name, bubble] of Object.entries(bubbles)) {
    const width = numberOf(bubble.bubbleMaxWidth);
    set(`--zd-width-${name}`, width === undefined ? undefined : `${width}%`);
    if (bubble.hideBubble === true) {
      bare.push(name);
    }
  }
  const { dataset } = host;
  const inList = chat.view === "conversations";
  const headless =
    common.hideHeader === true || (inList ? list : log).hideHeader === true;
  const hidden = [
    headless && common.isHideButtonVisible === true ? "heading" : "",
    headless && common.isHideButtonVisible !== true ? "header" : "",
    list.hideDivider === true ? "divider" : "",
    list.hideNewConversationButton === true ? "create" : "",
  ];
  dataset.bare = bare.join(" ");
  dataset.hide = hidden.filter(Boolean).join(" ");
  dataset.corners = textOf(avatar.shape) ?? "circle";
  chat.setPosition(customization.position);
};
