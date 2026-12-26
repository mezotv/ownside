const closeMark = `url("data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 22 22'%3E%3Cpath d='M7 7l8 8m0-8l-8 8' stroke='%23fff' stroke-width='1.8'/%3E%3C/svg%3E")`;
const round = (size: number, color: string) =>
  `width:${size}px;height:${size}px;border:0;border-radius:30px;color:#fff;cursor:pointer;display:inline-block;position:absolute;transition:opacity .15s;background:${color} ${closeMark} center/${size}px no-repeat`;
const bar =
  ".dy_full_width_notifications_container .dy_full_width_notification_instance";

/** The look of overlays and notifications, which Dynamic Yield ships itself. */
const commonStyle = `
.dy-wysiwyg{margin:0;padding:0;background-color:transparent;direction:ltr;line-height:normal}
.dy-wysiwyg a{color:#00e;text-decoration:none}
.dy-lb-close{${round(22, "#595959")};top:-12px;right:-11px}
.dy-lb-close:focus{outline:2px solid #f7c433}
.dynotifyjs-corner{position:fixed;z-index:1050;margin:0}
.dynotifyjs-wrapper{position:absolute;z-index:1;display:inline-block;width:0;height:0}
.dynotifyjs-container{position:absolute;z-index:1;display:none}
.dynotifyjs-corner .dynotifyjs-container,.dynotifyjs-corner .dynotifyjs-wrapper{position:relative;display:block;width:inherit;height:inherit;margin:11px 8px}
.dynotifyjs-arrow{position:absolute;z-index:2;width:0;height:0}
.dynotifyjs-wrapper .dy-lb-close{z-index:1;top:-8px;right:-9px}
.dy_full_width_notifications_container{position:fixed;z-index:1040;right:0;left:0}
.dy_full_width_notifications_container.dy_top_notification{top:0}
.dy_full_width_notifications_container.dy_bottom_notification{bottom:0}
${bar}{position:relative;opacity:0;transition:opacity .15s}
${bar}.dy_notification_instance_active{opacity:1}
${bar}.dy_notification_from_top{animation:dy_appear_from_top .25s}
${bar}.dy_notification_from_bottom{animation:dy_appear_from_bottom .25s}
${bar}.dy_notification_instance_will_exit_top{animation:dy_exit_top .25s forwards}
${bar}.dy_notification_instance_will_exit_bottom{animation:dy_exit_bottom .25s forwards}
.dy-full-width-notifications-close{${round(18, "#575757")};z-index:1;top:5px;right:5px;opacity:.7}
.dy-full-width-notifications-close:hover{opacity:1}
@keyframes dy_appear_from_top{from{transform:translateY(-100%)}}
@keyframes dy_appear_from_bottom{from{transform:translateY(100%)}}
@keyframes dy_exit_top{to{transform:translateY(-100%)}}
@keyframes dy_exit_bottom{to{transform:translateY(100%)}}
.dy-modal-container{position:fixed;z-index:99999;inset:0;display:table;width:100%;height:100vh;transition:opacity .2s ease}
.dy-modal-container .dy-modal-backdrop{position:absolute;inset:0;width:100%;height:100%;background-color:#000;opacity:0;transition:opacity .2s}
.dy-modal-container .dy-modal-wrapper{position:relative;z-index:1;display:table-cell;width:100%;text-align:center;vertical-align:middle}
.dy-modal-container .dy-modal-wrapper.dy-modal-top{padding-top:20px;vertical-align:top}
.dy-modal-container .dy-modal-wrapper.dy-modal-bottom{padding-bottom:20px;vertical-align:bottom}
.dy-modal-container .dy-modal-contents{position:relative;display:inline-block;visibility:hidden;animation:dy-modal-enter .25s}
.dy-modal-container .dy-modal-contents .dy-lb-close{z-index:1;top:-9px;right:-9px}
@keyframes dy-modal-enter{0%{opacity:0;transform:scale(.5)}50%{transform:scale(1.05)}85%{transform:scale(1.1)}to{opacity:1;transform:none}}
@media (prefers-reduced-motion:reduce){.dy-modal-container .dy-modal-contents,${bar}{animation:none}}
`;

export const createStyle = (css: string, nonce?: string) => {
  const style = document.createElement("style");
  if (nonce) {
    style.nonce = nonce;
  }
  style.textContent = css;
  return style;
};
/** Add a style for as long as the tag runs. */
export const addStyle = (css: string, signal: AbortSignal, nonce?: string) => {
  const style = createStyle(css, nonce);
  // The page can withdraw consent while the tag starts.
  if (signal.aborted) {
    return style;
  }
  document.head.append(style);
  signal.addEventListener("abort", () => style.remove());
  return style;
};
export const addCommonStyle = (signal: AbortSignal, nonce?: string) => {
  const style = addStyle(commonStyle, signal, nonce);
  style.id = "dy-common-style";
  style.className = "dy-common-style";
};
