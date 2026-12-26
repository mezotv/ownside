/** The frame of a classic campaign. The account's own CSS follows it. */
export const classicStyles = `
.wisepops-popup, .wisepops-tab { box-sizing: border-box; transition: opacity 200ms ease; }
.wisepops-hidden { opacity: 0; pointer-events: none; }
.wisepops-popup:not(.wisepops-embed) { position: fixed; z-index: 2147483000; outline: none; }
.wisepops-popup.wisepops-overlay {
  inset: 0; display: flex; align-items: center; justify-content: center;
  background: rgb(0 0 0 / 50%);
}
.wisepops-overlay .wisepops-step { max-width: 100%; max-height: 100%; overflow: auto; }
.wisepops-popup.wisepops-bar { left: 0; right: 0; }
.wisepops-popup.wisepops-center:not(.wisepops-overlay) { top: 50%; left: 50%; translate: -50% -50%; }
.wisepops-popup.wisepops-top:not(.wisepops-overlay),
.wisepops-popup.wisepops-top-left:not(.wisepops-overlay),
.wisepops-popup.wisepops-top-right:not(.wisepops-overlay) { top: 0; }
.wisepops-popup.wisepops-bottom:not(.wisepops-overlay),
.wisepops-popup.wisepops-bottom-left:not(.wisepops-overlay),
.wisepops-popup.wisepops-bottom-right:not(.wisepops-overlay) { bottom: 0; }
.wisepops-popup.wisepops-top-left, .wisepops-popup.wisepops-bottom-left { left: 0; justify-content: start; }
.wisepops-popup.wisepops-top-right, .wisepops-popup.wisepops-bottom-right { right: 0; justify-content: end; }
.wisepops-overlay.wisepops-top, .wisepops-overlay.wisepops-top-left, .wisepops-overlay.wisepops-top-right { align-items: start; }
.wisepops-overlay.wisepops-bottom, .wisepops-overlay.wisepops-bottom-left, .wisepops-overlay.wisepops-bottom-right { align-items: end; }
.wisepops-tab { position: fixed; right: 0; bottom: 20px; z-index: 2147482999; cursor: pointer; }
`;
