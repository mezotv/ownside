import { fieldsOf, isFields, isPresent, textOf } from "@ownside/core/values";
import type { Fields } from "@ownside/core/values";

/** Settings that configure the messenger. Every other name is a custom attribute. */
const reserved = new Set([
  "action_color",
  "alignment",
  "api_base",
  "app_id",
  "auth_tokens",
  "auto_open",
  "background_color",
  "composer_placeholder",
  "composer_stroke",
  "container_selector",
  "context_hub_mode",
  "conversation_list_placement",
  "cookie_domain",
  "custom_data",
  "custom_launcher_selector",
  "demo_mode",
  "disable_plugins",
  "disabled",
  "do_not_shrink",
  "email",
  "embed_messenger",
  "entry_context_card",
  "entry_selector",
  "expand_messenger",
  "handoff_with_javascript",
  "hide_close_button",
  "hide_context_hub",
  "hide_conversation_header",
  "hide_conversation_switcher",
  "hide_default_launcher",
  "hide_gradient",
  "hide_notifications",
  "horizontal_padding",
  "installation_type",
  "installation_version",
  "intercom_user_jwt",
  "launcher_style",
  "launcher_text",
  "link_color",
  "messenger_embedded_composer",
  "messenger_environment",
  "messenger_height",
  "messenger_layout",
  "messenger_style_id",
  "messenger_width",
  "nudge_display_duration",
  "on_create_ticket_form",
  "page_title",
  "product_tours_z_index",
  "session_duration",
  "side_panel_behavior",
  "suggestions",
  "theme_mode",
  "user_data",
  "new_conversation_attributes",
  "user_hash",
  "user_id",
  "vertical_padding",
  "widget",
  "z_index",
]);

const custom = (settings: Fields) =>
  Object.fromEntries(
    Object.entries(settings).filter(
      ([name, value]) => !reserved.has(name) && value !== undefined
    )
  );

/** Collect the attributes that a ping stores on the person. */
export const customAttributes = (settings: Fields): Fields => ({
  ...custom(fieldsOf(settings.custom_data)),
  ...custom(settings),
});

const identityNames = [
  "email",
  "user_id",
  "user_hash",
  "intercom_user_jwt",
] as const;

/** Read who the visitor is. `user_data` wins over the settings themselves. */
export const identityOf = (settings: Fields): Fields => {
  const source = isFields(settings.user_data) ? settings.user_data : settings;
  const known = { intercom_user_jwt: settings.intercom_user_jwt, ...source };
  return Object.fromEntries(
    identityNames
      .map((name) => [name, fieldsOf(known)[name]] as const)
      .filter(([, value]) => isPresent(value) && value !== "")
  );
};

const defaultActivator = "#IntercomDefaultWidget";

/** Selector of the page elements that open the messenger. */
export const launcherSelector = (settings: Fields) => {
  const activator = textOf(fieldsOf(settings.widget).activator);
  return (
    textOf(settings.custom_launcher_selector) ??
    (activator === defaultActivator ? undefined : activator)
  );
};

const secrets = [
  "password",
  "passwd",
  "secret",
  "api_key",
  "apikey",
  "access_token",
  "auth_token",
  "credentials",
  "mysql_pwd",
  "stripetoken",
  "token",
];
/** Match a name also when some of its letters are percent-encoded. */
const spelled = (name: string) =>
  [...name]
    .map((letter) => {
      const codes = [letter.toLowerCase(), letter.toUpperCase()].map(
        (form) => `%${(form.codePointAt(0) ?? 0).toString(16)}`
      );
      return `(?:${letter}|${codes.join("|")})`;
    })
    .join("");
const secretValue = new RegExp(
  `(?<name>[?&#](?:${secrets.map(spelled).join("|")})=)[^&#]*`,
  "giu"
);

/** Mask values of URL parameters that commonly hold secrets. */
export const redactUrl = (url: string) =>
  url.replaceAll(secretValue, "$<name>***");

const originPattern =
  /^(?<scheme>[a-z][a-z0-9+.-]*:\/\/)(?:[^/?#@]*@)?(?<host>[^/?#]+)/iu;
/** Address of a site without the page. */
export const siteUrl = (url: string) => {
  const { host = "", scheme = "" } = originPattern.exec(url)?.groups ?? {};
  return host ? `${scheme}${host}/` : undefined;
};
const linkNames = /^(?:intercom_uid|notification_link_uid)(?:=|$)/u;
/** Address of a site with only the parameters that Intercom's own links have. */
export const hiddenUrl = (url: string) => {
  const site = siteUrl(url);
  const [address = ""] = url.split("#");
  const [, ...query] = address.split("?");
  const kept = query
    .join("?")
    .split("&")
    .filter((pair) => linkNames.test(pair));
  return site && kept.length ? `${site}?${kept.join("&")}` : site;
};
