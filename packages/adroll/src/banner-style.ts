/** Styles of the banner. The class names are those of AdRoll's banner, so a site's own rules still apply. */
export const bannerStyle = `
.adroll_consent_container{position:relative;z-index:2147483647;font:14px/1.45 Arial,sans-serif;color:#222;text-align:left}
.adroll_consent_container button{font:inherit;cursor:pointer}
.adroll_consent_container button:focus-visible,.adroll_consent_container input:focus-visible+.adroll_consent_slider{outline:2px solid #004c99;outline-offset:2px}
.adroll_consent_banner_container{display:none;position:fixed;right:0;bottom:0}
.adroll_consent_banner{display:none;position:fixed;right:20px;bottom:20px;box-sizing:border-box;width:560px;max-width:calc(100vw - 40px);max-height:calc(100vh - 40px);overflow:auto;padding:20px;border-radius:4px;background:#fff;box-shadow:0 0 12px rgba(0,0,0,.35)}
.adroll_consent_notice_title{display:flex;align-items:center;gap:8px;padding-right:32px}
.adroll_consent_title{flex:1;font-size:18px;font-weight:700}
.adroll_consent_first_page_logo{width:24px;height:24px}
.adroll_consent_close_icon{display:none;position:absolute;top:12px;right:12px;width:28px;height:28px;padding:0;border:0;border-radius:50%;background:#eee;color:#444;line-height:28px;text-align:center}
.adroll_consent_box{margin:12px 0}
.adroll_consent_banner_partners_link_class,.adroll_consent_link{padding:0;border:0;background:none;color:#004c99;text-decoration:underline}
.adroll_consent_button_bar{display:flex;flex-wrap:wrap;gap:8px;justify-content:flex-end}
.adroll_consent_button{padding:9px 16px;border:1px solid #004c99;border-radius:4px;background:#004c99;color:#fff}
.adroll_consent_persistent_icon{display:none;position:fixed;right:4px;bottom:4px;opacity:.6}
.adroll_consent_persistent_icon button{width:34px;height:34px;padding:4px;border:0;background:none;color:#777}
.adroll_consent_overlay{position:fixed;inset:0;overflow:auto;background:rgba(0,0,0,.5)}
.adroll_modal_background{box-sizing:border-box;width:880px;max-width:calc(100vw - 24px);margin:24px auto;padding:20px;border-radius:4px;background:#fff}
.adroll_consent_overlay_title{margin:12px 0;font-size:20px;font-weight:700}
.adroll_consent_close{padding:4px 10px;border:1px solid #999;border-radius:4px;background:#fff;color:#222}
.adroll_consent_actions{display:flex;flex-wrap:wrap;gap:8px;margin:12px 0}
.adroll_toggle_tabs{display:flex;gap:16px;border-bottom:1px solid #ccc}
.adroll_toggle_tabs button{padding:8px 4px;border:0;border-bottom:2px solid transparent;background:none;color:#444}
.adroll_purposes_active #adroll_toggle_purposes,.adroll_partners_active #adroll_toggle_partners{border-bottom-color:#004c99;color:#004c99}
.adroll_consent_panel{display:none;margin:12px 0}
.adroll_purposes_active #adroll_panel_purposes,.adroll_partners_active #adroll_panel_partners{display:block}
.adroll-purposes-table{width:100%;margin-bottom:16px;border-collapse:collapse}
.adroll-purposes-table th{padding:8px 4px;font-weight:700;text-align:left}
.adroll-purposes-table td{padding:8px 4px;border-top:1px solid #ddd;vertical-align:top;overflow-wrap:anywhere}
.adroll-purposes-table .button-td{width:90px;text-align:center}
.adroll_accordion_control{padding:0;border:0;background:none;color:inherit;text-align:left}
.adroll_accordion_control::before{content:"+";display:inline-block;width:16px}
.adroll_accordion_control.adroll_acopen::before{content:"−"}
.adroll_accordion_contents{display:none;padding:8px 16px}
.adroll_acopen+.adroll_accordion_contents{display:block}
.adroll_consent_switch{display:inline-block;position:relative;width:40px;height:22px}
.adroll_consent_switch input{position:absolute;inset:0;z-index:1;width:100%;height:100%;margin:0;opacity:0;cursor:pointer}
.adroll_consent_slider{position:absolute;inset:0;border-radius:11px;background:#888}
.adroll_consent_slider::before{content:"";position:absolute;top:3px;left:3px;width:16px;height:16px;border-radius:50%;background:#fff}
.adroll_consent_switch input:checked+.adroll_consent_slider{background:#004c99}
.adroll_consent_switch input:checked+.adroll_consent_slider::before{left:21px}
`;
