import {
  fieldsOf,
  isFields,
  isFlag,
  listOf,
  numberOf,
  textOf,
} from "@ownside/core/values";
import type { Fields, Value } from "@ownside/core/values";

const flags = {
  audio_record: true,
  availability_tooltip: true,
  conversations: true,
  conversations_nudge: false,
  email_channel: true,
  email_visitors: true,
  file_transfer: true,
  force_identify: false,
  helpdesk_link: true,
  helpdesk_only: false,
  hide_on_away: false,
  hide_on_mobile: false,
  hide_vacation: false,
  home: false,
  ignore_privacy: false,
  link_previews: true,
  operator_privacy: false,
  overlay_search: false,
  phone_visitors: true,
  position_reverse: false,
  show_count: true,
  status_health_dead: true,
  visitor_compose: true,
  visitor_privacy: false,
  wait_game: false,
};
const texts = {
  color_mode: "light",
  color_theme: "default",
  conversations_lock: "disabled",
  flash_position: "right",
  header_avatars: "active",
  helpdesk_navigate: "frequent",
  layout_theme: "colorized",
  mode_initial: "chat",
  operator_avatar: "show",
  presentation: "default",
  tile: "default",
};
export type Flag = keyof typeof flags;
export type Text = keyof typeof texts;

const textList = (value: Value) =>
  listOf(value).flatMap((item) => textOf(item) ?? []);

/** The people whose pictures appear above the conversation. */
const headerOf = (mode: string, active: Fields[], featured: Fields[]) => {
  if (mode === "website") {
    return [];
  }
  return (mode === "online" || mode === "selected") && featured.length
    ? featured.slice(0, mode === "selected" ? 5 : 3)
    : active.slice(0, 3);
};

/** Public settings of the website, as its owner configured them. */
export const parseWebsite = (reply: Fields, session: Fields = {}) => {
  const chat = fieldsOf(reply.settings);
  const flag = Object.fromEntries(
    Object.entries(flags).map(([name, fallback]) => {
      const value = chat[name];
      return [name, isFlag(value) ? value : fallback];
    })
  );
  const text = Object.fromEntries(
    Object.entries(texts).map(([name, fallback]) => [
      name,
      textOf(chat[name]) || fallback,
    ])
  );
  const active = listOf(session.active_operators ?? reply.operators).filter(
    isFields
  );
  const featured = listOf(
    text.header_avatars === "selected"
      ? (chat.header_operators ?? reply.operators_featured)
      : reply.operators_featured
  ).filter(isFields);
  return {
    allowedPages: textList(chat.allowed_pages),
    blockedLocales: textList(chat.blocked_locales),
    blockedPages: textList(chat.blocked_pages),
    branding: !(
      "urn:crisp.im:debranding:0" in fieldsOf(reply.plugins) &&
      reply.trial !== true
    ),
    buster: String(session.buster ?? 1),
    channels: fieldsOf(reply.channels),
    country: textOf(fieldsOf(session.context).country),
    domain: (textOf(reply.domain) ?? "")
      .replace(/^https?:\/*/iu, "")
      .replace(/\/.*$/u, ""),
    // SAFETY: Every name in the defaults has a value of the same type.
    flag: flag as Record<Flag, boolean>,
    header: headerOf(text.header_avatars ?? "", active, featured),
    locale: textOf(chat.locale),
    mailer: textOf(reply.mailer) ?? "",
    name: textOf(reply.website) ?? "",
    online: reply.online === true,
    operatorCount: numberOf(session.count_operators) ?? 0,
    operators: active,
    overlay: fieldsOf(reply.overlay),
    plugins: fieldsOf(reply.plugins),
    status: fieldsOf(session.status),
    // SAFETY: Every name in the defaults has a value of the same type.
    text: text as Record<Text, string>,
  };
};
export type Website = ReturnType<typeof parseWebsite>;

export const pluginSettings = (website: Website, urn: string) =>
  fieldsOf(fieldsOf(website.plugins[urn]).settings);

const accents = new Map([
  ["amber", "#e1ae01"],
  ["black", "#2a2a2a"],
  ["blue", "#1970f0"],
  ["blue_grey", "#447991"],
  ["brown", "#924b32"],
  ["cyan", "#01a2b4"],
  ["deep_orange", "#e45300"],
  ["deep_purple", "#682ad5"],
  ["default", "#1970f0"],
  ["green", "#28a52d"],
  ["grey", "#7a7a7a"],
  ["indigo", "#2943d1"],
  ["light_blue", "#009fdf"],
  ["light_green", "#6eb700"],
  ["orange", "#ec6800"],
  ["pink", "#f11d64"],
  ["purple", "#b520cf"],
  ["red", "#e51e0f"],
  ["teal", "#00947c"],
]);
const hex = /^#[\da-f]{6}$/iu;
/** A named color of the service or a six-digit hex color. */
export const accentOf = (name: string) =>
  accents.get(name) ?? (hex.test(name) ? name : accents.get("default"));

/** Links to the other ways to reach the team. */
export const channelLinks = (website: Website, sessionHash?: string) => {
  const links: { id: string; url: string }[] = [];
  const hosts = {
    instagram: "https://www.instagram.com/",
    messenger: "https://m.me/",
    telegram: "https://telegram.me/",
    twitter: "https://x.com/",
    whatsapp: "https://wa.me/",
  };
  for (const [id, base] of Object.entries(hosts)) {
    const account = textOf(website.channels[id]);
    if (account) {
      links.push({ id, url: `${base}${encodeURIComponent(account)}` });
    }
  }
  const phone = textOf(website.channels.phone);
  if (phone) {
    links.push({ id: "phone", url: `tel:${phone}` });
  }
  const email = textOf(website.channels.email);
  if (website.flag.email_channel) {
    if (sessionHash && website.mailer) {
      links.push({
        id: "email",
        url: `mailto:s.${sessionHash}.i@${website.mailer}`,
      });
    } else if (email) {
      links.push({ id: "email", url: `mailto:${email}` });
    }
  }
  const status = textOf(website.channels.status);
  if (status) {
    links.push({ id: "status", url: `https://${status}/` });
  }
  return links;
};
