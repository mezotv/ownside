export const webFont =
  "https://fonts.googleapis.com/css2?family=IBM+Plex+Sans:wght@200;300;400;500;600;700&display=swap";

/** Position of the chat frame on the page. */
export const frameStyles = `
#conversations-wrap { bottom: 0; position: fixed; right: 0; z-index: 2147482999; }
#conversations-wrap.conversations-wrap-hidden,
#conversations-wrap.conversations-disabled { display: none; }
#conversations-wrap.conversations-wrap-open { height: 562px; max-width: 380px; width: 100%; }
#conversations-wrap.conversations-wrap-closed { height: 80px; width: 90px; }
#conversations-wrap.conversations-wrap-bottom-left { left: 0; right: auto; }
#conversations-iframe { border: 0; height: 100% !important; min-height: auto !important; min-width: auto !important; width: 100% !important; }
`;

export const chatStyles = `
* { box-sizing: border-box; }
html, body { background: transparent; height: 100%; margin: 0; overflow: hidden; }
body { color: #1f2129; font: 14px/1.45 "IBM Plex Sans", system-ui, sans-serif; }
button, input, select, textarea { font: inherit; }
button { border: 0; cursor: pointer; }
button:disabled { cursor: default; opacity: .5; }
:focus-visible { outline: 2px solid #1f2129; outline-offset: 2px; }
[hidden] { display: none !important; }
.widget { color: #fff; height: 100%; position: relative; }
.widget.color-light { color: #1f2129; }
.widget_container { animation: rise .2s ease-out; background: #fff; border-radius: 10px; bottom: 80px; box-shadow: 0 4px 24px rgb(0 0 0 / 20%); color: #1f2129; display: flex; flex-direction: column; left: 16px; overflow: hidden; position: absolute; right: 16px; top: 12px; }
@keyframes rise { from { opacity: 0; transform: translateY(12px); } }
.widget_company-info { align-items: center; color: #fff; display: flex; gap: 12px; padding: 16px; }
.color-light .widget_company-info, .color-light .widget_composer_send, .color-light .widget_messages_capture-form-message_submit { color: #1f2129; }
.widget_company-info_logo, .widget_messages_agent-message_icon, .widget_welcome_message_avatar { background: #fff center / cover no-repeat; border: 1px solid rgb(0 0 0 / 10%); border-radius: 50%; flex: none; height: 40px; width: 40px; }
.widget_messages_agent-message_icon { height: 28px; width: 28px; }
.widget_company-info_name { font-size: 16px; font-weight: 600; }
.widget_company-info_offline { opacity: .85; }
.widget_conversation { display: flex; flex: 1; flex-direction: column; gap: 12px; overflow-y: auto; overscroll-behavior: contain; padding: 16px; }
.widget_messages_agent-message { align-items: flex-end; display: flex; gap: 8px; max-width: 88%; }
.widget_messages_agent-messages, .widget_messages_visitor-message { display: flex; flex-direction: column; gap: 4px; overflow-wrap: anywhere; }
.widget_messages_visitor-message { align-self: flex-end; max-width: 80%; }
.widget_message { background: #f0f1f4; border-radius: 12px; padding: 8px 12px; white-space: pre-wrap; }
.widget_messages_visitor-message .widget_message { background: #dfe6f5; }
.widget_messages_submitted { font-weight: 600; }
.widget_messages_submitted::before { content: "\\2713  "; }
.widget_messages_capture-form-message_field { display: block; margin-bottom: 10px; }
.widget_messages_capture-form-message_input { border: 1px solid #7b8190; border-radius: 4px; display: block; padding: 6px 8px; width: 100%; }
.widget_messages_capture-form-message_error { color: #b3123d; }
.widget_messages_capture-form-message_submit, .widget_composer_send, .widget_composer_buttons button, .widget_composer_button { border-radius: 4px; color: #fff; padding: 8px 14px; }
.color-light .widget_composer_buttons button, .color-light .widget_composer_button { color: #1f2129; }
.widget_conversation_footer { color: #5d6474; font-size: 12px; margin-top: auto; min-height: 18px; text-align: center; }
.widget_branding_link { color: inherit; }
.widget_composer { align-items: center; border-top: 1px solid #dcdfe6; display: flex; flex-wrap: wrap; gap: 8px; padding: 10px 14px; }
.widget_composer textarea { border: 0; flex: 1; field-sizing: content; max-height: 120px; min-height: 22px; min-width: 0; outline: 0; padding: 0; resize: none; }
.widget_composer:has(textarea:focus) { box-shadow: 0 -2px 0 0 var(--accent); }
.widget_composer:has([aria-invalid=true]) { box-shadow: 0 -2px 0 0 #b3123d; }
.widget_composer_buttons { display: flex; flex-wrap: wrap; gap: 8px; }
.widget_composer_checkbox { flex-basis: 100%; }
.widget_composer_error { color: #b3123d; flex-basis: 100%; font-weight: 600; }
.widget_icon_container { border-radius: 50%; bottom: 16px; box-shadow: 0 2px 10px rgb(0 0 0 / 25%); color: inherit; height: 48px; padding: 12px; position: absolute; right: 16px; width: 48px; }
.widget_icon_container svg { display: block; fill: currentColor; height: 24px; width: 24px; }
.left .widget_icon_container { left: 16px; right: auto; }
.widget_notification-badge { background: #d3164a; border-radius: 10px; bottom: 50px; color: #fff; font-size: 12px; font-weight: 600; min-width: 20px; padding: 1px 6px; pointer-events: none; position: absolute; right: 10px; text-align: center; z-index: 1; }
.left .widget_notification-badge { left: 48px; right: auto; }
.widget_welcome_message { animation: rise .3s ease-out; bottom: 76px; max-width: calc(100vw - 20px); padding: 12px 16px; position: absolute; right: 0; }
.left .widget_welcome_message { left: 0; right: auto; }
.widget_welcome_message_inner { position: relative; }
.widget_welcome_message_content { box-shadow: 0 2px 12px rgb(0 0 0 / 20%); display: flex; gap: 12px; padding: 16px; text-align: left; width: 100%; }
.widget_welcome_message_title { font-weight: 600; }
.widget_welcome_message_dismiss { border-radius: 50%; height: 24px; line-height: 1; padding: 4px; position: absolute; right: -8px; top: -8px; width: 24px; z-index: 1; }
.widget_welcome_message_dismiss svg { fill: currentColor; height: 16px; width: 16px; }
@media (prefers-reduced-motion: reduce) { * { animation: none !important; } }
`;
